// ── 視域（viewshed）：站台看得到哪裡、看不到的是被什麼擋 ─────────────────
//
// 做法是教科書的「沿方位射線、記住目前最大仰角」：從鏡頭往外一步一步走，
// 每一點先判斷「目標站在這裡看不看得到」（目標頂端的仰角 ≥ 前面所有地表的最大仰角），
// 再把這一點的地表（地形＋建物／樹林／堤防）併進最大仰角。看不到時，記下是哪一點擋住、那一點是什麼。
//
// 盲區分原因（面板圖例照這個順序）：
//   扇區外：鏡頭轉不過去。
//   手動遮蔽：使用者設的遮蔽方位，或在地圖上畫的盲區。
//   俯角近處：鏡頭腳下，往下看的角度超過鏡頭能俯的極限。
//   地球曲率：假如地球是平的就看得到，是目標沉到地平線下（含大氣折射 k）。
//   建物／樹林／堤防圍牆：擋住視線的那一點是 OSM 或手畫的遮蔽物；目標站在樹林裡也算被樹林擋。
//   山／稜線 vs 低窪／起伏：擋住的是地形；擋點比目標地面高 15 公尺以上叫「山、稜線」，
//     不到 15 公尺叫「低窪、起伏」（河谷、凹地、緩坡背面）。兩種的處置不一樣（換位置 vs 加高鏡頭）。
//   浪遮：看得到那片海，但目標比浪矮、視線又擦得很低，會間歇躲在浪谷裡（見 irStation.ts waveMaskStartM）。
//
// 熱像與可見光兩個鏡頭裝在同一個雲台上，看不看得到（視線）一樣，差在能看多遠。
// 所以視線只算一次（算到兩個鏡頭裡較遠的距離），「看得到」的點到畫圖、點地圖時才照選的鏡頭
// 分成可識別／可辨認／可偵測，超過那個鏡頭的距離就當範圍外。換鏡頭不用重算。
//
// 畫法有兩種：缺角（只畫看得到的，盲區、轉不到的方位留空，涵蓋範圍像被咬掉一角）與盲區原因（看不到的也上色）。
//
// 地形圖磚是地表模型（含部分建物、樹冠）：遮蔽物的頂＝max(地表, 附近約 60 公尺內最低地表＋遮蔽物高)，
// 窄的防風林、單棟房子不會重複算；大片樹林裡會多算一點（偏保守：多畫一點盲區，不會少畫）。
//
// 結果用「每條射線的分段」存（同一類連續的點併成一段），點地圖時查得出「被誰擋、擋點在哪」。
// 這個檔案 App、Web Worker、Node 測試共用，不碰 DOM。

import { inSector, inBlindSector, waveLengthM, MEAN_WAVE_RATIO, type BlindSector } from './irStation.ts'
import {
  metersPerDeg,
  gridIndex,
  makeObstacleGrid,
  rasterizeObstacles,
  rasterizeBlind,
  OBST_BUILDING,
  OBST_TREE,
  OBST_WALL,
  type ObstacleGrid,
  type Obstacle,
} from './irObstacles.ts'

export const CLS = {
  NONE: 0,
  VIS_I: 1,
  VIS_R: 2,
  VIS_D: 3,
  WAVE: 4,
  B_TERRAIN: 5,
  B_RELIEF: 6,
  B_BUILDING: 7,
  B_TREE: 8,
  B_WALL: 9,
  B_CURVE: 10,
  B_NEAR: 11,
  B_SECTOR: 12,
  OBST_SELF: 13,
  B_MANUAL: 14,
  /** 計算時的「看得到」：畫圖、點地圖時才照選的鏡頭分成識別／辨認／偵測。 */
  VIS: 15,
} as const
export const N_CLS = 16
/** 分段的類別欄：低 7 位元是類別，最高位元＝這一點是海面。 */
export const SEA_BIT = 0x80

export interface ClassInfo {
  emoji: string
  label: string
  hint: string
  color: string
  alpha: number
  /** 看不到（盲區）。浪遮不算：它是「間歇」看不到。 */
  blind: boolean
}

export const CLASS_INFO: ClassInfo[] = [
  { emoji: '', label: '範圍外', hint: '', color: '#000000', alpha: 0, blind: false },
  { emoji: '🟢', label: '可識別', hint: '看得出是誰、是什麼船', color: '#16a34a', alpha: 130, blind: false },
  { emoji: '🟩', label: '可辨認', hint: '分得出人、車、船', color: '#84cc16', alpha: 115, blind: false },
  { emoji: '🟨', label: '可偵測', hint: '知道那裡有東西', color: '#facc15', alpha: 95, blind: false },
  { emoji: '🌊', label: '浪遮（間歇）', hint: '目標比一般的浪還矮、視線又擦得很低：常躲在浪谷，浪峰上才看得到', color: '#22d3ee', alpha: 115, blind: false },
  { emoji: '⛰️', label: '山／稜線', hint: '擋點比目標地面高 15 公尺以上：換位置或加站', color: '#92400e', alpha: 150, blind: true },
  { emoji: '〰️', label: '低窪／起伏', hint: '河谷、凹地、緩坡背面：加高鏡頭常有用', color: '#f97316', alpha: 140, blind: true },
  { emoji: '🏢', label: '建物', hint: '被房子、倉庫、油槽擋住', color: '#dc2626', alpha: 150, blind: true },
  { emoji: '🌲', label: '防風林／樹林', hint: '被樹擋住，或目標就在林子裡；遠處的林帶影子拖得很長', color: '#7c3aed', alpha: 140, blind: true },
  { emoji: '🧱', label: '堤防／圍牆', hint: '海堤、防波堤、圍牆', color: '#f472b6', alpha: 150, blind: true },
  { emoji: '🌐', label: '地球曲率', hint: '目標沉到地平線下（平地也看不到）', color: '#2563eb', alpha: 130, blind: true },
  { emoji: '⤵️', label: '俯角近處', hint: '鏡頭腳下，往下看超過鏡頭能俯的角度', color: '#0f172a', alpha: 150, blind: true },
  { emoji: '↔️', label: '扇區外', hint: '鏡頭轉不到這個方位', color: '#64748b', alpha: 80, blind: true },
  { emoji: '⬛', label: '建物本身', hint: '建物、堤防所在位置（目標不會在裡面）', color: '#374151', alpha: 110, blind: false },
  { emoji: '🚫', label: '手動遮蔽', hint: '你設的遮蔽方位，或在地圖上畫的盲區', color: '#1e293b', alpha: 150, blind: true },
  { emoji: '👁️', label: '看得到', hint: '', color: '#facc15', alpha: 95, blind: false },
]

/** 多站合併時誰優先：看得越清楚越優先；盲區之間取最近那一站的原因。 */
const RANK = [99, 1, 2, 3, 4, 6, 6, 6, 6, 6, 6, 6, 7, 5, 6, 3]

// ── 地形圖磚拼圖（跨圖磚的雙線性內插）─────────────────────────────

export interface DemTileLike {
  z: number
  x: number
  y: number
  heights: Float32Array
}

export class DemMosaic {
  readonly z: number
  private tx0: number
  private ty0: number
  private ntx: number
  private nty: number
  private tiles: (Float32Array | null)[]

  constructor(tiles: DemTileLike[]) {
    if (!tiles.length) throw new Error('沒有地形圖磚')
    this.z = tiles[0].z
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const t of tiles) {
      if (t.z !== this.z) continue
      x0 = Math.min(x0, t.x)
      y0 = Math.min(y0, t.y)
      x1 = Math.max(x1, t.x)
      y1 = Math.max(y1, t.y)
    }
    this.tx0 = x0
    this.ty0 = y0
    this.ntx = x1 - x0 + 1
    this.nty = y1 - y0 + 1
    this.tiles = new Array(this.ntx * this.nty).fill(null)
    for (const t of tiles) if (t.z === this.z) this.tiles[(t.y - y0) * this.ntx + (t.x - x0)] = t.heights
  }

  /** 全球像素座標（第 z 層，圖磚 256 像素）。 */
  pixelOf(lat: number, lng: number): [number, number] {
    const S = 256 * 2 ** this.z
    const r = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180
    return [((lng + 180) / 360) * S, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * S]
  }

  private pix(ix: number, iy: number): number {
    const tx = Math.floor(ix / 256) - this.tx0
    const ty = Math.floor(iy / 256) - this.ty0
    if (tx < 0 || ty < 0 || tx >= this.ntx || ty >= this.nty) return NaN
    const h = this.tiles[ty * this.ntx + tx]
    if (!h) return NaN
    return h[(iy - (ty + this.ty0) * 256) * 256 + (ix - (tx + this.tx0) * 256)]
  }

  /** 全球像素座標上的高度（雙線性；缺圖磚的角用有的那幾個；全缺回 NaN）。 */
  atPixel(gx: number, gy: number): number {
    const x = gx - 0.5
    const y = gy - 0.5
    const x0 = Math.floor(x)
    const y0 = Math.floor(y)
    const fx = x - x0
    const fy = y - y0
    const a = this.pix(x0, y0)
    const b = this.pix(x0 + 1, y0)
    const c = this.pix(x0, y0 + 1)
    const d = this.pix(x0 + 1, y0 + 1)
    if (a === a && b === b && c === c && d === d) return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy
    let s = 0
    let wsum = 0
    const add = (v: number, w: number) => {
      if (v === v && w > 0) {
        s += v * w
        wsum += w
      }
    }
    add(a, (1 - fx) * (1 - fy))
    add(b, fx * (1 - fy))
    add(c, (1 - fx) * fy)
    add(d, fx * fy)
    if (wsum > 0) return s / wsum
    for (const v of [a, b, c, d]) if (v === v) return v
    return NaN
  }

  at(lat: number, lng: number): number {
    const [gx, gy] = this.pixelOf(lat, lng)
    return this.atPixel(gx, gy)
  }

  /**
   * 站台座標（公尺，x 東、y 北）→ 全球像素的換算係數。緯度方向用二階展開，
   * 40 公里內誤差不到 0.01 像素，省掉每一點的 log/tan。
   */
  localMap(lat0: number, lng0: number): { gx0: number; gy0: number; kx: number; ky1: number; ky2: number } {
    const S = 256 * 2 ** this.z
    const [gx0, gy0] = this.pixelOf(lat0, lng0)
    const { mLat, mLng } = metersPerDeg(lat0)
    const p = (lat0 * Math.PI) / 180
    const c = Math.cos(p)
    const s = Math.sin(p)
    const u = Math.PI / 180 / mLat
    const k = -S / (2 * Math.PI)
    return { gx0, gy0, kx: S / 360 / mLng, ky1: (k * u) / c, ky2: (k * u * u * s) / (2 * c * c) }
  }
}

// ── 視域計算 ────────────────────────────────────────────────────

export interface Dri3 {
  d: number
  r: number
  i: number
}

export interface ViewshedParams {
  lat: number
  lng: number
  /** 鏡頭離地高（m）。 */
  mastM: number
  /** 目標頂端高（m）。 */
  targetM: number
  /** 熱像實際（天候折減後或自己填的）偵測／辨認／識別距離（m）。 */
  dri: Dri3
  /** 可見光鏡頭的距離（m）；這站沒有可見光鏡頭就不給。 */
  visDri?: Dri3 | null
  /** 等效地球半徑因子。 */
  k: number
  panCenterDeg: number
  panWidthDeg: number
  maxDepressionDeg: number
  waveM: number
  wavePeriodS: number
  /** 低窪 vs 山的分界（m）。 */
  reliefM?: number
  /** 手動遮蔽方位。 */
  blindSectors?: BlindSector[]
}

export interface ViewshedResult {
  lat: number
  lng: number
  groundM: number
  camTopM: number
  /** 算到多遠（m）：兩個鏡頭裡較遠的偵測距離。 */
  maxM: number
  rays: number
  rayStart: Uint32Array
  runEnd: Float32Array
  runCls: Uint8Array
  /** 盲區分段：擋點距站台幾公尺（非盲區為 0）。 */
  runBlock: Float32Array
  /** 各類面積（m²），索引＝計算時的類別（看得到的都在 VIS）。 */
  areaM2: Float64Array
  seaAreaM2: Float64Array
  /** 站台所在的建物／樹比鏡頭還高，已當成鏡頭的架設處忽略。 */
  ownStructureIgnored: boolean
  dri: Dri3
  visDri: Dri3 | null
}

const R_EARTH = 6371000
const BLOCK_LAND = 0
const BLOCK_SEA = 4

/**
 * 每條射線上的取樣距離（m）：遮蔽物網格內每半格一點，外面逐漸放寬到 30 公尺；
 * 有手畫的東西（farStep）時外面也不超過那張網格的半格，薄牆才不會被跳過。
 */
export function sampleDistances(maxM: number, fineR: number, fineStep: number, farStep = Infinity): Float64Array {
  const out: number[] = []
  let d = fineStep
  while (d < maxM) {
    out.push(d)
    d += d < fineR ? fineStep : Math.min(farStep, Math.max(10, Math.min(30, d * 0.004)))
  }
  out.push(maxM)
  return Float64Array.from(out)
}

class Growable {
  end: Float32Array
  cls: Uint8Array
  block: Float32Array
  n = 0
  constructor(cap: number) {
    this.end = new Float32Array(cap)
    this.cls = new Uint8Array(cap)
    this.block = new Float32Array(cap)
  }
  push(end: number, cls: number, block: number) {
    if (this.n === this.end.length) {
      const cap = this.n * 2
      const e = new Float32Array(cap)
      e.set(this.end)
      const c = new Uint8Array(cap)
      c.set(this.cls)
      const b = new Float32Array(cap)
      b.set(this.block)
      this.end = e
      this.cls = c
      this.block = b
    }
    this.end[this.n] = end
    this.cls[this.n] = cls
    this.block[this.n] = block
    this.n++
  }
}

export interface ViewshedOpts {
  /** 射線數（不給就依範圍自動）。 */
  rays?: number
  onRay?: (done: number, total: number) => void
  /** 涵蓋整個範圍的粗網格：手畫的障礙物（遠處）與手畫盲區的遮罩。 */
  far?: ObstacleGrid | null
}

export function computeViewshed(p: ViewshedParams, dem: DemMosaic, grid: ObstacleGrid | null, opts: ViewshedOpts = {}): ViewshedResult {
  const visDri = p.visDri && p.visDri.d > 0 ? p.visDri : null
  const maxM = Math.max(10, p.dri.d, visDri?.d ?? 0)
  const reliefM = p.reliefM ?? 15
  const groundM = Math.max(0, dem.at(p.lat, p.lng) || 0)
  const camTop = groundM + p.mastM
  const kR2 = 2 * p.k * R_EARTH
  const tanDep = p.maxDepressionDeg >= 89.9 ? Infinity : Math.tan((p.maxDepressionDeg * Math.PI) / 180)
  const meanWave = p.waveM * MEAN_WAVE_RATIO
  const wantWave = meanWave > 0 && p.targetM < meanWave
  const waveTan = wantWave ? (2 * meanWave) / waveLengthM(p.wavePeriodS) : 0
  const lm = dem.localMap(p.lat, p.lng)
  const far = opts.far ?? null
  const farMask = far?.blind ?? null

  const fineR = grid ? Math.min(grid.radiusM, maxM) : 0
  const fineStep = grid ? grid.cellM * 0.5 : 10
  const ds = sampleDistances(maxM, fineR, fineStep, far ? far.cellM * 0.5 : Infinity)
  const N = ds.length
  // 每一點代表的環帶面積（不含角度）：d × Δd
  const wArea = new Float64Array(N)
  for (let i = 0; i < N; i++) {
    const prev = i ? ds[i - 1] : 0
    const next = i + 1 < N ? ds[i + 1] : ds[i]
    wArea[i] = ds[i] * Math.max(0, (next - prev) / 2)
  }
  // 分段的結尾取到下一點的中間：點地圖時查到的是「最近的那一點」
  const endAt = new Float64Array(N)
  for (let i = 0; i < N; i++) endAt[i] = i + 1 < N ? (ds[i] + ds[i + 1]) / 2 : maxM

  const refR = fineR > 0 ? fineR : Math.min(maxM, 5000)
  const spacing = fineR > 0 ? 3 * grid!.cellM : 25
  const rays = opts.rays ?? Math.max(720, Math.min(3600, Math.round((2 * Math.PI * refR) / spacing)))
  const dTheta = (2 * Math.PI) / rays
  const sectors = p.blindSectors ?? []

  const runs = new Growable(rays * 8)
  const rayStart = new Uint32Array(rays + 1)
  const areaM2 = new Float64Array(N_CLS)
  const seaAreaM2 = new Float64Array(N_CLS)
  let ownIgnored = false
  // 地形圖磚 30 公尺一格：網格內每半格取一點太密，地形每約 8 公尺重取一次就夠
  const demEvery = Math.max(1, Math.floor(8 / fineStep))
  const recent = new Float64Array(8)

  for (let b = 0; b < rays; b++) {
    rayStart[b] = runs.n
    const brgDeg = (b / rays) * 360
    if (!inSector(brgDeg, p.panCenterDeg, p.panWidthDeg)) {
      runs.push(maxM, CLS.B_SECTOR, 0)
      let a = 0
      for (let i = 0; i < N; i++) a += wArea[i]
      areaM2[CLS.B_SECTOR] += a * dTheta
      opts.onRay?.(b + 1, rays)
      continue
    }
    // 手動遮蔽方位：這個方位從幾公尺開始算看不到
    let manualFrom = Infinity
    for (const sec of sectors) if (inBlindSector(brgDeg, sec)) manualFrom = Math.min(manualFrom, sec.fromM)
    const th = brgDeg * (Math.PI / 180)
    const sx = Math.sin(th)
    const cy = Math.cos(th)
    let maxSlope = -Infinity
    let maxFlat = -Infinity
    let blockKind = BLOCK_LAND
    let blockD = 0
    let blockSurf = 0
    let curCls = -1
    let curBlock = 0
    let hRaw = groundM
    recent.fill(groundM)
    let rIdx = 0

    for (let i = 0; i < N; i++) {
      const d = ds[i]
      const x = d * sx
      const y = d * cy
      if (i % demEvery === 0 || d >= fineR) {
        const v = dem.atPixel(lm.gx0 + lm.kx * x, lm.gy0 + lm.ky1 * y + lm.ky2 * y * y)
        hRaw = v === v ? v : 0
        recent[rIdx] = Math.max(0, hRaw)
        rIdx = (rIdx + 1) & 7
      }
      const sea = hRaw <= 0
      const g = sea ? 0 : hRaw

      let oh = 0
      let okind = 0
      const og = grid && d < fineR ? grid : far
      const fi = far ? gridIndex(far, x, y) : -1
      const gi = og === far ? fi : og ? gridIndex(og, x, y) : -1
      if (og && gi >= 0 && og.heightDm[gi] > 0) {
        oh = og.heightDm[gi] / 10
        okind = og.kind[gi]
      }
      let surf = g
      if (oh > 0) {
        let gRef = recent[0]
        for (let k = 1; k < 8; k++) if (recent[k] < gRef) gRef = recent[k]
        const top = Math.max(g, gRef + oh)
        // 鏡頭就架在這棟建物（這片樹）上：比鏡頭還高的不算，不然整圈都會被自己擋住
        if (d < 50 && top >= camTop - 0.5) {
          ownIgnored = true
          oh = 0
          okind = 0
        } else surf = top
      }

      const c = (d * d) / kR2
      const tTop = g + p.targetM
      let cls: number
      let blk = 0
      if (d >= manualFrom || (farMask !== null && fi >= 0 && farMask[fi] === 1)) {
        cls = CLS.B_MANUAL
      } else if (okind === OBST_TREE) {
        cls = CLS.B_TREE
        blk = d
      } else if (okind === OBST_BUILDING || okind === OBST_WALL) {
        cls = CLS.OBST_SELF
      } else if ((camTop - tTop + c) / d > tanDep) {
        cls = CLS.B_NEAR
      } else if ((tTop - c - camTop) / d < maxSlope) {
        blk = blockD
        if ((tTop - camTop) / d >= maxFlat) cls = CLS.B_CURVE
        else if (blockKind === OBST_BUILDING) cls = CLS.B_BUILDING
        else if (blockKind === OBST_TREE) cls = CLS.B_TREE
        else if (blockKind === OBST_WALL) cls = CLS.B_WALL
        else if (blockKind === BLOCK_SEA) cls = CLS.B_CURVE
        else cls = blockSurf - g < reliefM ? CLS.B_RELIEF : CLS.B_TERRAIN
      } else if (sea && wantWave && (camTop - c) / d < waveTan) {
        cls = CLS.WAVE
      } else cls = CLS.VIS

      // 這一點的地表併進「目前最大仰角」（手畫盲區不是實體，不擋後面）
      const s = (surf - c - camTop) / d
      if (s > maxSlope) {
        maxSlope = s
        blockKind = okind || (sea ? BLOCK_SEA : BLOCK_LAND)
        blockD = d
        blockSurf = surf
      }
      const sf = (surf - camTop) / d
      if (sf > maxFlat) maxFlat = sf

      const a = wArea[i] * dTheta
      areaM2[cls] += a
      if (sea) seaAreaM2[cls] += a
      const code = cls | (sea ? SEA_BIT : 0)
      if (code === curCls && blk === curBlock) runs.end[runs.n - 1] = endAt[i]
      else {
        runs.push(endAt[i], code, blk)
        curCls = code
        curBlock = blk
      }
    }
    opts.onRay?.(b + 1, rays)
  }
  rayStart[rays] = runs.n

  return {
    lat: p.lat,
    lng: p.lng,
    groundM,
    camTopM: camTop,
    maxM,
    rays,
    rayStart,
    runEnd: runs.end.slice(0, runs.n),
    runCls: runs.cls.slice(0, runs.n),
    runBlock: runs.block.slice(0, runs.n),
    areaM2,
    seaAreaM2,
    ownStructureIgnored: ownIgnored,
    dri: p.dri,
    visDri,
  }
}

// ── 選哪個鏡頭、怎麼畫 ──────────────────────────────────────────────

export type SensorSel = 'thermal' | 'visible' | 'both'

export interface DisplayOpts {
  sensor: SensorSel
  /** notch＝缺角（只畫看得到的）；cause＝看不到的也照原因上色。 */
  mode: 'notch' | 'cause'
  /** 只畫海上：陸地（地形高度 > 0）的像素不上色；統計照算，海面另有 seaCounts。 */
  seaOnly?: boolean
}

export const DEFAULT_DISPLAY: DisplayOpts = { sensor: 'thermal', mode: 'cause' }

/** 這一站、這個鏡頭選擇的距離；這站沒有那個鏡頭回 null（這站不算）。 */
export function sensorDri(r: Pick<ViewshedResult, 'dri' | 'visDri'>, sensor: SensorSel): Dri3 | null {
  if (sensor === 'visible') return r.visDri
  if (sensor === 'both' && r.visDri) return { d: Math.max(r.dri.d, r.visDri.d), r: Math.max(r.dri.r, r.visDri.r), i: Math.max(r.dri.i, r.visDri.i) }
  return r.dri
}

/** 計算時的類別 → 畫出來的類別：看得到的照距離分三級；超過這個鏡頭的距離＝範圍外。 */
export function displayClass(code: number, d: number, dri: Dri3 | null): number {
  if (!dri || d > dri.d) return CLS.NONE
  const cls = code & 0x7f
  if (cls === CLS.VIS) return d <= dri.i ? CLS.VIS_I : d <= dri.r ? CLS.VIS_R : CLS.VIS_D
  return cls
}

// ── 查詢：地圖上某一點是什麼 ──────────────────────────────────────

export interface LookupHit {
  station: number
  cls: number
  sea: boolean
  /** 距站台（m）。 */
  dM: number
  bearingDeg: number
  /** 盲區的擋點距站台（m），0＝沒有。 */
  blockM: number
}

function findRun(r: ViewshedResult, ray: number, d: number): number {
  let lo = r.rayStart[ray]
  let hi = r.rayStart[ray + 1] - 1
  if (hi < lo) return -1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (r.runEnd[mid] < d) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function lookupOne(r: ViewshedResult, station: number, lat: number, lng: number, display: DisplayOpts = DEFAULT_DISPLAY): LookupHit | null {
  const dri = sensorDri(r, display.sensor)
  const { mLat, mLng } = metersPerDeg(r.lat)
  const dx = (lng - r.lng) * mLng
  const dy = (lat - r.lat) * mLat
  const d = Math.hypot(dx, dy)
  if (!dri || d > Math.min(r.maxM, dri.d)) return null
  let th = Math.atan2(dx, dy)
  if (th < 0) th += 2 * Math.PI
  const ray = Math.round((th / (2 * Math.PI)) * r.rays) % r.rays
  const k = findRun(r, ray, d)
  if (k < 0) return null
  return {
    station,
    cls: displayClass(r.runCls[k], d, dri),
    sea: (r.runCls[k] & SEA_BIT) !== 0,
    dM: d,
    bearingDeg: (th * 180) / Math.PI,
    blockM: r.runBlock[k],
  }
}

/** 某一點對每一站的結果，以及合併後（多站聯防）算哪一類。 */
export function lookupAt(results: ViewshedResult[], lat: number, lng: number, display: DisplayOpts = DEFAULT_DISPLAY): { best: LookupHit | null; all: LookupHit[] } {
  const all: LookupHit[] = []
  results.forEach((r, i) => {
    const h = lookupOne(r, i, lat, lng, display)
    if (h) all.push(h)
  })
  let best: LookupHit | null = null
  for (const h of all) {
    if (!best || RANK[h.cls] < RANK[best.cls] || (RANK[h.cls] === RANK[best.cls] && h.dM < best.dM)) best = h
  }
  return { best, all }
}

// ── 缺角外框：每個方位最遠看得到哪裡 ─────────────────────────────────

/**
 * 每個方位最遠看得到的點連成的外框（[緯度, 經度]）。整個方位都看不到（扇區外、手動遮蔽、
 * 一出去就被擋）時那一點落在站台上，外框就出現一個「缺角」。中間零星的小盲區（低窪、樹後）
 * 不會讓外框內縮，那些在圖上是挖空的洞。射線太多時每幾條取最短的，缺角不會被抹平。
 */
export function coverageOutline(r: ViewshedResult, dri: Dri3 | null, maxPts = 1440): [number, number][] {
  if (!dri) return []
  const lim = Math.min(dri.d, r.maxM)
  const farAt = new Float64Array(r.rays)
  for (let b = 0; b < r.rays; b++) {
    let start = 0
    let far = 0
    for (let k = r.rayStart[b]; k < r.rayStart[b + 1]; k++) {
      if (start >= lim) break
      const cls = r.runCls[k] & 0x7f
      const end = r.runEnd[k]
      if (cls === CLS.VIS || cls === CLS.WAVE) far = Math.min(end, lim)
      start = end
    }
    farAt[b] = far
  }
  const step = Math.max(1, Math.ceil(r.rays / maxPts))
  const { mLat, mLng } = metersPerDeg(r.lat)
  const pts: [number, number][] = []
  for (let b = 0; b < r.rays; b += step) {
    let m = Infinity
    for (let j = b; j < Math.min(r.rays, b + step); j++) m = Math.min(m, farAt[j])
    const th = (((b + (Math.min(r.rays, b + step) - 1)) / 2 / r.rays) * 2 * Math.PI)
    pts.push(m > 0 ? [r.lat + (m * Math.cos(th)) / mLat, r.lng + (m * Math.sin(th)) / mLng] : [r.lat, r.lng])
  }
  return pts
}

// ── 畫成圖（Web Mercator，可直接當 Leaflet 的 imageOverlay）─────────────

export interface RenderOut {
  rgba: Uint8ClampedArray
  w: number
  h: number
  /** [[南, 西], [北, 東]] */
  bounds: [[number, number], [number, number]]
  /** 合併後各類像素數（索引＝類別）。缺角畫法也照樣數盲區，統計才對。 */
  counts: Float64Array
  seaCounts: Float64Array
  /** 一個像素約幾平方公尺。 */
  pxAreaM2: number
}

function hexRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16)
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

const mercY = (lat: number) => {
  const r = (lat * Math.PI) / 180
  return Math.log(Math.tan(Math.PI / 4 + r / 2))
}
const invMercY = (y: number) => ((2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180) / Math.PI

export function renderViewshed(results: ViewshedResult[], opts: { maxPx?: number; minMPerPx?: number; display?: DisplayOpts } = {}): RenderOut {
  const maxPx = opts.maxPx ?? 1536
  const minM = opts.minMPerPx ?? 2
  const display = opts.display ?? DEFAULT_DISPLAY
  const seaOnly = display.seaOnly === true
  let s = Infinity
  let n = -Infinity
  let w = Infinity
  let e = -Infinity
  for (const r of results) {
    const { mLat, mLng } = metersPerDeg(r.lat)
    s = Math.min(s, r.lat - r.maxM / mLat)
    n = Math.max(n, r.lat + r.maxM / mLat)
    w = Math.min(w, r.lng - r.maxM / mLng)
    e = Math.max(e, r.lng + r.maxM / mLng)
  }
  const mid = metersPerDeg((s + n) / 2)
  const extX = (e - w) * mid.mLng
  const extY = (n - s) * mid.mLat
  const mPerPx = Math.max(minM, Math.max(extX, extY) / maxPx)
  const W = Math.max(1, Math.ceil(extX / mPerPx))
  const H = Math.max(1, Math.ceil(extY / mPerPx))
  const rgba = new Uint8ClampedArray(W * H * 4)
  const counts = new Float64Array(N_CLS)
  const seaCounts = new Float64Array(N_CLS)
  // 缺角畫法：看不到的（盲區、建物本身）不上色，涵蓋範圍自然出現缺角與洞
  const pal = CLASS_INFO.map((c) => [...hexRgb(c.color), display.mode === 'notch' && (c.blind || c === CLASS_INFO[CLS.OBST_SELF]) ? 0 : c.alpha])

  const yN = mercY(n)
  const yS = mercY(s)
  const rowLat = new Float64Array(H)
  for (let py = 0; py < H; py++) rowLat[py] = invMercY(yN + ((py + 0.5) / H) * (yS - yN))
  const st = results
    .map((r) => {
      const dri = sensorDri(r, display.sensor)
      const lim = dri ? Math.min(dri.d, r.maxM) : 0
      return { r, dri, ...metersPerDeg(r.lat), lim2: lim * lim }
    })
    .filter((q) => q.dri)

  for (let py = 0; py < H; py++) {
    const lat = rowLat[py]
    for (let px = 0; px < W; px++) {
      const lng = w + ((px + 0.5) / W) * (e - w)
      let best = 0
      let bestRank = 99
      let bestD = Infinity
      let bestSea = false
      for (const q of st) {
        const dx = (lng - q.r.lng) * q.mLng
        const dy = (lat - q.r.lat) * q.mLat
        const d2 = dx * dx + dy * dy
        if (d2 > q.lim2) continue
        const d = Math.sqrt(d2)
        let th = Math.atan2(dx, dy)
        if (th < 0) th += 2 * Math.PI
        const ray = Math.round((th / (2 * Math.PI)) * q.r.rays) % q.r.rays
        const k = findRun(q.r, ray, d)
        if (k < 0) continue
        const cls = displayClass(q.r.runCls[k], d, q.dri)
        if (!cls) continue
        const rk = RANK[cls]
        if (rk < bestRank || (rk === bestRank && d < bestD)) {
          best = cls
          bestRank = rk
          bestD = d
          bestSea = (q.r.runCls[k] & SEA_BIT) !== 0
        }
      }
      if (!best) continue
      counts[best]++
      if (bestSea) seaCounts[best]++
      if (seaOnly && !bestSea) continue
      const c = pal[best]
      if (!c[3]) continue
      const o = (py * W + px) * 4
      rgba[o] = c[0]
      rgba[o + 1] = c[1]
      rgba[o + 2] = c[2]
      rgba[o + 3] = c[3]
    }
  }
  return { rgba, w: W, h: H, bounds: [[s, w], [n, e]], counts, seaCounts, pxAreaM2: (extX / W) * (extY / H) }
}

// ── 一次算完（Worker 與「沒有 Worker 時」共用）──────────────────────

export interface IrJobStation {
  params: ViewshedParams
  /** 用哪一層地形圖磚。 */
  z: number
  /** OSM 遮蔽物網格半徑（m），0＝不算 OSM 遮蔽物。 */
  obstacleM: number
}

export interface IrJob {
  stations: IrJobStation[]
  tiles: DemTileLike[]
  /** OSM 遮蔽物。 */
  obstacles: Obstacle[]
  /** 手畫、有高度的障礙物（照物理算影子）。 */
  manualObstacles?: Obstacle[]
  /** 手畫盲區（面，[緯度, 經度]）。 */
  manualBlind?: [number, number][][]
  maxPx?: number
  display?: DisplayOpts
}

export interface IrJobOut {
  results: ViewshedResult[]
  image: RenderOut
}

export function runIrJob(job: IrJob, onProgress?: (text: string, frac: number) => void): IrJobOut {
  const results: ViewshedResult[] = []
  const S = job.stations.length
  const manualObs = job.manualObstacles ?? []
  const manualBlind = job.manualBlind ?? []
  job.stations.forEach((st, si) => {
    const mosaic = new DemMosaic(job.tiles.filter((t) => t.z === st.z))
    const maxM = Math.max(st.params.dri.d, st.params.visDri?.d ?? 0)
    let grid: ObstacleGrid | null = null
    if (st.obstacleM > 0) {
      onProgress?.(`第 ${si + 1}/${S} 站：畫建物與樹林`, si / S)
      grid = makeObstacleGrid(st.params.lat, st.params.lng, Math.min(st.obstacleM, maxM))
      rasterizeObstacles(grid, job.obstacles)
      if (manualObs.length) rasterizeObstacles(grid, manualObs)
    }
    // 手畫的東西可能在 OSM 網格外（遠處的倉庫、整片盲區）：另外一張蓋滿整個範圍的粗網格
    let far: ObstacleGrid | null = null
    if (manualObs.length || manualBlind.length) {
      far = makeObstacleGrid(st.params.lat, st.params.lng, maxM, 1024, true)
      rasterizeObstacles(far, manualObs)
      rasterizeBlind(far, manualBlind)
    }
    let last = 0
    results.push(
      computeViewshed(st.params, mosaic, grid, {
        far,
        onRay: (done, total) => {
          // 每 5% 回報一次，不要把訊息塞爆
          const f = done / total
          if (f - last >= 0.05 || done === total) {
            last = f
            onProgress?.(`第 ${si + 1}/${S} 站：算視線 ${Math.round(f * 100)}%`, (si + f * 0.9) / S)
          }
        },
      }),
    )
  })
  onProgress?.('畫成地圖', 0.97)
  return { results, image: renderViewshed(results, { maxPx: job.maxPx, display: job.display }) }
}
