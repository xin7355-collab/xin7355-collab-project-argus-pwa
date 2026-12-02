// ── 紅外線站台：備齊地形圖磚與 OSM 遮蔽物，丟給 Web Worker 算視域 ─────────────
//
// 主執行緒只做「抓資料」（地形圖磚走 dem.ts 的共用快取與 service worker 快取；
// OSM 走 overpassClient 的鏡像輪替與冷卻），重的視線計算與畫圖都在 Worker。
// 瀏覽器不支援 module Worker（極舊的 iOS）就退回主執行緒算：慢一點、會卡一下，但算得出來。
//
// OSM 抓不到不是整個失敗：照樣用地形算，但結果要講「這次沒有建物、樹林，盲區會偏少」，
// 不默默交出看起來完整、其實少算一大塊的圖。

import { dem, chooseZoom, tilesForBbox, type Bbox, type DemTile } from './dem'
import { overpassQuery, type OsmElement } from './overpassClient'
import { obstacleQuery, obstaclesFromElements, summarizeObstacles, metersPerDeg, type Obstacle, type ObstacleSummary, type ObstacleFlags } from './irObstacles'
import { runIrJob, renderViewshed, type IrJob, type IrJobOut, type ViewshedParams, type ViewshedResult, type DisplayOpts, type RenderOut, type Dri3 } from './viewshed'
import { getCachedOsm, putCachedOsm } from './osmCache'
import { stationRanges, irTarget, irWeather, irContrast, irKFactor, type IrStation, type IrSettings, type DriResult } from './irStation'
import { manualToObstacles, manualBlindRings, type ManualShape } from './irManual'

/** 算到多遠為止（m）：冷卻型長程機在乾冷天可以算出 50 公里，手機算不動、也沒意義（早就沉到地平線下）。 */
export const IR_MAX_RANGE_M = 40_000

export interface IrStationRun {
  station: IrStation
  /** 熱像、可見光這次用的距離（m）；spec＝照規格算的細節（自己填時為 null）。 */
  ranges: { thermal: Dri3; visible: Dri3 | null; spec: DriResult | null }
  params: ViewshedParams
  z: number
  obstacleM: number
}

/** 設定裡的「看哪個鏡頭、怎麼畫」。 */
export function displayOf(s: IrSettings): DisplayOpts {
  return { sensor: s.sensor, mode: s.drawMode }
}

export function stationBbox(lat: number, lng: number, radiusM: number): Bbox {
  const { mLat, mLng } = metersPerDeg(lat)
  return [lng - radiusM / mLng, lat - radiusM / mLat, lng + radiusM / mLng, lat + radiusM / mLat]
}

export function obstacleFlags(s: IrSettings): ObstacleFlags {
  return { buildings: s.useBuildings, trees: s.useTrees, walls: s.useWalls }
}

/** 每個開著的站台要算什麼（純函式，方便測）。 */
export function planIrRun(stations: IrStation[], s: IrSettings): IrStationRun[] {
  const target = irTarget(s.targetId)
  const weather = irWeather(s)
  const contrast = irContrast(s.contrastId)
  const k = irKFactor(s.propId)
  const f = obstacleFlags(s)
  const anyObst = f.buildings || f.trees || f.walls
  return stations
    .filter((st) => !st.off)
    .map((st) => {
      const ranges = stationRanges(st, target, weather, contrast)
      const cap = (d: Dri3): Dri3 => ({ d: Math.min(d.d, IR_MAX_RANGE_M), r: Math.min(d.r, IR_MAX_RANGE_M), i: Math.min(d.i, IR_MAX_RANGE_M) })
      const thermal = cap(ranges.thermal)
      const visible = ranges.visible ? cap(ranges.visible) : null
      const maxM = Math.max(thermal.d, visible?.d ?? 0)
      const params: ViewshedParams = {
        lat: st.lat,
        lng: st.lng,
        mastM: st.mastM,
        targetM: target.heightM,
        dri: thermal,
        visDri: visible,
        k,
        panCenterDeg: st.panCenterDeg,
        panWidthDeg: st.panWidthDeg,
        maxDepressionDeg: st.maxDepressionDeg,
        waveM: s.waveM,
        wavePeriodS: s.wavePeriodS,
        blindSectors: st.blindSectors,
      }
      return {
        station: st,
        ranges: { thermal, visible, spec: ranges.spec },
        params,
        z: chooseZoom(stationBbox(st.lat, st.lng, maxM + 300), 36),
        obstacleM: anyObst ? Math.min(s.obstacleKm * 1000, maxM) : 0,
      }
    })
}

/** 輸入沒變就不用重算；變了面板要提醒「按重新計算」。 */
export function irInputsKey(stations: IrStation[], s: IrSettings, manual: ManualShape[] = []): string {
  // 濃淡、看哪個鏡頭、畫法只影響顯示（換了只重畫）；目前天氣只有選它的時候才算數
  const { live, overlayOpacity, sensor, drawMode, ...rest } = s
  void overlayOpacity
  void sensor
  void drawMode
  return JSON.stringify({ st: stations.filter((x) => !x.off), s: rest, live: s.weatherId === 'live' ? live : null, m: manual })
}

// ── OSM 遮蔽物 ────────────────────────────────────────────────
//
// 實測公共 Overpass 要等 41～55 秒（見 osmCache.ts）。所以分兩段：
//   1. 只用「記憶體或手機裡存過的」OSM 資料，馬上算出一版（沒存過的站先只算地形）；
//   2. 再到伺服器抓沒存過的，抓到存起來、重算一次。
// 記憶體記最近三次（改預設高度不用重抓）；手機裡存 30 天（同一個地方之後不用等、沒訊號也能算）。

const elementCache = new Map<string, OsmElement[]>()

function elementKey(b: Bbox, f: ObstacleFlags): string {
  return `${b.map((v) => v.toFixed(3)).join(',')}|${+f.buildings}${+f.trees}${+f.walls}`
}

function remember(key: string, els: OsmElement[]) {
  elementCache.set(key, els)
  while (elementCache.size > 3) elementCache.delete(elementCache.keys().next().value as string)
}

/** 只看存過的（記憶體、手機）；沒有回 null。 */
async function cachedElements(b: Bbox, f: ObstacleFlags): Promise<OsmElement[] | null> {
  const key = elementKey(b, f)
  const hit = elementCache.get(key) ?? (await getCachedOsm<OsmElement[]>(key))
  if (hit) remember(key, hit)
  return hit
}

async function fetchElements(b: Bbox, f: ObstacleFlags, signal?: AbortSignal): Promise<OsmElement[]> {
  const hit = await cachedElements(b, f)
  if (hit) return hit
  // 查詢本身給伺服器 90 秒；實測常要 40～55 秒，每台等 90 秒才換下一台
  const els = await overpassQuery(obstacleQuery(b, f), { signal, timeoutMs: 90_000 })
  const key = elementKey(b, f)
  remember(key, els)
  await putCachedOsm(key, els)
  return els
}

// ── Worker ─────────────────────────────────────────────────────

let worker: Worker | null = null
let workerBroken = false
let seq = 0

function getWorker(): Worker | null {
  if (workerBroken || typeof Worker === 'undefined') return null
  if (!worker) {
    try {
      worker = new Worker(new URL('./viewshed.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      workerBroken = true
      return null
    }
  }
  return worker
}

function runOnMain(job: IrJob, onProgress: (t: string) => void): Promise<IrJobOut> {
  onProgress('這支瀏覽器不能背景計算，改在前景算（畫面會停一下）')
  return new Promise((resolve, reject) =>
    setTimeout(() => {
      try {
        resolve(runIrJob(job))
      } catch (e) {
        reject(e)
      }
    }, 50),
  )
}

function runJob(job: IrJob, onProgress: (t: string) => void, signal?: AbortSignal): Promise<IrJobOut> {
  const w = getWorker()
  if (!w) return runOnMain(job, onProgress)
  const id = ++seq
  return new Promise((resolve, reject) => {
    const done = () => {
      w.removeEventListener('message', onMsg)
      w.removeEventListener('error', onErr)
      signal?.removeEventListener('abort', onAbort)
    }
    const onMsg = (ev: MessageEvent) => {
      const m = ev.data as { id: number; type: string; text?: string; out?: IrJobOut; message?: string }
      if (m.id !== id) return
      if (m.type === 'progress') onProgress(m.text ?? '')
      else if (m.type === 'done') {
        done()
        resolve(m.out!)
      } else if (m.type === 'error') {
        done()
        reject(new Error(`視域計算失敗：${m.message}`))
      }
    }
    // Worker 檔載不起來（舊瀏覽器不支援 module Worker）：之後都改在前景算
    const onErr = (ev: ErrorEvent) => {
      ev.preventDefault()
      done()
      w.terminate()
      worker = null
      workerBroken = true
      runOnMain(job, onProgress).then(resolve, reject)
    }
    const onAbort = () => {
      done()
      w.terminate()
      worker = null
      reject(new DOMException('已停止', 'AbortError'))
    }
    w.addEventListener('message', onMsg)
    w.addEventListener('error', onErr)
    signal?.addEventListener('abort', onAbort)
    w.postMessage({ id, type: 'run', job })
  })
}

/**
 * 只重畫（換鏡頭、換畫法）：視線不用重算。結果陣列複製一份丟給 Worker 畫，
 * 主執行緒留著原本那份（點地圖查詢要用）。沒有 Worker 就在前景畫（約零點幾秒）。
 */
export function renderOnly(results: ViewshedResult[], display: DisplayOpts, maxPx = 1536): Promise<RenderOut> {
  const w = getWorker()
  if (!w) return Promise.resolve(renderViewshed(results, { maxPx, display }))
  const id = ++seq
  return new Promise((resolve, reject) => {
    const done = () => {
      w.removeEventListener('message', onMsg)
      w.removeEventListener('error', onErr)
    }
    const onMsg = (ev: MessageEvent) => {
      const m = ev.data as { id: number; type: string; image?: RenderOut; message?: string }
      if (m.id !== id) return
      done()
      if (m.type === 'image') resolve(m.image!)
      else reject(new Error(`重畫失敗：${m.message}`))
    }
    const onErr = (ev: ErrorEvent) => {
      ev.preventDefault()
      done()
      resolve(renderViewshed(results, { maxPx, display }))
    }
    w.addEventListener('message', onMsg)
    w.addEventListener('error', onErr)
    w.postMessage({ id, type: 'render', results, display, maxPx })
  })
}

/** RGBA → PNG 網址（給 Leaflet imageOverlay）。用完要 URL.revokeObjectURL。 */
export async function rgbaToUrl(rgba: Uint8ClampedArray, w: number, h: number): Promise<string> {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('這支瀏覽器畫不出涵蓋圖（canvas 不能用）')
  ctx.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0)
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
  // 釋放畫布記憶體：iOS 對畫布總量有上限，留著會讓下一次畫不出來
  canvas.width = 0
  canvas.height = 0
  if (!blob) throw new Error('涵蓋圖轉檔失敗，再按一次「計算」')
  return URL.createObjectURL(blob)
}

export interface IrCoverage {
  key: string
  at: number
  runs: IrStationRun[]
  out: IrJobOut
  imageUrl: string
  obstacles: ObstacleSummary | null
  /** OSM 抓不到的站（站名＋原因）：這幾站只算了地形。 */
  obstacleErrors: string[]
  /** 這一版先只算地形、建物樹林還在抓的站（站名）。 */
  osmPending: string[]
}

export interface IrComputeOpts {
  /** cache：只用存過的 OSM（沒存過的站先算地形）；fetch：沒存過的向伺服器抓。 */
  osm: 'cache' | 'fetch'
}

export async function computeIrCoverage(
  stations: IrStation[],
  s: IrSettings,
  manual: ManualShape[],
  onProgress: (text: string) => void,
  signal?: AbortSignal,
  opts: IrComputeOpts = { osm: 'fetch' },
): Promise<IrCoverage> {
  const runs = planIrRun(stations, s)
  if (!runs.length) throw new Error('沒有開著的站台：先在「站台」分頁新增，或把關掉的打開')
  const key = irInputsKey(stations, s, manual)

  // 1. 地形圖磚（範圍取兩個鏡頭裡看得遠的那個）
  const need = new Map<string, { z: number; x: number; y: number }>()
  for (const r of runs) {
    const far = Math.max(r.params.dri.d, r.params.visDri?.d ?? 0)
    for (const t of tilesForBbox(stationBbox(r.params.lat, r.params.lng, far + 300), r.z)) need.set(`${r.z}/${t.x}/${t.y}`, { z: r.z, ...t })
  }
  const list = [...need.values()]
  const tiles: DemTile[] = []
  let got = 0
  let i = 0
  onProgress(`下載地形圖磚 0/${list.length}`)
  const pump = async () => {
    while (i < list.length) {
      const t = list[i++]
      tiles.push(await dem.tile(t.z, t.x, t.y, signal))
      got++
      onProgress(`下載地形圖磚 ${got}/${list.length}`)
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, list.length) }, pump))

  // 2. OSM 遮蔽物（每站一次；抓不到的站只算地形，並記下來）
  const f = obstacleFlags(s)
  const obstacles: Obstacle[] = []
  const obstacleErrors: string[] = []
  const osmPending: string[] = []
  let anyObst = false
  for (const [k, r] of runs.entries()) {
    if (r.obstacleM <= 0) continue
    const b = stationBbox(r.params.lat, r.params.lng, r.obstacleM)
    try {
      let els: OsmElement[] | null
      if (opts.osm === 'cache') els = await cachedElements(b, f)
      else {
        onProgress(`向 OpenStreetMap 要建物、樹林、堤防（${k + 1}/${runs.length}）…公共伺服器常要等 40 秒到 1 分鐘`)
        els = await fetchElements(b, f, signal)
      }
      if (!els) {
        r.obstacleM = 0
        osmPending.push(r.station.name)
        continue
      }
      obstacles.push(...obstaclesFromElements(els, { buildingM: s.buildingDefaultM, treeM: s.treeDefaultM }, f))
      anyObst = true
    } catch (e) {
      if (signal?.aborted) throw e
      r.obstacleM = 0
      obstacleErrors.push(`${r.station.name}：${e instanceof Error ? e.message : '抓不到'}`)
    }
  }

  // 3. 視域（Worker）
  const job: IrJob = {
    stations: runs.map((r) => ({ params: r.params, z: r.z, obstacleM: r.obstacleM })),
    tiles: tiles.map((t) => ({ z: t.z, x: t.x, y: t.y, heights: t.heights })),
    obstacles,
    manualObstacles: manualToObstacles(manual),
    manualBlind: manualBlindRings(manual),
    maxPx: 1536,
    display: displayOf(s),
  }
  const out = await runJob(job, onProgress, signal)
  onProgress('畫到地圖上')
  const imageUrl = await rgbaToUrl(out.image.rgba, out.image.w, out.image.h)
  return { key, at: Date.now(), runs, out, imageUrl, obstacles: anyObst ? summarizeObstacles(obstacles) : null, obstacleErrors, osmPending }
}
