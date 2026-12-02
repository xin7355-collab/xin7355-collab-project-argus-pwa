import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  looksLikeGalepost,
  parseGalepost,
  parseGalepostObject,
  decryptGalepost,
  guessTarget,
  coordOf,
  planGalepost,
  buildRecords,
  type GpData,
  type GpPlace,
  type GpDest,
} from './galepostImport.ts'

// 測試資料全是假的：假站名、假座標（台灣海峽中間的整數附近），不放任何真實站台。
const TYPES = [
  { id: 't1', label: '岸際雷達', report: '岸際雷達', terrain: 'flat', noReport: false },
  { id: 't2', label: '港區雷達站', report: '港區雷達站', terrain: 'flat', noReport: false },
  { id: 't3', label: '紅外線熱影像', report: '紅外線熱影像系統', terrain: 'flat', noReport: false },
  { id: 't4', label: '中繼站臺', report: '中繼站臺', terrain: 'hill', noReport: true },
  { id: 'x9', label: '指揮所', report: '指揮所', terrain: 'flat', noReport: true },
]
// 風哨完整備份裡真的會有憑證，站台也有備註：解析結果只能有名稱、類別、座標，其他一個字都不能帶出來
const SECRET = 'SECRET-cwa-授權碼-123'
const st = (name: string, type: string, lat: number | null, lng: number | null) => ({ id: name, name, type, status: 'on', at: 1, mt: 1, hum: null, note: SECRET, lat, lng, terrain: null, county: '' })
const STATIONS = [
  st('甲雷達', 't1', 24.1, 120.1),
  st('乙雷達', 't2', 24.2, 120.2),
  st('丙熱像', 't3', 24.3, 120.3),
  st('丁中繼', 't4', 24.4, 120.4),
  st('戊熱像', 't3', null, null),
  st('己所', 'x9', 24.5, 120.5),
]
const fullBackup = (over: Record<string, unknown> = {}) => ({
  galepost: 'full1',
  app: 'v1',
  at: '2026-01-01T00:00:00Z',
  scope: { kind: 'all' },
  db: { v: 2, stations: STATIONS, types: TYPES, cfg: { cwaKey: SECRET, pin: SECRET }, team: { key: SECRET } },
  ui: { 'x.ui': SECRET },
  ...over,
})
const NONE: Record<GpDest, GpPlace[]> = { radar: [], ir: [], radio: [], lookout: [] }

const okData = (text: string): GpData => {
  const r = parseGalepost(text)
  assert.equal(r.status, 'ok', r.status === 'error' ? r.message : r.status)
  return (r as { data: GpData }).data
}

test('完整備份：照類別分組、猜去處；授權碼、密碼、金鑰一個字都不帶出來', () => {
  const d = okData(JSON.stringify(fullBackup()))
  assert.equal(d.kind, 'backup')
  assert.equal(d.stations.length, 6)
  const g = Object.fromEntries(d.groups.map((x) => [x.label, x]))
  assert.equal(g['岸際雷達'].guess, 'radar')
  assert.equal(g['港區雷達站'].guess, 'radar')
  assert.equal(g['紅外線熱影像'].guess, 'ir')
  assert.equal(g['中繼站臺'].guess, 'radio')
  assert.equal(g['指揮所'].guess, 'skip')
  assert.deepEqual([g['紅外線熱影像'].total, g['紅外線熱影像'].withCoords], [2, 1])
  assert.equal(d.coordsStripped, false)
  assert.ok(!JSON.stringify(d).includes('SECRET'), '解析結果帶出了憑證')
})

test('規劃：重複的（同名且 100 公尺內）、沒座標、選了不匯入，分開記；同名但很遠照樣匯入', () => {
  const d = okData(JSON.stringify(fullBackup()))
  const mapping = Object.fromEntries(d.groups.map((x) => [x.label, x.guess]))
  const existing = { ...NONE, ir: [{ name: '丙熱像', lat: 24.3003, lng: 120.3 }], radar: [{ name: '甲雷達', lat: 24.15, lng: 120.1 }] }
  const p = planGalepost(d, mapping, existing)
  assert.deepEqual(p.add.radar.map((x) => x.name), ['甲雷達', '乙雷達'], '甲雷達同名但差 5 公里，不算重複')
  assert.deepEqual(p.add.ir, [])
  assert.deepEqual(p.add.radio.map((x) => x.name), ['丁中繼'])
  assert.deepEqual(p.dup, ['丙熱像'])
  assert.deepEqual(p.noCoord, ['戊熱像'])
  assert.deepEqual(p.skipped, ['己所'])
  // 使用者把「指揮所」改成瞭望哨
  const p2 = planGalepost(d, { ...mapping, 指揮所: 'lookout' }, NONE)
  assert.deepEqual(p2.add.lookout.map((x) => x.name), ['己所'])
  assert.deepEqual(p2.skipped, [])
  // 同一份檔案裡同名同位置出現兩次，只匯一次
  const twice = okData(JSON.stringify(fullBackup({ db: { stations: [st('甲雷達', 't1', 24.1, 120.1), st('甲雷達', 't1', 24.1, 120.1)], types: TYPES } })))
  const p3 = planGalepost(twice, { 岸際雷達: 'radar' }, NONE)
  assert.equal(p3.add.radar.length, 1)
  assert.deepEqual(p3.dup, ['甲雷達'])
})

test('產生 Argus 紀錄：名稱、座標照帶，規格用各功能的預設值，不帶 id', () => {
  const d = okData(JSON.stringify(fullBackup()))
  const p = planGalepost(d, { 岸際雷達: 'radar', 港區雷達站: 'radar', 紅外線熱影像: 'ir', 中繼站臺: 'radio', 指揮所: 'lookout' }, NONE)
  const r = buildRecords(p)
  assert.equal(r.radar.length, 2)
  assert.deepEqual([r.radar[0].name, r.radar[0].lat, r.radar[0].lng, r.radar[0].type], ['甲雷達', 24.1, 120.1, 'coast'])
  assert.ok(r.radar[0].antennaM > 0 && r.radar[0].maxRangeKm > 0)
  assert.deepEqual([r.ir[0].name, r.ir[0].lat, r.ir[0].mastM > 0], ['丙熱像', 24.3, true])
  assert.deepEqual([r.radio[0].name, r.radio[0].freqMHz > 0], ['丁中繼', true])
  assert.deepEqual([r.lookout[0].name, r.lookout[0].eyeM > 0], ['己所', true])
  for (const list of [r.radar, r.ir, r.radio, r.lookout]) for (const x of list) assert.ok(!('id' in x), '不該帶 id（由各功能自己配）')
})

test('單一類別的備份、舊版備份（DB 本身）都認得', () => {
  const one = okData(JSON.stringify(fullBackup({ scope: { kind: 'type', typeId: 't3', typeLabel: '紅外線熱影像', n: 1 }, db: { stations: [st('丙熱像', 't3', 24.3, 120.3)], types: [TYPES[2]] } })))
  assert.equal(one.kind, 'typeBackup')
  assert.deepEqual(one.groups.map((g) => [g.label, g.guess]), [['紅外線熱影像', 'ir']])
  const legacy = okData(JSON.stringify({ v: 2, stations: STATIONS, types: TYPES, cfg: { cwaKey: SECRET } }))
  assert.equal(legacy.kind, 'legacy')
  assert.equal(legacy.stations.length, 6)
  assert.ok(!JSON.stringify(legacy).includes('SECRET'))
})

test('同步包：類別直接是名稱，座標照帶', () => {
  const body = {
    team: 'T',
    from: { id: 'a', name: '某台' },
    types: [{ label: '岸際雷達' }, { label: '中繼站臺' }],
    stations: [
      { name: '甲雷達', type: '岸際雷達', lat: 24.1, lng: 120.1 },
      { name: '丁中繼', type: '中繼站臺', lat: 24.4, lng: 120.4 },
      { name: '無類別', type: '', lat: 24.6, lng: 120.6 },
    ],
  }
  const d = okData(JSON.stringify({ galepost: 'sync1', app: 'v1', sig: 'x', body }))
  assert.equal(d.kind, 'sync')
  assert.deepEqual(d.groups.map((g) => [g.label, g.guess]), [['岸際雷達', 'radar'], ['中繼站臺', 'radio'], ['未分類', 'skip']])
  assert.equal(d.stations[0].lat, 24.1)
})

test('沒有站台或沒有座標的檔案：講清楚是哪一種、該怎麼做', () => {
  const cfg = parseGalepost(JSON.stringify(fullBackup({ scope: { kind: 'cfg' }, db: { stations: [], types: TYPES } })))
  assert.equal(cfg.status, 'error')
  assert.match((cfg as { message: string }).message, /僅設定/)
  const invite = parseGalepost(JSON.stringify({ galepost: 'team1', team: { key: SECRET } }))
  assert.match((invite as { message: string }).message, /邀請檔/)
  assert.ok(!JSON.stringify(invite).includes('SECRET'))
  const empty = parseGalepost(JSON.stringify(fullBackup({ db: { stations: [], types: TYPES } })))
  assert.match((empty as { message: string }).message, /沒有站台/)
  // 風哨關了「備份含座標」：每站 lat/lng 都是 null
  const stripped = okData(JSON.stringify(fullBackup({ db: { stations: STATIONS.map((s) => ({ ...s, lat: null, lng: null })), types: TYPES } })))
  assert.equal(stripped.coordsStripped, true)
  const p = planGalepost(stripped, { 岸際雷達: 'radar', 港區雷達站: 'radar', 紅外線熱影像: 'ir', 中繼站臺: 'radio', 指揮所: 'skip' }, NONE)
  assert.equal(p.noCoord.length, 5)
})

test('不是風哨的檔案：Argus 自己的備份、亂碼、看不懂的新格式都講清楚', () => {
  const argusIr = JSON.stringify({ tag: 'argus-ir-stations', v: 1, stations: [{ name: 'a', lat: 24, lng: 120 }] })
  assert.equal(looksLikeGalepost(argusIr), false)
  assert.match((parseGalepost(argusIr) as { message: string }).message, /不是風哨/)
  assert.equal(looksLikeGalepost('{"tag":"argus-radio","repeaters":[]}'), false)
  assert.equal(looksLikeGalepost('不是 JSON'), false)
  assert.equal(looksLikeGalepost(''), false)
  assert.match((parseGalepost('不是 JSON') as { message: string }).message, /整段/)
  assert.match((parseGalepost('[1,2]') as { message: string }).message, /不是風哨/)
  const future = parseGalepost(JSON.stringify({ galepost: 'full9', db: {} }))
  assert.match((future as { message: string }).message, /full9/)
  for (const tag of ['full1', 'enc1', 'sync1', 'team1', 'full9']) assert.equal(looksLikeGalepost(JSON.stringify({ galepost: tag })), true, tag)
  assert.equal(looksLikeGalepost(JSON.stringify({ v: 2, stations: [], types: [] })), true)
})

test('類別名稱猜去處：猜不到就先不匯入', () => {
  const cases: [string, string][] = [
    ['岸際雷達', 'radar'], ['雷達哨', 'radar'], ['紅外線熱影像', 'ir'], ['熱像', 'ir'], ['光電', 'ir'],
    ['中繼站臺', 'radio'], ['無線電基地台', 'radio'], ['瞭望哨', 'lookout'], ['指揮所', 'skip'], ['', 'skip'],
  ]
  for (const [label, want] of cases) assert.equal(guessTarget(label), want, label)
})

test('座標：數字或數字字串；超出範圍、(0,0)、空白都當沒有', () => {
  assert.deepEqual(coordOf(24.1, 120.2), [24.1, 120.2])
  assert.deepEqual(coordOf('24.1', ' 120.2 '), [24.1, 120.2])
  assert.equal(coordOf(95, 120), null)
  assert.equal(coordOf(24, 190), null)
  assert.equal(coordOf(0, 0), null)
  assert.equal(coordOf('', ''), null)
  assert.equal(coordOf(null, null), null)
  assert.equal(coordOf(Number.NaN, 120), null)
})

// 跟風哨同一套加密（PBKDF2-SHA256 15 萬次 → AES-GCM 256），測試裡自己做一份假的加密備份
async function encryptLikeGalepost(obj: unknown, pw: string) {
  const subtle = globalThis.crypto.subtle
  const b64e = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf)))
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16))
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const km = await subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey'])
  const k = await subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(JSON.stringify(obj)))
  return { galepost: 'enc1', salt: b64e(salt), iv: b64e(iv), data: b64e(ct) }
}

test('加密備份：要密碼；對的密碼解得開、錯的講「密碼不對」', async () => {
  const enc = await encryptLikeGalepost(fullBackup(), '正確密碼Ab1')
  const r = parseGalepost(JSON.stringify(enc))
  assert.equal(r.status, 'encrypted')
  if (r.status !== 'encrypted') return
  const obj = await decryptGalepost(r.pack, '正確密碼Ab1')
  const d = parseGalepostObject(obj)
  assert.equal(d.status, 'ok')
  if (d.status === 'ok') assert.equal(d.data.stations.length, 6)
  await assert.rejects(decryptGalepost(r.pack, '錯的'), /密碼不對/)
  await assert.rejects(decryptGalepost({ ...r.pack, data: '!!!不是base64' }, '正確密碼Ab1'), /壞了|截斷/)
  const cut = parseGalepost(JSON.stringify({ galepost: 'enc1', salt: enc.salt }))
  assert.match((cut as { message: string }).message, /不完整/)
})
