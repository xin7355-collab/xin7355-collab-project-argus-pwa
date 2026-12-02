// ── 地形高程：AWS 公開地形圖磚（Terrarium PNG）──────────────────────────
//
// 為什麼不再用 Open-Meteo 查地形：它的免費額度「照座標數」算，每分鐘 600 個。
// 實測（scripts/probe-dem.mjs）一次 100 個座標連續送，第 7 次就回 429；地形遮蔽一次約 1,000 點，
// 一按就一定撞到——這就是「地形高程取得失敗，可能是高程服務暫時限流」的原因。
// 而且每天只有 10,000 個，按個十次連風場、天氣都會整天抓不到。
//
// AWS Terrain Tiles（Mapzen／Tilezen 公開資料集，免金鑰、CORS 開放）：每張 256×256 的 PNG 把高度編成顏色，
//   高度（公尺）＝ R×256 ＋ G ＋ B÷256 − 32768
// 實測：玉山主峰 z12 讀到 3,926 m（實際 3,952 m）、桃園機場 28 m；z12 在台灣每格約 34 公尺。
// 海面以下是海底地形（負值）：算視線時一律當海面 0 公尺。
// 圖磚抓一次記在記憶體（LRU），service worker 另外快取（vite.config.ts），看過的地方離線也能算。
//
// 資料來源要註明：「地形：AWS Terrain Tiles（Mapzen，SRTM 等）」。
//
// 這個檔案 App、Web Worker、Node 測試共用：PNG 自己解（DecompressionStream 解壓），
// 不靠 canvas——canvas 讀像素可能被色彩管理改到 RGB，Worker 裡也不一定有 canvas。

export const TERRARIUM_BASE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium'
export const DEM_MAX_ZOOM = 12
const TILE = 256

export class DemError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DemError'
  }
}

/** Terrarium 顏色 → 公尺。 */
export function terrariumToMeters(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768
}

/** 經緯度 → 第 z 層的圖磚編號與「圖磚內的像素位置」（可有小數）。 */
export function tileXY(lat: number, lng: number, z: number): { x: number; y: number; px: number; py: number } {
  const n = 2 ** z
  const fx = ((lng + 180) / 360) * n
  const r = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180
  const fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n
  const x = Math.floor(fx)
  const y = Math.floor(fy)
  return { x, y, px: (fx - x) * TILE, py: (fy - y) * TILE }
}

export type Bbox = [number, number, number, number] // [西, 南, 東, 北]

export function bboxOfPoints(pts: [number, number][]): Bbox {
  let w = Infinity
  let s = Infinity
  let e = -Infinity
  let n = -Infinity
  for (const [lat, lng] of pts) {
    if (lng < w) w = lng
    if (lng > e) e = lng
    if (lat < s) s = lat
    if (lat > n) n = lat
  }
  return [w, s, e, n]
}

/** 範圍蓋到的所有圖磚。 */
export function tilesForBbox(b: Bbox, z: number): { x: number; y: number }[] {
  const a = tileXY(b[3], b[0], z) // 西北
  const c = tileXY(b[1], b[2], z) // 東南
  const out: { x: number; y: number }[] = []
  for (let y = a.y; y <= c.y; y++) for (let x = a.x; x <= c.x; x++) out.push({ x, y })
  return out
}

/** 在「圖磚數不超過 maxTiles」的前提下挑最細的一層（範圍越大越粗）。 */
export function chooseZoom(b: Bbox, maxTiles = 30, maxZoom = DEM_MAX_ZOOM): number {
  for (let z = maxZoom; z > 3; z--) if (tilesForBbox(b, z).length <= maxTiles) return z
  return 3
}

// ── PNG（8 位元 RGB／RGBA、不交錯；Terrarium 圖磚就是這種）────────────────

async function inflateZlib(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new DemError('這支手機的瀏覽器太舊（iOS 16.4 以前沒有解壓縮功能），地形計算用不了；請更新 iOS')
  }
  const ds = new DecompressionStream('deflate')
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(ds)
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export async function decodePng(bytes: Uint8Array): Promise<{ w: number; h: number; ch: number; data: Uint8Array }> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 8 || dv.getUint32(0) !== 0x89504e47) throw new DemError('地形圖磚不是 PNG')
  let off = 8
  let w = 0
  let h = 0
  let ch = 0
  const idat: Uint8Array[] = []
  let idatLen = 0
  while (off + 8 <= bytes.length) {
    const len = dv.getUint32(off)
    const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7])
    const data = bytes.subarray(off + 8, off + 8 + len)
    if (type === 'IHDR') {
      w = dv.getUint32(off + 8)
      h = dv.getUint32(off + 12)
      const depth = data[8]
      const color = data[9]
      if (depth !== 8 || (color !== 2 && color !== 6) || data[12] !== 0)
        throw new DemError(`地形圖磚格式不支援（位元深度 ${depth}、色彩 ${color}）`)
      ch = color === 2 ? 3 : 4
    } else if (type === 'IDAT') {
      idat.push(data)
      idatLen += data.length
    } else if (type === 'IEND') break
    off += 12 + len
  }
  if (!w || !h || !ch || !idat.length) throw new DemError('地形圖磚內容不完整')
  const all = new Uint8Array(idatLen)
  let p = 0
  for (const d of idat) {
    all.set(d, p)
    p += d.length
  }
  const raw = await inflateZlib(all)
  const stride = w * ch
  if (raw.length < h * (stride + 1)) throw new DemError('地形圖磚解壓後長度不對')
  const out = new Uint8Array(h * stride)
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]
    const src = y * (stride + 1) + 1
    const row = y * stride
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? out[row + x - ch] : 0
      const b = y > 0 ? out[row - stride + x] : 0
      const c = x >= ch && y > 0 ? out[row - stride + x - ch] : 0
      let v = raw[src + x]
      if (f === 1) v += a
      else if (f === 2) v += b
      else if (f === 3) v += (a + b) >> 1
      else if (f === 4) {
        const pp = a + b - c
        const pa = Math.abs(pp - a)
        const pb = Math.abs(pp - b)
        const pc = Math.abs(pp - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      out[row + x] = v & 255
    }
  }
  return { w, h, ch, data: out }
}

/** 解好的一張圖磚：每個像素的高度（公尺）。 */
export interface DemTile {
  z: number
  x: number
  y: number
  heights: Float32Array
}

export function heightsFromPixels(data: Uint8Array, ch: number): Float32Array {
  const n = data.length / ch
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = terrariumToMeters(data[i * ch], data[i * ch + 1], data[i * ch + 2])
  return out
}

/** 圖磚內雙線性內插（邊緣夾住；跨圖磚邊界最多差半個像素，約 17 公尺）。 */
export function sampleTile(t: DemTile, px: number, py: number): number {
  const x = Math.max(0, Math.min(TILE - 1.001, px - 0.5))
  const y = Math.max(0, Math.min(TILE - 1.001, py - 0.5))
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const dx = x - x0
  const dy = y - y0
  const h = t.heights
  const i = y0 * TILE + x0
  const top = h[i] * (1 - dx) + h[i + 1] * dx
  const bot = h[i + TILE] * (1 - dx) + h[i + TILE + 1] * dx
  return top * (1 - dy) + bot * dy
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export interface DemOptions {
  fetchImpl?: FetchLike
  /** 記憶體裡最多留幾張（一張解開後 256 KB）。 */
  maxCached?: number
  /** 重試間隔的基數（毫秒）；測試用小一點。 */
  retryDelayMs?: number
}

/**
 * 地形高程來源：抓圖磚、解碼、記住、取樣。
 * 抓不到就丟 DemError（訊息可以直接給使用者看）——不會把抓不到的地方當成 0 公尺默默算下去，
 * 那樣整座山會「不見」，算出不存在的涵蓋。
 */
export class DemSource {
  private fetchImpl: FetchLike
  private maxCached: number
  private retryDelayMs: number
  private cache = new Map<string, DemTile>()
  private pending = new Map<string, Promise<DemTile>>()

  constructor(opts: DemOptions = {}) {
    this.fetchImpl = opts.fetchImpl ?? ((u, i) => fetch(u, i))
    this.maxCached = opts.maxCached ?? 48
    this.retryDelayMs = opts.retryDelayMs ?? 500
  }

  async tile(z: number, x: number, y: number, signal?: AbortSignal): Promise<DemTile> {
    const key = `${z}/${x}/${y}`
    const hit = this.cache.get(key)
    if (hit) {
      this.cache.delete(key)
      this.cache.set(key, hit) // 最近用過的排到最後
      return hit
    }
    const p0 = this.pending.get(key)
    if (p0) return p0
    const p = (async () => {
      let last: unknown = null
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt) await sleep(this.retryDelayMs * 2 ** attempt)
        if (signal?.aborted) throw new DOMException('aborted', 'AbortError')
        try {
          const res = await this.fetchImpl(`${TERRARIUM_BASE}/${key}.png`, { signal })
          if (!res.ok) throw new DemError(`地形圖磚回 ${res.status}`)
          const png = await decodePng(new Uint8Array(await res.arrayBuffer()))
          if (png.w !== TILE || png.h !== TILE) throw new DemError('地形圖磚大小不對')
          const t: DemTile = { z, x, y, heights: heightsFromPixels(png.data, png.ch) }
          this.cache.set(key, t)
          while (this.cache.size > this.maxCached) this.cache.delete(this.cache.keys().next().value as string)
          return t
        } catch (e) {
          if (signal?.aborted) throw e
          last = e
        }
      }
      throw new DemError(
        // 瀏覽器的網路錯誤是英文（Chrome「Failed to fetch」、Safari「Load failed」），換成看得懂的
        `地形圖磚抓不到（${last instanceof DemError ? last.message : '連不上'}）：需要連網，海上訊號不穩時常見；有訊號時再按一次`,
      )
    })()
    this.pending.set(key, p)
    try {
      return await p
    } finally {
      this.pending.delete(key)
    }
  }

  /**
   * 一批點的高度（公尺）。zoom 不給就依範圍自動挑（圖磚數 ≤ 30）。
   * seaLevel=true（預設）時海底一律當 0：算視線看的是海面，不是海底。
   */
  async heights(
    pts: [number, number][],
    opts: { zoom?: number; seaLevel?: boolean; signal?: AbortSignal } = {},
  ): Promise<number[]> {
    if (!pts.length) return []
    const z = opts.zoom ?? chooseZoom(bboxOfPoints(pts))
    const need = new Map<string, { x: number; y: number }>()
    const where = pts.map(([lat, lng]) => {
      const t = tileXY(lat, lng, z)
      need.set(`${t.x}/${t.y}`, { x: t.x, y: t.y })
      return t
    })
    const tiles = new Map<string, DemTile>()
    const list = [...need.entries()]
    let i = 0
    const worker = async () => {
      while (i < list.length) {
        const [k, t] = list[i++]
        tiles.set(k, await this.tile(z, t.x, t.y, opts.signal))
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, list.length) }, worker))
    const seaLevel = opts.seaLevel ?? true
    return where.map((t) => {
      const v = sampleTile(tiles.get(`${t.x}/${t.y}`)!, t.px, t.py)
      return seaLevel ? Math.max(0, v) : v
    })
  }
}

/** App 共用的一份（同一張圖磚不重抓）。 */
export const dem = new DemSource()

/** 給畫面註明的資料來源。 */
export const DEM_ATTRIBUTION = '地形：AWS Terrain Tiles（Mapzen；SRTM 等公開資料）'
