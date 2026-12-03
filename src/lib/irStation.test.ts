import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  geometricDri,
  stationIfovRad,
  extinctionPerKm,
  stationDri,
  absHumidity,
  inSector,
  nearBlindRadiusM,
  waveMaskStartM,
  horizonM,
  crossoverWindows,
  sunGlare,
  normalizeIrStation,
  normalizeIrSettings,
  exportIrJson,
  parseIrJson,
  irTarget,
  irContrast,
  manualDri,
  stationRanges,
  inBlindSector,
  overRangeLenses,
  withRangeAll,
  IR_MAX_RANGE_M,
  IR_WEATHER,
  IR_DEFAULT_SETTINGS,
  type IrStation,
} from './irStation.ts'
import { sunAzimuthDeg } from './astro.ts'

const near = (a: number, b: number, tol: number, msg?: string) =>
  assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} 實得 ${a}，應約 ${b}（±${tol}）`)

const station = (over: Partial<IrStation> = {}): IrStation =>
  normalizeIrStation({ id: 't', name: '測試', lat: 24.2, lng: 120.45, mastM: 20, lensId: 'f100', ...over })

const w = (id: string) => IR_WEATHER.find((x) => x.id === id)!

test('DRI 幾何：100mm／12µm 看人員（0.75 m）偵測約 4.2 公里、辨認 1.04、識別 0.52', () => {
  const ifov = stationIfovRad({ lensId: 'f100', focalMm: 100, pitchUm: 12 })
  near(ifov, 1.2e-4, 1e-9)
  const g = geometricDri(ifov, 0.75)
  near(g.d, 4166.7, 0.5)
  near(g.r, 1041.7, 0.5)
  near(g.i, 520.8, 0.5)
})

test('照型錄填人員偵測距離：反推回去要一樣', () => {
  const ifov = stationIfovRad({ lensId: 'sheet', focalMm: 1, pitchUm: 1, sheetHumanDetectM: 3000 })
  near(geometricDri(ifov, 0.75).d, 3000, 1e-6)
})

test('絕對濕度：27°C、80% 約 20.6 g/m³（Magnus 公式）', () => {
  near(absHumidity(27, 80), 20.5, 0.3)
})

test('大氣衰減：長波怕濕、中波怕霾；濃霧兩者都完蛋', () => {
  const humid = extinctionPerKm(w('humid'), 'lwir')
  near(humid.h2o, 0.358, 0.03, '潮濕水氣吸收')
  assert.ok(extinctionPerKm(w('dry'), 'lwir').h2o < humid.h2o / 3, '冬天乾冷水氣吸收要小很多')
  assert.ok(extinctionPerKm(w('muggy'), 'lwir').h2o > humid.h2o, '悶熱比潮濕更糟')
  const hazeL = extinctionPerKm(w('haze'), 'lwir')
  const hazeM = extinctionPerKm(w('haze'), 'mwir')
  assert.ok(hazeM.aerosol > hazeL.aerosol * 2, '霾：中波散射比長波大（模型約 2.5 倍）')
  assert.ok(hazeM.h2o < hazeL.h2o, '水氣：中波吸收比長波小')
  near(extinctionPerKm(w('densefog'), 'lwir').aerosol, 3.912 / 0.3, 0.01, '濃霧 q=0 不分波長')
  assert.ok(extinctionPerKm(w('heavyrain'), 'lwir').rain > 1, '大雨每公里衰減超過 1')
})

test('天候折減：越糟越短、近距離（識別）影響比遠距離（偵測）小', () => {
  const s = station()
  const person = irTarget('person')
  const c = irContrast('normal')
  const order = ['dry', 'humid', 'fog', 'densefog'].map((id) => stationDri(s, person, w(id), c).eff.d)
  for (let i = 1; i < order.length; i++) assert.ok(order[i] < order[i - 1], `天氣順序 ${order}`)
  const dry = stationDri(s, person, w('dry'), c)
  assert.ok(dry.eff.d > dry.geom.d * 0.8, '乾冷時偵測距離剩八成以上')
  const humid = stationDri(s, person, w('humid'), c)
  assert.ok(humid.eff.i / humid.geom.i > humid.eff.d / humid.geom.d, '識別（近）打的折比偵測（遠）少')
  assert.ok(stationDri(s, person, w('densefog'), c).eff.d < 300, '濃霧剩不到 300 公尺')
  assert.equal(humid.mainLoss, '水氣')
  assert.equal(stationDri(s, person, w('fog'), c).mainLoss, '霧霾')
  assert.equal(stationDri(s, person, w('heavyrain'), c).mainLoss, '雨')
  assert.ok(stationDri(s, person, w('humid'), irContrast('weak')).eff.d < humid.eff.d, '溫差小（熱交越）更短')
})

test('扇區：跨過正北也算得對；全周什麼都在', () => {
  assert.ok(inSector(10, 350, 40))
  assert.ok(inSector(330, 350, 40))
  assert.ok(!inSector(329, 350, 40))
  assert.ok(!inSector(20, 350, 40))
  assert.ok(inSector(123, 0, 360))
})

test('近處盲區：30 m 高、最多俯 15°、看人員 → 約 105 公尺；雲台可朝正下 → 0', () => {
  near(nearBlindRadiusM(30, 1.8, 15), 105.2, 0.5)
  assert.equal(nearBlindRadiusM(30, 1.8, 90), 0)
})

test('浪遮：目標比「一般的浪」（平均浪高≈0.63×示性波高）矮才算；鏡頭越高開始得越遠', () => {
  // 浪 2 m → 一般的浪約 1.25 m，比 1 m 的小艇高
  near(waveMaskStartM(30, 1, 2, 6), (30 * 1.56 * 36) / (2 * 2 * 0.627), 0.01)
  // 浪 1.3 m → 一般的浪約 0.8 m，沒有比 1 m 的小艇高：不算（只是偶爾被大浪蓋過）
  assert.equal(waveMaskStartM(30, 1, 1.3, 6), Infinity)
  assert.equal(waveMaskStartM(30, 2, 1.5, 6), Infinity)
  assert.equal(waveMaskStartM(30, 1, 0, 6), Infinity)
  assert.ok(waveMaskStartM(60, 1, 2, 6) > waveMaskStartM(30, 1, 2, 6))
})

test('地平線：跟 4.12×(√H＋√h) 公里的經驗式一致', () => {
  near(horizonM(30, 1.8, 4 / 3) / 1000, 4.12 * (Math.sqrt(30) + Math.sqrt(1.8)), 0.15)
})

test('太陽方位：冬至中午在正南；夏至台灣日出偏東北、日落偏西北', () => {
  // 2026-12-21 台灣中午（UTC 04:00 左右，120.45E 的當地正午約 12:00）
  const az = sunAzimuthDeg(new Date('2026-12-21T04:00:00Z'), 24.2, 120.45)
  near(az, 180, 6, '冬至正午')
  const g = sunGlare(new Date('2026-06-21T04:00:00Z'), 24.2, 120.45, 0, 360)
  const rise = g.find((x) => x.when === '日出')!
  const set = g.find((x) => x.when === '日落')!
  near(rise.fromAz, 64, 3, '夏至日出方位')
  near(set.toAz, 296, 3, '夏至日落方位')
})

test('日照眩光：鏡頭朝西，夏至傍晚打到；鏡頭朝東，清晨打到', () => {
  const day = new Date('2026-06-21T04:00:00Z')
  const west = sunGlare(day, 24.2, 120.45, 270, 90)
  assert.equal(west.find((x) => x.when === '日落')!.hitsSector, true)
  assert.equal(west.find((x) => x.when === '日出')!.hitsSector, false)
  const east = sunGlare(day, 24.2, 120.45, 90, 60)
  assert.equal(east.find((x) => x.when === '日出')!.hitsSector, true)
  // 窄扇區（固定鏡頭 20°）夾在太陽掃過的方位中間，頭尾都不在扇區內也要抓到
  const rise = east.find((x) => x.when === '日出')!
  const midAz = (rise.fromAz + rise.toAz) / 2
  assert.equal(sunGlare(day, 24.2, 120.45, midAz, 4).find((x) => x.when === '日出')!.hitsSector, true)
})

test('熱交越時段：清晨、傍晚各一段，清晨在前', () => {
  const ws = crossoverWindows(new Date('2026-06-21T04:00:00Z'), 24.2, 120.45)
  assert.equal(ws.length, 2)
  near((ws[0].end.getTime() - ws[0].start.getTime()) / 3600_000, 2.5, 1e-6)
  near((ws[1].end.getTime() - ws[1].start.getTime()) / 3600_000, 2.5, 1e-6)
  assert.ok(ws[0].start < ws[1].start)
})

test('站台資料補預設：亂填、缺欄位不能變 NaN', () => {
  const s = normalizeIrStation({ lat: 24, lng: 120, mastM: Number.NaN, panCenterDeg: -10, panWidthDeg: 999, lensId: '亂填', maxDepressionDeg: 0 })
  assert.equal(s.mastM, 20)
  assert.equal(s.lensId, 'f100')
  assert.equal(s.focalMm, 100)
  assert.equal(s.band, 'lwir')
  assert.equal(s.panCenterDeg, 350)
  assert.equal(s.panWidthDeg, 360)
  assert.equal(s.maxDepressionDeg, 1)
  assert.equal(normalizeIrStation({ lat: 24, lng: 120, lensId: 'mw300' }).band, 'mwir')
})

test('計算條件補預設：沒抓過目前天氣卻選「目前天氣」→ 退回預設', () => {
  const s = normalizeIrSettings({ weatherId: 'live', targetId: '亂填', waveM: -3, obstacleKm: 99 })
  assert.equal(s.weatherId, IR_DEFAULT_SETTINGS.weatherId)
  assert.equal(s.targetId, 'person')
  assert.equal(s.waveM, 0)
  assert.equal(s.obstacleKm, 5)
  const live = normalizeIrSettings({ weatherId: 'live', live: { id: 'live', label: '目前', visKm: 7, rh: 90, tempC: 26, rainMmH: 0, at: 1 } })
  assert.equal(live.weatherId, 'live')
})

test('備份：匯出再匯入一樣；格式不對回 null；沒座標的丟掉', () => {
  const list = [station({ name: 'A' }), station({ name: 'B', lensId: 'sheet', sheetHumanDetectM: 2500 })]
  const back = parseIrJson(exportIrJson(list))!
  assert.equal(back.length, 2)
  assert.equal(back[1].sheetHumanDetectM, 2500)
  assert.ok(!('id' in back[0]))
  assert.equal(parseIrJson('不是 JSON'), null)
  assert.equal(parseIrJson(JSON.stringify({ stations: [{ name: '沒座標' }] }))!.length, 0)
})

test('自己填距離：只填偵測時照 1/4、1/8 推；填的辨認、識別不會超過偵測', () => {
  assert.deepEqual(manualDri({ d: 2000 }), { d: 2000, r: 500, i: 250 })
  assert.deepEqual(manualDri({ d: 2000, r: 900, i: 300 }), { d: 2000, r: 900, i: 300 })
  assert.deepEqual(manualDri({ d: 1000, r: 5000, i: 9000 }), { d: 1000, r: 1000, i: 1000 })
})

test('兩個鏡頭的距離：熱像自己填的不再依天氣打折；沒有可見光回 null', () => {
  const person = irTarget('person')
  const c = irContrast('normal')
  const spec = stationRanges(station(), person, w('fog'), c)
  assert.ok(spec.thermal.d < spec.spec!.geom.d, '照規格算的會依天氣折減')
  assert.equal(spec.visible, null)
  const man = stationRanges(station({ thermalMode: 'manual', thermalManual: { d: 3000 }, visibleManual: { d: 5000, r: 2000 } }), person, w('densefog'), c)
  assert.deepEqual(man.thermal, { d: 3000, r: 750, i: 375 }, '濃霧也照填的用')
  assert.deepEqual(man.visible, { d: 5000, r: 2000, i: 625 })
  assert.equal(man.spec, null)
  const noFill = stationRanges(station({ thermalMode: 'manual' }), person, w('dry'), c)
  assert.ok(noFill.spec, '選了自己填卻沒填 → 退回照規格算')
})

test('遮蔽方位：可以跨過正北；起訖一樣當沒設', () => {
  assert.ok(inBlindSector(355, { fromDeg: 350, toDeg: 10, fromM: 0 }))
  assert.ok(inBlindSector(5, { fromDeg: 350, toDeg: 10, fromM: 0 }))
  assert.ok(!inBlindSector(20, { fromDeg: 350, toDeg: 10, fromM: 0 }))
  assert.ok(inBlindSector(90, { fromDeg: 80, toDeg: 100, fromM: 0 }))
  assert.ok(!inBlindSector(90, { fromDeg: 90, toDeg: 90, fromM: 0 }))
})

test('站台的新欄位補預設：亂填的距離、方位丟掉', () => {
  const s = normalizeIrStation({
    lat: 24,
    lng: 120,
    thermalMode: 'manual',
    thermalManual: { d: -5 },
    visibleManual: { d: 4000, r: Number.NaN },
    blindSectors: [{ fromDeg: 370, toDeg: -10, fromM: -3 }, { fromDeg: 'x' } as never],
  })
  assert.equal(s.thermalMode, 'manual')
  assert.equal(s.thermalManual, undefined)
  assert.deepEqual(s.visibleManual, { d: 4000, r: undefined, i: undefined })
  assert.deepEqual(s.blindSectors, [{ fromDeg: 10, toDeg: 350, fromM: 0 }])
  assert.equal(normalizeIrStation({ lat: 24, lng: 120 }).thermalMode, 'spec')
})

test('顯示設定（鏡頭、畫法）補預設', () => {
  const s = normalizeIrSettings({ sensor: '亂填' as never, drawMode: 'x' as never })
  assert.equal(s.sensor, 'thermal')
  assert.equal(s.drawMode, 'notch')
  assert.equal(normalizeIrSettings({ sensor: 'both', drawMode: 'cause' }).sensor, 'both')
})

test('距離超過地圖上限要點名是哪個鏡頭；剛好等於上限不算', () => {
  const R = (d: number) => ({ d, r: d / 4, i: d / 8 })
  assert.deepEqual(overRangeLenses({ thermal: R(10_000), visible: null }), [])
  assert.deepEqual(overRangeLenses({ thermal: R(IR_MAX_RANGE_M), visible: R(IR_MAX_RANGE_M) }), [])
  assert.deepEqual(overRangeLenses({ thermal: R(50_000), visible: null }), ['thermal'])
  assert.deepEqual(overRangeLenses({ thermal: R(10_000), visible: R(45_000) }), ['visible'])
  assert.deepEqual(overRangeLenses({ thermal: R(41_000), visible: R(60_000) }), ['thermal', 'visible'])
  // 自己填 60 公里的可見光：照填的用，不在這裡先截掉（截掉就沒辦法提醒了）
  const st = normalizeIrStation({ name: 'x', lat: 23, lng: 120, visibleManual: { d: 60_000 } })
  const rg = stationRanges(st, irTarget('person'), IR_WEATHER[0], irContrast('normal'))
  assert.equal(rg.visible?.d, 60_000)
  assert.deepEqual(overRangeLenses(rg), ['visible'])
})

test('一次套用全部站台的距離：填了的鏡頭改成自己填、沒填的不動', () => {
  const a = normalizeIrStation({ name: 'A', lat: 24, lng: 120, thermalMode: 'manual', thermalManual: { d: 1000, r: 900 } })
  const b = normalizeIrStation({ name: 'B', lat: 24.1, lng: 120.1, visibleManual: { d: 2000 } })
  const both = withRangeAll([a, b], { thermalM: 5000, visibleM: 8000 })
  assert.deepEqual(both.map((s) => [s.thermalMode, s.thermalManual?.d, s.visibleManual?.d]), [['manual', 5000, 8000], ['manual', 5000, 8000]])
  assert.equal(both[0].thermalManual?.r, undefined, '各站原本的辨認距離被蓋掉，交給 1/4 推')
  assert.equal(both[0].id, a.id, 'id 不能變（不然變成新站）')
  const onlyThermal = withRangeAll([a, b], { thermalM: 3000 })
  assert.equal(onlyThermal[1].visibleManual?.d, 2000, '可見光沒填就不動')
  assert.equal(onlyThermal[0].visibleManual, undefined)
  const none = withRangeAll([a, b], { thermalM: 0, visibleM: Number.NaN })
  assert.deepEqual(none.map((s) => [s.thermalManual?.d, s.visibleManual?.d]), [[1000, undefined], [undefined, 2000]])
})

test('只畫海上：預設開；舊設定沒有這個欄位也算開；只有明確關掉才海陸都畫', () => {
  assert.equal(IR_DEFAULT_SETTINGS.seaOnly, true)
  assert.equal(normalizeIrSettings({}).seaOnly, true)
  assert.equal(normalizeIrSettings({ seaOnly: 'x' as never }).seaOnly, true)
  assert.equal(normalizeIrSettings({ seaOnly: false }).seaOnly, false)
})
