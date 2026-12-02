// ── 紅外線站台的遮蔽物：建物、樹林、堤防圍牆（OpenStreetMap）＋ 畫成高度網格 ────────
//
// 地形圖磚（dem.ts）是 30 公尺網格，一棟房子、一條 20 公尺寬的木麻黃防風林、一道海堤都「看不見」，
// 偏偏低架的熱像儀最常被這些擋。所以另外向 OpenStreetMap 要這三類，畫成站台周圍的高度網格，
// 視線計算時疊在地形上面。
//
// 高度從哪來（面板會講比例，讓人知道準不準）：
//   1. OSM 有標 height → 用它（「12」「12 m」「40 ft」都認得）。
//   2. 有標樓層 building:levels → 樓層 × 3.2 m。
//   3. 都沒有 → 依種類用預設：一般建物用面板設定（預設 9 m≈三層透天），倉庫工廠至少 10 m，
//      棚子車庫 3 m，溫室 4 m；樹林用面板設定（預設 12 m，海岸木麻黃約 10–15 m）。
// 地形圖磚是地表模型（含部分建物與樹冠），疊加時要扣掉重複的部分，那在 viewshed.ts 處理。
//
// 網格只畫在站台周圍（半徑＝面板的「查詢範圍」），最多 2048×2048 格；格子大小依範圍自動調整
// （3 公里約 3 公尺一格）。線狀的（樹籬、圍牆、海堤）至少畫成「4 連通」，視線不會從斜線的縫隙鑽過去。

import type { OsmElement } from './overpassClient.ts'

export const OBST_BUILDING = 1
export const OBST_TREE = 2
export const OBST_WALL = 3
export type ObstKind = typeof OBST_BUILDING | typeof OBST_TREE | typeof OBST_WALL

export interface Obstacle {
  kind: ObstKind
  heightM: number
  /** 面：外環（[緯度, 經度]）。內環（中庭）不算，寧可多擋一點。 */
  rings?: [number, number][][]
  /** 線：折線（[緯度, 經度]）。 */
  line?: [number, number][]
  /** 線的寬度（m）。 */
  widthM?: number
  /** 高度來源：OSM 有標、樓層換算、預設。 */
  src: 'tag' | 'levels' | 'default'
}

export interface ObstacleFlags {
  buildings: boolean
  trees: boolean
  walls: boolean
}

export interface ObstacleDefaults {
  buildingM: number
  treeM: number
}

/** OSM 的高度字串 → 公尺。認得「12」「12.5 m」「12m」「40 ft」「40'」；多個值取最大。 */
export function parseHeightM(v: string | undefined): number | null {
  if (!v) return null
  let best: number | null = null
  for (const part of v.split(';')) {
    const m = part.trim().match(/^~?\s*(\d+(?:[.,]\d+)?)\s*(m|meters?|ft|feet|'|公尺)?$/i)
    if (!m) continue
    let h = Number(m[1].replace(',', '.'))
    const unit = (m[2] ?? '').toLowerCase()
    if (unit === 'ft' || unit === 'feet' || unit === "'") h *= 0.3048
    if (Number.isFinite(h) && h > 0 && h < 1000 && (best === null || h > best)) best = h
  }
  return best
}

const LOW_BUILDING = /^(shed|hut|garage|garages|carport|roof|kiosk|cabin|toilets|container|shelter|ruins|bunker|service)$/
const BIG_BUILDING = /^(industrial|warehouse|factory|hangar|manufacture|retail|supermarket)$/

/** 建物高度（m）與來源。 */
export function buildingHeight(tags: Record<string, string>, def: number): { h: number; src: Obstacle['src'] } {
  const tag = parseHeightM(tags.height) ?? parseHeightM(tags['building:height'])
  if (tag !== null) return { h: tag, src: 'tag' }
  const lv = Number(tags['building:levels'])
  if (Number.isFinite(lv) && lv > 0 && lv < 200) {
    const roof = Number(tags['roof:levels'])
    return { h: (lv + (Number.isFinite(roof) && roof > 0 ? roof * 0.5 : 0)) * 3.2, src: 'levels' }
  }
  const b = tags.building ?? ''
  if (LOW_BUILDING.test(b)) return { h: 3, src: 'default' }
  if (b === 'greenhouse') return { h: 4, src: 'default' }
  if (BIG_BUILDING.test(b)) return { h: Math.max(def, 10), src: 'default' }
  return { h: def, src: 'default' }
}

type LatLng = [number, number]

function geomOf(g: { lat: number; lon: number }[] | undefined): LatLng[] {
  return (g ?? []).filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon)).map((p) => [p.lat, p.lon])
}

function isClosed(pts: LatLng[]): boolean {
  return pts.length >= 4 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]
}

/** 一個 OSM 元素 → 遮蔽物（不認得或不在勾選範圍回 null）。 */
export function obstacleFromElement(el: OsmElement, def: ObstacleDefaults, flags: ObstacleFlags): Obstacle | null {
  const tags = el.tags ?? {}
  const tagH = parseHeightM(tags.height)
  const outer: LatLng[][] =
    el.type === 'relation'
      ? (el.members ?? []).filter((m) => m.role === 'outer' || m.role === '').map((m) => geomOf(m.geometry)).filter((r) => r.length >= 3)
      : []
  const way = el.type === 'way' ? geomOf(el.geometry) : []
  const area = (kind: ObstKind, h: number, src: Obstacle['src']): Obstacle | null => {
    if (el.type === 'relation') return outer.length ? { kind, heightM: h, rings: outer, src } : null
    return way.length >= 3 ? { kind, heightM: h, rings: [way], src } : null
  }
  const line = (kind: ObstKind, h: number, widthM: number): Obstacle | null =>
    way.length >= 2 ? { kind, heightM: tagH ?? h, line: way, widthM, src: tagH !== null ? 'tag' : 'default' } : null

  if (tags.building && tags.building !== 'no') {
    if (!flags.buildings) return null
    const { h, src } = buildingHeight(tags, def.buildingM)
    return area(OBST_BUILDING, h, src)
  }
  const mm = tags.man_made
  if (mm === 'storage_tank' || mm === 'silo') {
    if (!flags.buildings) return null
    return area(OBST_BUILDING, tagH ?? (mm === 'silo' ? 20 : 15), tagH !== null ? 'tag' : 'default')
  }
  const nat = tags.natural
  if (nat === 'wood' || tags.landuse === 'forest' || nat === 'scrub') {
    if (!flags.trees) return null
    const h = tagH ?? (nat === 'scrub' ? 3 : def.treeM)
    const src: Obstacle['src'] = tagH !== null ? 'tag' : 'default'
    // 少數樹林畫成沒封口的線（多半是邊界線），當成 15 公尺寬的帶狀林
    if (el.type === 'way' && !isClosed(way)) return way.length >= 2 ? { kind: OBST_TREE, heightM: h, line: way, widthM: 15, src } : null
    return area(OBST_TREE, h, src)
  }
  if (nat === 'tree_row') return flags.trees ? line(OBST_TREE, def.treeM, 8) : null
  const bar = tags.barrier
  if (bar === 'hedge') return flags.trees ? line(OBST_TREE, 2, 2) : null
  if (bar === 'wall') return flags.walls ? line(OBST_WALL, 2.5, 1) : null
  if (bar === 'city_wall') return flags.walls ? line(OBST_WALL, 6, 4) : null
  if (mm === 'dyke') return flags.walls ? line(OBST_WALL, 4, 10) : null
  if (mm === 'breakwater') {
    if (!flags.walls) return null
    // 防波堤有時畫成面
    if (el.type === 'way' && isClosed(way)) return area(OBST_WALL, tagH ?? 5, tagH !== null ? 'tag' : 'default')
    return line(OBST_WALL, 5, 15)
  }
  return null
}

export function obstaclesFromElements(els: OsmElement[], def: ObstacleDefaults, flags: ObstacleFlags): Obstacle[] {
  const out: Obstacle[] = []
  for (const el of els) {
    const o = obstacleFromElement(el, def, flags)
    if (o && o.heightM > 0) out.push(o)
  }
  return out
}

/** Overpass 查詢字串。bbox＝[西, 南, 東, 北]。 */
export function obstacleQuery(b: [number, number, number, number], flags: ObstacleFlags): string {
  const bb = `(${b[1].toFixed(5)},${b[0].toFixed(5)},${b[3].toFixed(5)},${b[2].toFixed(5)})`
  const parts: string[] = []
  if (flags.buildings) {
    parts.push(`way["building"]["building"!="no"]${bb};`)
    parts.push(`relation["building"]["type"="multipolygon"]${bb};`)
    parts.push(`way["man_made"~"^(storage_tank|silo)$"]${bb};`)
  }
  if (flags.trees) {
    parts.push(`way["natural"~"^(wood|tree_row|scrub)$"]${bb};`)
    parts.push(`relation["natural"~"^(wood|scrub)$"]${bb};`)
    parts.push(`way["landuse"="forest"]${bb};`)
    parts.push(`relation["landuse"="forest"]${bb};`)
    parts.push(`way["barrier"="hedge"]${bb};`)
  }
  if (flags.walls) {
    parts.push(`way["barrier"~"^(wall|city_wall)$"]${bb};`)
    parts.push(`way["man_made"~"^(dyke|breakwater)$"]${bb};`)
  }
  return `[out:json][timeout:90];(${parts.join('')});out geom qt;`
}

export interface ObstacleSummary {
  buildings: number
  trees: number
  walls: number
  /** 建物裡有標高度或樓層的比例（0–1）。 */
  buildingKnown: number
}

export function summarizeObstacles(list: Obstacle[]): ObstacleSummary {
  let buildings = 0
  let trees = 0
  let walls = 0
  let known = 0
  for (const o of list) {
    if (o.kind === OBST_BUILDING) {
      buildings++
      if (o.src !== 'default') known++
    } else if (o.kind === OBST_TREE) trees++
    else walls++
  }
  return { buildings, trees, walls, buildingKnown: buildings ? known / buildings : 0 }
}

// ── 高度網格 ──────────────────────────────────────────────────

export interface ObstacleGrid {
  lat0: number
  lng0: number
  /** 一格幾公尺。 */
  cellM: number
  /** 網格是 n×n，以站台為中心。 */
  n: number
  radiusM: number
  mLat: number
  mLng: number
  /** 每格最高遮蔽物高度（公寸，0＝沒有）。 */
  heightDm: Uint16Array
  kind: Uint8Array
  /** 手畫盲區遮罩（1＝這格直接算看不到）；不是遮蔽物，不擋後面的視線。 */
  blind?: Uint8Array
}

/** 這個緯度一度是幾公尺（WGS84 近似，精度遠高於這裡的需要）。 */
export function metersPerDeg(lat: number): { mLat: number; mLng: number } {
  const p = (lat * Math.PI) / 180
  return {
    mLat: 111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p),
    mLng: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p),
  }
}

export function makeObstacleGrid(lat0: number, lng0: number, radiusM: number, maxCells = 2048, withBlind = false): ObstacleGrid {
  const cellM = Math.max(2, (2 * radiusM) / maxCells)
  const n = Math.min(maxCells, Math.ceil((2 * radiusM) / cellM))
  const { mLat, mLng } = metersPerDeg(lat0)
  const g: ObstacleGrid = { lat0, lng0, cellM, n, radiusM, mLat, mLng, heightDm: new Uint16Array(n * n), kind: new Uint8Array(n * n) }
  if (withBlind) g.blind = new Uint8Array(n * n)
  return g
}

/** 站台座標系（公尺，x 向東、y 向北）→ 格子索引；超出回 -1。 */
export function gridIndex(g: ObstacleGrid, xM: number, yM: number): number {
  const i = Math.floor(xM / g.cellM + g.n / 2)
  const j = Math.floor(yM / g.cellM + g.n / 2)
  if (i < 0 || j < 0 || i >= g.n || j >= g.n) return -1
  return j * g.n + i
}

function setCell(g: ObstacleGrid, i: number, j: number, kind: ObstKind, hDm: number): boolean {
  if (i < 0 || j < 0 || i >= g.n || j >= g.n) return false
  const idx = j * g.n + i
  if (hDm > g.heightDm[idx]) {
    g.heightDm[idx] = hDm
    g.kind[idx] = kind
  }
  return true
}

/** [緯度, 經度] → 格子座標（可有小數；格子 (i,j) 的中心在 (i+0.5, j+0.5)）。 */
function toCell(g: ObstacleGrid, p: LatLng): [number, number] {
  return [((p[1] - g.lng0) * g.mLng) / g.cellM + g.n / 2, ((p[0] - g.lat0) * g.mLat) / g.cellM + g.n / 2]
}

function fillRing(g: ObstacleGrid, ring: [number, number][], kind: ObstKind, hDm: number, set = (i: number, j: number) => setCell(g, i, j, kind, hDm)): number {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const [x, y] of ring) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  if (maxX < 0 || maxY < 0 || minX > g.n || minY > g.n) return 0
  let count = 0
  const j0 = Math.max(0, Math.ceil(minY - 0.5))
  const j1 = Math.min(g.n - 1, Math.floor(maxY - 0.5))
  const xs: number[] = []
  for (let j = j0; j <= j1; j++) {
    const yc = j + 0.5
    xs.length = 0
    for (let k = 0, m = ring.length - 1; k < ring.length; m = k++) {
      const a = ring[m]
      const b = ring[k]
      if (a[1] <= yc !== b[1] <= yc) xs.push(a[0] + ((yc - a[1]) * (b[0] - a[0])) / (b[1] - a[1]))
    }
    xs.sort((p, q) => p - q)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil(xs[k] - 0.5))
      const i1 = Math.min(g.n - 1, Math.floor(xs[k + 1] - 0.5))
      for (let i = i0; i <= i1; i++) if (set(i, j)) count++
    }
  }
  // 比一格還小的建物（小屋、塔）一個格子中心都沒蓋到：至少畫它所在的那格
  if (count === 0) {
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    if (set(Math.floor(cx), Math.floor(cy))) count++
  }
  return count
}

function stampLine(g: ObstacleGrid, pts: [number, number][], widthCells: number, kind: ObstKind, hDm: number): number {
  // 半徑至少 0.75 格：斜線經過格子角落時，四個格子中心都在 0.707 格內，畫出來是 4 連通
  const r = Math.max(widthCells / 2, 0.75)
  const r2 = r * r
  let count = 0
  for (let s = 1; s < pts.length; s++) {
    const [ax, ay] = pts[s - 1]
    const [bx, by] = pts[s]
    if (Math.max(ax, bx) < -r || Math.max(ay, by) < -r || Math.min(ax, bx) > g.n + r || Math.min(ay, by) > g.n + r) continue
    const len = Math.hypot(bx - ax, by - ay)
    const steps = Math.max(1, Math.ceil(len / 0.5))
    for (let t = 0; t <= steps; t++) {
      const px = ax + ((bx - ax) * t) / steps
      const py = ay + ((by - ay) * t) / steps
      for (let j = Math.floor(py - r); j <= Math.ceil(py + r); j++)
        for (let i = Math.floor(px - r); i <= Math.ceil(px + r); i++) {
          const dx = i + 0.5 - px
          const dy = j + 0.5 - py
          if (dx * dx + dy * dy <= r2 && setCell(g, i, j, kind, hDm)) count++
        }
    }
  }
  return count
}

/** 把遮蔽物畫進網格；回傳畫到幾格（重複的格子會重算，只當參考）。 */
export function rasterizeObstacles(g: ObstacleGrid, list: Obstacle[]): number {
  let count = 0
  for (const o of list) {
    const hDm = Math.max(1, Math.min(65535, Math.round(o.heightM * 10)))
    if (o.rings) for (const ring of o.rings) count += fillRing(g, ring.map((p) => toCell(g, p)), o.kind, hDm)
    if (o.line) count += stampLine(g, o.line.map((p) => toCell(g, p)), (o.widthM ?? 1) / g.cellM, o.kind, hDm)
  }
  return count
}

/** 手畫盲區畫進遮罩（網格要用 withBlind 建）；回傳畫到幾格。 */
export function rasterizeBlind(g: ObstacleGrid, rings: [number, number][][]): number {
  const mask = g.blind
  if (!mask) return 0
  let count = 0
  const set = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= g.n || j >= g.n) return false
    mask[j * g.n + i] = 1
    return true
  }
  for (const ring of rings) count += fillRing(g, ring.map((p) => toCell(g, p)), OBST_BUILDING, 0, set)
  return count
}
