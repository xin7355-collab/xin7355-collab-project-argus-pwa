// ── 匯入風哨的站台：備份、加密備份、同步包 ─────────────────────────────
//
// 站台座標已經在風哨（使用者自己的另一個 App）建好了，這裡直接帶過來，
// 照類別分到 Argus 的雷達涵蓋、紅外線站台、無線電中繼台、瞭望哨。
//
// 只讀「名稱、類別、座標」。風哨的完整備份裡還有授權碼、開啟密碼的雜湊、團隊金鑰，
// 那些是憑證：這裡一個都不留（不存、不顯示、不寫 log），解析完只剩站台清單。
//
// 認得的檔案（照風哨匯出的程式）：
//   {galepost:'full1', scope:{kind:'all'|'type'|'cfg'}, db:{stations, types}}  備份
//   {galepost:'enc1', salt, iv, data}   加密備份：PBKDF2-SHA256 15 萬次 → AES-GCM 256
//   {galepost:'sync1', body:{stations, types}}  團隊同步包（站台的 type 直接是類別名稱）
//   {galepost:'team1', …}               團隊邀請檔：沒有站台
//   舊版備份：DB 本身（有 stations、types 陣列，沒有 galepost 標記）
// 備份裡站台的 type 是類別 id，要用 types 對回名稱；同步包的 type 已經是名稱。
// 風哨匯出時可以關掉「備份含座標」，那種備份每站的 lat/lng 都是 null。

import { normalizeIrStation, type IrStation } from './irStation.ts'
import { normalizeRadarSite, type RadarSite } from './radar.ts'
import { normalizeRepeater, type Repeater } from './radio.ts'
import { normalizeLookout, type Lookout } from './lookout.ts'

export type GpTarget = 'radar' | 'ir' | 'radio' | 'lookout' | 'skip'
export type GpDest = Exclude<GpTarget, 'skip'>

/** 下拉選單的選項（順序＝顯示順序）。 */
export const GP_TARGETS: { id: GpTarget; label: string }[] = [
  { id: 'radar', label: '📡 雷達涵蓋' },
  { id: 'ir', label: '🌡️ 紅外線站台' },
  { id: 'radio', label: '📻 中繼台' },
  { id: 'lookout', label: '👁️ 瞭望哨' },
  { id: 'skip', label: '不匯入' },
]

export interface GpStation {
  name: string
  /** 風哨的類別名稱（例：岸際雷達）。 */
  group: string
  lat: number | null
  lng: number | null
}

export interface GpGroup {
  label: string
  total: number
  withCoords: number
  /** 依類別名稱猜的去處；使用者可以改。 */
  guess: GpTarget
}

export interface GpData {
  kind: 'backup' | 'typeBackup' | 'sync' | 'legacy'
  stations: GpStation[]
  groups: GpGroup[]
  /** 備份裡每一站都沒座標：多半是風哨匯出時關了「備份含座標」。 */
  coordsStripped: boolean
}

export interface GpEncrypted {
  salt: string
  iv: string
  data: string
}

export type GpParse =
  | { status: 'ok'; data: GpData }
  | { status: 'encrypted'; pack: GpEncrypted }
  | { status: 'error'; message: string }

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const err = (message: string): GpParse => ({ status: 'error', message })

/** 舊版備份＝風哨的 DB 本身：stations 與 types 兩個陣列都有（Argus 自己的備份沒有 types）。 */
function isLegacyDb(o: Obj): boolean {
  return o.galepost === undefined && Array.isArray(o.stations) && Array.isArray(o.types)
}

/**
 * 給其他「匯入備份」按鈕用：這段文字是不是風哨的檔案。
 * 是的話轉給風哨匯入，不要回「檔案格式不對」：使用者手上就是一個檔案，不該要人先分辨該按哪顆。
 */
export function looksLikeGalepost(text: string): boolean {
  try {
    const o: unknown = JSON.parse(text)
    return isObj(o) && (typeof o.galepost === 'string' || isLegacyDb(o))
  } catch {
    return false
  }
}

/** 類別名稱猜要放哪。猜不到就先不匯入，讓使用者自己選：放錯地方比不放更難收拾。 */
export function guessTarget(label: string): GpTarget {
  if (/紅外|熱影像|熱像|光電|夜視/.test(label)) return 'ir'
  if (/雷達/.test(label)) return 'radar'
  if (/中繼|無線電|基地[臺台]/.test(label)) return 'radio'
  if (/瞭望|哨/.test(label)) return 'lookout'
  return 'skip'
}

/** 座標：數字或數字字串、在合理範圍、不是 (0,0)（沒填常被存成 0）。不合格回 null。 */
export function coordOf(lat: unknown, lng: unknown): [number, number] | null {
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN)
  const a = num(lat)
  const b = num(lng)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  if (Math.abs(a) > 90 || Math.abs(b) > 180) return null
  if (a === 0 && b === 0) return null
  return [a, b]
}

function typeLabels(types: unknown): Map<string, string> {
  const m = new Map<string, string>()
  if (!Array.isArray(types)) return m
  for (const t of types) {
    if (isObj(t) && typeof t.id === 'string') m.set(t.id, typeof t.label === 'string' && t.label.trim() ? t.label.trim() : t.id)
  }
  return m
}

/** 只挑名稱、類別、座標出來；其他欄位（狀態、備註、憑證）一律不碰。 */
function collect(kind: GpData['kind'], raw: unknown[], labels: Map<string, string> | null): GpParse {
  const stations: GpStation[] = []
  for (const r of raw) {
    if (!isObj(r)) continue
    const t = typeof r.type === 'string' ? r.type.trim() : ''
    const c = coordOf(r.lat, r.lng)
    stations.push({
      name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : '未命名站台',
      group: (labels ? labels.get(t) : t) || '未分類',
      lat: c ? c[0] : null,
      lng: c ? c[1] : null,
    })
  }
  if (!stations.length) return err(kind === 'sync' ? '這個同步包裡沒有站台' : '這份風哨備份裡沒有站台')
  const groups = new Map<string, GpGroup>()
  for (const s of stations) {
    const g = groups.get(s.group) ?? { label: s.group, total: 0, withCoords: 0, guess: guessTarget(s.group) }
    g.total++
    if (s.lat !== null) g.withCoords++
    groups.set(s.group, g)
  }
  // 同步包一定帶座標（有填的話）；只有備份會因為「備份含座標」關掉而整份沒座標
  const coordsStripped = kind !== 'sync' && stations.every((s) => s.lat === null)
  return { status: 'ok', data: { kind, stations, groups: [...groups.values()], coordsStripped } }
}

export function parseGalepostObject(o: unknown): GpParse {
  if (!isObj(o)) return err('不是風哨的檔案：請在風哨的「設定」按「匯出備份」，或用團隊的「匯出同步包」')
  const tag = o.galepost
  if (tag === 'enc1') {
    if (typeof o.salt === 'string' && typeof o.iv === 'string' && typeof o.data === 'string') {
      return { status: 'encrypted', pack: { salt: o.salt, iv: o.iv, data: o.data } }
    }
    return err('風哨的加密備份不完整（可能存檔時被截斷）：請在風哨重新匯出')
  }
  if (tag === 'team1') return err('這是風哨的「團隊邀請檔」，裡面沒有站台：請在風哨匯出「備份」或「同步包」')
  if (tag === 'sync1') {
    const body = isObj(o.body) ? o.body : null
    if (!body || !Array.isArray(body.stations)) return err('風哨的同步包不完整：請在風哨重新匯出')
    return collect('sync', body.stations, null)
  }
  if (tag === 'full1') {
    const scope = isObj(o.scope) ? o.scope : {}
    if (scope.kind === 'cfg') return err('這是風哨「僅設定」的備份，裡面沒有站台：請在風哨的「匯出範圍」選「全部」或某一類再匯出')
    const db = isObj(o.db) ? o.db : null
    if (!db || !Array.isArray(db.stations)) return err('風哨的備份不完整：請在風哨重新匯出')
    return collect(scope.kind === 'type' ? 'typeBackup' : 'backup', db.stations, typeLabels(db.types))
  }
  if (typeof tag === 'string') return err(`這個風哨檔案是新的格式（${tag.slice(0, 16)}），這版 Argus 還不認得`)
  if (isLegacyDb(o)) return collect('legacy', o.stations as unknown[], typeLabels(o.types))
  return err('不是風哨的檔案：請在風哨的「設定」按「匯出備份」，或用團隊的「匯出同步包」')
}

/** 檔案內容或貼上的文字 → 站台清單／要密碼／錯誤（錯誤訊息直接給使用者看）。 */
export function parseGalepost(text: string): GpParse {
  let o: unknown
  try {
    o = JSON.parse(text.trim())
  } catch {
    return err('讀不懂這段內容：要貼風哨「複製備份內容」的整段文字（從 { 開頭到 } 結尾）')
  }
  return parseGalepostObject(o)
}

const b64d = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

/**
 * 解開風哨的加密備份（跟風哨同一套：PBKDF2-SHA256 15 萬次 → AES-GCM 256）。
 * 解出來的整份備份只拿來挑站台，不留著：裡面有憑證。
 * 丟出的錯誤訊息可以直接給使用者看。
 */
export async function decryptGalepost(pack: GpEncrypted, password: string, subtle: SubtleCrypto = globalThis.crypto.subtle): Promise<unknown> {
  let salt: Uint8Array<ArrayBuffer>, iv: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>
  try {
    salt = b64d(pack.salt)
    iv = b64d(pack.iv)
    data = b64d(pack.data)
  } catch {
    throw new Error('加密備份的內容壞了（可能存檔時被截斷）：請在風哨重新匯出')
  }
  let key: CryptoKey
  try {
    const km = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
    key = await subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 150_000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['decrypt'])
  } catch {
    throw new Error('這個瀏覽器不能解密：請在風哨改用一般的「匯出備份」')
  }
  let plain: ArrayBuffer
  try {
    plain = await subtle.decrypt({ name: 'AES-GCM', iv }, key, data)
  } catch {
    // AES-GCM 驗證失敗：密碼錯，或檔案被改過／截斷，兩種從密文分不出來
    throw new Error('密碼不對（或檔案不完整）：請再輸入一次，大小寫要一樣')
  }
  try {
    return JSON.parse(new TextDecoder().decode(plain))
  } catch {
    throw new Error('解開了，但裡面不是風哨的備份')
  }
}

export interface GpPlace {
  name: string
  lat: number
  lng: number
}

export interface GpPlan {
  add: Record<GpDest, GpPlace[]>
  /** 同名、而且 100 公尺內已經有了：同一份檔案匯兩次不會變兩份。 */
  dup: string[]
  /** 沒座標（或座標不合理）。 */
  noCoord: string[]
  /** 類別選了「不匯入」。 */
  skipped: string[]
}

const DUP_M = 100

function distM(a: GpPlace, b: GpPlace): number {
  const k = Math.PI / 180
  const x = (b.lng - a.lng) * k * Math.cos(((a.lat + b.lat) / 2) * k)
  const y = (b.lat - a.lat) * k
  return Math.hypot(x, y) * 6_371_000
}

/** 照使用者選的去處分好；重複、沒座標、不匯入分開記，畫面上逐項講。 */
export function planGalepost(data: GpData, mapping: Record<string, GpTarget>, existing: Record<GpDest, GpPlace[]>): GpPlan {
  const add: Record<GpDest, GpPlace[]> = { radar: [], ir: [], radio: [], lookout: [] }
  const plan: GpPlan = { add, dup: [], noCoord: [], skipped: [] }
  for (const s of data.stations) {
    const dest = mapping[s.group] ?? guessTarget(s.group)
    if (dest === 'skip') {
      plan.skipped.push(s.name)
      continue
    }
    if (s.lat === null || s.lng === null) {
      plan.noCoord.push(s.name)
      continue
    }
    const p: GpPlace = { name: s.name, lat: s.lat, lng: s.lng }
    const same = (e: GpPlace) => e.name.trim() === p.name && distM(e, p) <= DUP_M
    if (existing[dest].some(same) || add[dest].some(same)) {
      plan.dup.push(s.name)
      continue
    }
    add[dest].push(p)
  }
  return plan
}

export interface GpRecords {
  radar: Omit<RadarSite, 'id'>[]
  ir: Omit<IrStation, 'id'>[]
  radio: Omit<Repeater, 'id'>[]
  lookout: Omit<Lookout, 'id'>[]
}

function noId<T extends { id: string }>(r: T): Omit<T, 'id'> {
  const { id: _id, ...rest } = r
  void _id
  return rest
}

/** 規格（天線高、鏡頭距離、頻率…）風哨沒有，先用各功能的預設值；匯入後要逐站檢查。 */
export function buildRecords(plan: GpPlan): GpRecords {
  return {
    radar: plan.add.radar.map((p) => noId(normalizeRadarSite({ ...p }))),
    ir: plan.add.ir.map((p) => noId(normalizeIrStation({ ...p }))),
    radio: plan.add.radio.map((p) => noId(normalizeRepeater({ ...p }))),
    lookout: plan.add.lookout.map((p) => noId(normalizeLookout({ ...p }))),
  }
}
