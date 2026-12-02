// ── 紅外線站台：手畫的障礙物與盲區（只存本機）─────────────────────────────
//
// OSM 沒畫到的東西（新蓋的倉庫、臨時貨櫃、一排新種的防風林）、或現場知道「那一塊就是看不到」，
// 讓使用者在地圖上點點畫出來：
//   - 建物、樹林、牆：有高度，照物理算影子（跟 OSM 的遮蔽物同一套，見 irObstacles.ts）。
//   - 直接當盲區：不用高度，畫起來的那一塊所有站都算看不到（現場經驗、管制區）。
// 每站另外可以設「遮蔽方位」（irStation.ts 的 BlindSector），那是跟著站台走的。

import { OBST_BUILDING, OBST_TREE, OBST_WALL, type Obstacle } from './irObstacles.ts'

export type ManualKind = 'building' | 'tree' | 'wall' | 'blind'

export interface ManualShape {
  id: string
  name: string
  kind: ManualKind
  /** 高度（m）；盲區不用。 */
  heightM: number
  /** true＝面（封閉），false＝線。盲區一定是面。 */
  closed: boolean
  /** [緯度, 經度]，面不必重複第一點。 */
  pts: [number, number][]
}

/** 正在地圖上畫的那一個（還沒存）。 */
export interface IrDraw {
  kind: ManualKind
  closed: boolean
  heightM: number
  name: string
  pts: [number, number][]
}

export const MANUAL_KINDS: { id: ManualKind; label: string; icon: string; defaultM: number; color: string }[] = [
  { id: 'building', label: '建物', icon: '🏢', defaultM: 10, color: '#dc2626' },
  { id: 'tree', label: '樹林／樹排', icon: '🌲', defaultM: 12, color: '#7c3aed' },
  { id: 'wall', label: '牆／堤防', icon: '🧱', defaultM: 3, color: '#f472b6' },
  { id: 'blind', label: '直接當盲區', icon: '🚫', defaultM: 0, color: '#0f172a' },
]

/** 線的寬度（m）：牆薄、樹排一排樹、建物畫成線時當一排房子。 */
const LINE_WIDTH: Record<Exclude<ManualKind, 'blind'>, number> = { wall: 1, tree: 8, building: 12 }
const KIND_CODE: Record<Exclude<ManualKind, 'blind'>, Obstacle['kind']> = { building: OBST_BUILDING, tree: OBST_TREE, wall: OBST_WALL }

export function manualKind(id: ManualKind) {
  return MANUAL_KINDS.find((k) => k.id === id) ?? MANUAL_KINDS[0]
}

/** 至少要幾點：面 3 點、線 2 點。 */
export function minPoints(closed: boolean): number {
  return closed ? 3 : 2
}

/** 有高度的手畫障礙物 → 遮蔽物（給視線計算）。 */
export function manualToObstacles(list: ManualShape[]): Obstacle[] {
  const out: Obstacle[] = []
  for (const m of list) {
    if (m.kind === 'blind' || !(m.heightM > 0) || m.pts.length < minPoints(m.closed)) continue
    const kind = KIND_CODE[m.kind]
    if (m.closed) out.push({ kind, heightM: m.heightM, rings: [[...m.pts, m.pts[0]]], src: 'tag' })
    else out.push({ kind, heightM: m.heightM, line: m.pts, widthM: LINE_WIDTH[m.kind], src: 'tag' })
  }
  return out
}

/** 手畫盲區 → 多邊形外環（給視線計算畫成「看不到」的遮罩）。 */
export function manualBlindRings(list: ManualShape[]): [number, number][][] {
  return list.filter((m) => m.kind === 'blind' && m.pts.length >= 3).map((m) => [...m.pts, m.pts[0]])
}

const LS = 'argus.irManual.v1'

export function newManualId(): string {
  return 'im' + Math.abs(Date.now() ^ ((Math.random() * 1e9) | 0)).toString(36)
}

export function normalizeManual(r: Partial<ManualShape>): ManualShape | null {
  const kind: ManualKind = MANUAL_KINDS.some((k) => k.id === r.kind) ? (r.kind as ManualKind) : 'building'
  const pts = Array.isArray(r.pts)
    ? r.pts.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180).map((p) => [p[0], p[1]] as [number, number])
    : []
  const closed = kind === 'blind' ? true : r.closed !== false
  if (pts.length < minPoints(closed)) return null
  const h = typeof r.heightM === 'number' && Number.isFinite(r.heightM) ? r.heightM : manualKind(kind).defaultM
  return {
    id: typeof r.id === 'string' ? r.id : newManualId(),
    name: typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 40) : manualKind(kind).label,
    kind,
    heightM: kind === 'blind' ? 0 : Math.max(0.5, Math.min(500, h)),
    closed,
    pts: pts.slice(0, 200),
  }
}

export function loadManual(): ManualShape[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LS) || '[]')
    if (!Array.isArray(raw)) return []
    return raw.map((x) => normalizeManual(x)).filter((x): x is ManualShape => x !== null)
  } catch {
    return []
  }
}

export function persistManual(list: ManualShape[]): void {
  try {
    localStorage.setItem(LS, JSON.stringify(list))
  } catch {
    /* 空間滿：這一輪不存 */
  }
}
