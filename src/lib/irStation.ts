// ── 紅外線（熱像）站台：偵測／辨認／識別距離、天候折減、站台資料（私密，只存本機）──────
//
// 熱像儀型錄上的 DRI 距離是用「幾何」算的（Johnson 準則）：目標的關鍵尺寸在畫面上要佔幾個像素。
//   距離 ＝ 關鍵尺寸 ÷（需要的像素數 × 每個像素的張角 IFOV）
//   IFOV（弧度）＝ 像元大小(µm) ÷ 焦距(mm) × 10⁻³
// 熱像慣用：偵測 1.5、辨認 6、識別 12 個像素，也就是 Johnson 準則熱像版 0.75／3／6 個週期、每週期 2 像素
// （Leonardo DRS「The Truth about Range Data」有列）。關鍵尺寸：人員取寬 0.75 m、車輛取高 2.3 m 是業界慣例；
// 船取「露出水面的高度」（最小尺寸，最保守）。三個等級在畫面上都是同一個空間頻率（偵測器的 Nyquist），
// 所以大氣折減對三者用同一個對比門檻。
//
// 型錄距離假設空氣很乾淨。海邊又濕又熱，長波紅外線（8–12 µm）會被水氣吸掉一大截；
// 霧霾、雨也會。這裡用簡化的大氣衰減模型「粗估」（不是廠商實測）：
//   消光係數 σ（每公里）＝ 水氣連續吸收 ＋ 霧霾散射 ＋ 雨 ＋ 乾空氣底數
//   水氣：Roberts, Selby & Biberman 1976（DTIC ADA025377）8–12 µm 連續吸收，取 10 µm：
//         k(ν)＝4.18＋5578·exp(−7.87×10⁻³·ν)［cm²·g⁻¹·atm⁻¹，296 K］，ν＝1000 cm⁻¹
//         σ＝k · 水氣密度(g/cm³) ·（水氣分壓＋0.002×氣壓）(atm) · exp(1800·(1/T−1/296))
//         濕度 80%、27°C 時約每公里 0.36（走 1 公里剩 70%）；冬天乾冷約 0.09。
//   霧霾：Kim 2001 的能見度模型 σ＝(3.912/能見度km)·(λ/0.55µm)^(−q)，q 依能見度分段。
//         原本是給近紅外光通訊的，外推到熱像只是量級估計；濃霧（q=0）時波長沒差，跟實際經驗相符。
//   雨　：Carbonneau 的 1.076·R^0.67 dB/km（R 毫米／小時），換成每公里。
// 對比餘裕 L＝ln(目標溫差 ÷ 最小可辨溫差)：一般取 3（溫差約是門檻的 20 倍），大氣極限 R大氣＝L÷σ。
// 實際距離用調和合成 1/R＝1/R幾何＋1/R大氣：近距離幾乎不受影響、越遠衰減越多，不會出現斷崖。
//
// 中波（3–5 µm，冷卻型長程機常用）怕霧霾、不太怕濕；長波（8–12 µm，非冷卻型）怕濕、比較不怕霾。
// （IDA 的比較報告也是這個結論）模型照波段分開算。

import { RADAR_PROP_MODES } from './radar.ts'
import { getSunTimes, sunAltitudeDeg, sunAzimuthDeg } from './astro.ts'

export type IrBand = 'lwir' | 'mwir'

export interface IrStation {
  id: string
  name: string
  lat: number
  lng: number
  /** 鏡頭離地高（m）：含所在建物、鐵塔。地面海拔由地形自動補，不要重複填。 */
  mastM: number
  /** 鏡頭：IR_LENSES 的 id，或 'custom'（自填焦距、像元）、'sheet'（照型錄填人員偵測距離）。 */
  lensId: string
  focalMm: number
  pitchUm: number
  band: IrBand
  /** lensId='sheet' 時：型錄上「人員偵測距離」（公尺）。 */
  sheetHumanDetectM?: number
  /** 轉動範圍中心方位（度，0＝北）。 */
  panCenterDeg: number
  /** 轉動範圍寬度（度）；360＝全周。 */
  panWidthDeg: number
  /** 最多能往下看幾度：雲台可朝正下＝90；固定鏡頭約是垂直視角的一半加上俯仰角。 */
  maxDepressionDeg: number
  /** 熱像距離怎麼來：spec＝照鏡頭規格算（再依天氣折減）；manual＝自己填（填多少用多少）。 */
  thermalMode?: 'spec' | 'manual'
  /** 自己填的熱像距離（公尺）。 */
  thermalManual?: ManualDri
  /** 可見光鏡頭自己填的距離（公尺）；沒有＝這站沒有可見光鏡頭。 */
  visibleManual?: ManualDri
  /** 手動遮蔽方位：鐵塔、自己的建物、旁邊的樹擋住某些方位時用。 */
  blindSectors?: BlindSector[]
  /** 暫時關閉（不算、不畫，設定留著）。 */
  off?: boolean
}

/** 自己填的偵測／辨認／識別距離（公尺）。只填偵測時，辨認、識別照 Johnson 比例（1/4、1/8）推。 */
export interface ManualDri {
  d: number
  r?: number
  i?: number
}

/** 手動遮蔽方位：從 fromDeg 順時針到 toDeg，距站台 fromM 公尺以外都算看不到（0＝整個方位）。 */
export interface BlindSector {
  fromDeg: number
  toDeg: number
  fromM: number
}

export const MAX_BLIND_SECTORS = 12

export interface IrLens {
  id: string
  label: string
  focalMm: number
  pitchUm: number
  band: IrBand
}

/** 常見熱像鏡頭（非冷卻型 640×512、12 µm 為主流；冷卻型中波以 15 µm 計）。 */
export const IR_LENSES: IrLens[] = [
  { id: 'f19', label: '近距 19mm（非冷卻、12µm）', focalMm: 19, pitchUm: 12, band: 'lwir' },
  { id: 'f35', label: '中距 35mm（非冷卻、12µm）', focalMm: 35, pitchUm: 12, band: 'lwir' },
  { id: 'f75', label: '遠距 75mm（非冷卻、12µm）', focalMm: 75, pitchUm: 12, band: 'lwir' },
  { id: 'f100', label: '長程 100mm（非冷卻、12µm）', focalMm: 100, pitchUm: 12, band: 'lwir' },
  { id: 'mw300', label: '冷卻中波 300mm（15µm）', focalMm: 300, pitchUm: 15, band: 'mwir' },
]

export interface IrTarget {
  id: string
  label: string
  /** 關鍵尺寸（m）：Johnson 準則量的那一邊。 */
  critM: number
  /** 目標頂端離地／離海面高（m）：算視線用。 */
  heightM: number
}

export const IR_TARGETS: IrTarget[] = [
  { id: 'person', label: '人員（站立）', critM: 0.75, heightM: 1.8 },
  { id: 'swimmer', label: '泳渡者（只露頭）', critM: 0.25, heightM: 0.3 },
  { id: 'dinghy', label: '橡皮艇／小艇', critM: 1, heightM: 1 },
  { id: 'sampan', label: '舢舨／快艇', critM: 1.8, heightM: 2 },
  { id: 'vehicle', label: '車輛', critM: 2.3, heightM: 1.6 },
  { id: 'fishing', label: '漁船', critM: 4, heightM: 6 },
]

/** Johnson 準則（熱像）：偵測／辨認／識別需要的像素數。 */
export const DRI_PIXELS = { d: 1.5, r: 6, i: 12 } as const

export interface IrWeather {
  id: string
  label: string
  /** 能見度（km）。 */
  visKm: number
  /** 相對濕度（%）。 */
  rh: number
  tempC: number
  /** 雨量（mm/h）。 */
  rainMmH: number
}

export const IR_WEATHER: IrWeather[] = [
  { id: 'dry', label: '晴朗乾燥（冬季）', visKm: 20, rh: 60, tempC: 18, rainMmH: 0 },
  { id: 'humid', label: '海邊潮濕（最常見）', visKm: 15, rh: 80, tempC: 27, rainMmH: 0 },
  { id: 'muggy', label: '夏季悶熱', visKm: 10, rh: 85, tempC: 31, rainMmH: 0 },
  { id: 'haze', label: '霾／薄霧', visKm: 4, rh: 85, tempC: 25, rainMmH: 0 },
  { id: 'fog', label: '霧（能見度約 1 公里）', visKm: 1, rh: 98, tempC: 22, rainMmH: 0 },
  { id: 'densefog', label: '濃霧（能見度約 300 公尺）', visKm: 0.3, rh: 100, tempC: 20, rainMmH: 0 },
  { id: 'lightrain', label: '小雨', visKm: 8, rh: 95, tempC: 24, rainMmH: 2 },
  { id: 'heavyrain', label: '大雨', visKm: 3, rh: 100, tempC: 24, rainMmH: 15 },
]

export interface IrContrast {
  id: string
  label: string
  /** 對比餘裕 L＝ln(溫差 ÷ 最小可辨溫差)。 */
  margin: number
}

export const IR_CONTRAST: IrContrast[] = [
  { id: 'strong', label: '溫差明顯（夜間的人、發動中的引擎）', margin: 3.5 },
  { id: 'normal', label: '一般', margin: 3 },
  { id: 'weak', label: '溫差小（白天曬熱的背景、熱交越時段）', margin: 1.5 },
]

export interface IrSettings {
  targetId: string
  /** IR_WEATHER 的 id，或 'live'（用抓到的目前天氣）。 */
  weatherId: string
  live?: IrWeather & { at: number }
  contrastId: string
  /** RADAR_PROP_MODES 的 id（大氣折射）。 */
  propId: string
  /** 示性波高（m）：0＝不算浪遮。 */
  waveM: number
  wavePeriodS: number
  /** 建物、樹林、堤防查多遠（km）。 */
  obstacleKm: number
  useBuildings: boolean
  useTrees: boolean
  useWalls: boolean
  /** OSM 沒標高度也沒標樓層的建物當作幾公尺。 */
  buildingDefaultM: number
  /** OSM 沒標高度的樹林當作幾公尺（海岸木麻黃防風林約 10–15 m）。 */
  treeDefaultM: number
  /** 涵蓋圖的濃淡（0–1）：只影響顯示，不用重算。 */
  overlayOpacity: number
  /** 看哪個鏡頭：熱像、可見光、兩個合併（每個等級取看得遠的）。只影響顯示。 */
  sensor: 'thermal' | 'visible' | 'both'
  /** 畫法：notch＝缺角（只畫看得到的，盲區、轉不到的方位留空）；cause＝看不到的也照原因上色。只影響顯示。 */
  drawMode: 'notch' | 'cause'
  /** 只畫海上（預設）：陸地上的部分不畫，看外海用。只影響顯示。 */
  seaOnly: boolean
}

export const IR_DEFAULT_SETTINGS: IrSettings = {
  targetId: 'person',
  weatherId: 'humid',
  contrastId: 'normal',
  propId: 'day',
  waveM: 0,
  wavePeriodS: 6,
  obstacleKm: 3,
  useBuildings: true,
  useTrees: true,
  useWalls: true,
  buildingDefaultM: 9,
  treeDefaultM: 12,
  overlayOpacity: 0.7,
  sensor: 'thermal',
  drawMode: 'notch',
  seaOnly: true,
}

export const IR_OPACITY = [
  { v: 0.45, label: '淡（看得到底圖）' },
  { v: 0.7, label: '中' },
  { v: 1, label: '濃' },
]

export const IR_OBSTACLE_KM = [1, 2, 3, 5] as const

export function irTarget(id: string): IrTarget {
  return IR_TARGETS.find((t) => t.id === id) ?? IR_TARGETS[0]
}
export function irContrast(id: string): IrContrast {
  return IR_CONTRAST.find((c) => c.id === id) ?? IR_CONTRAST[1]
}
export function irWeather(s: Pick<IrSettings, 'weatherId' | 'live'>): IrWeather {
  if (s.weatherId === 'live' && s.live) return s.live
  return IR_WEATHER.find((w) => w.id === s.weatherId) ?? IR_WEATHER[1]
}
export function irKFactor(propId: string): number {
  return RADAR_PROP_MODES.find((m) => m.id === propId)?.k ?? 4 / 3
}

// ── 幾何：IFOV 與 DRI ─────────────────────────────────────────

/** 每個像素的張角（弧度）。照型錄填人員偵測距離時反推。 */
export function stationIfovRad(s: Pick<IrStation, 'lensId' | 'focalMm' | 'pitchUm' | 'sheetHumanDetectM'>): number {
  if (s.lensId === 'sheet' && Number.isFinite(s.sheetHumanDetectM) && (s.sheetHumanDetectM as number) > 0) {
    return IR_TARGETS[0].critM / (DRI_PIXELS.d * (s.sheetHumanDetectM as number))
  }
  const f = Math.max(1, s.focalMm)
  const p = Math.max(1, s.pitchUm)
  return (p / f) * 1e-3
}

export interface Dri {
  d: number
  r: number
  i: number
}

/** 自己填的距離 → 三個等級（缺的照比例推；保證 識別 ≤ 辨認 ≤ 偵測）。 */
export function manualDri(m: ManualDri): Dri {
  const d = Math.max(1, m.d)
  const r = Math.min(d, m.r && m.r > 0 ? m.r : d / 4)
  const i = Math.min(r, m.i && m.i > 0 ? m.i : d / 8)
  return { d, r, i }
}

/** 兩個鏡頭在這個條件下實際的距離（公尺）。熱像照規格算的會依天氣折減；自己填的照填的用。 */
export function stationRanges(
  s: IrStation,
  target: IrTarget,
  w: IrWeather,
  contrast: IrContrast,
): { thermal: Dri; visible: Dri | null; spec: DriResult | null } {
  const manual = s.thermalMode === 'manual' && s.thermalManual && s.thermalManual.d > 0
  const spec = manual ? null : stationDri(s, target, w, contrast)
  return {
    thermal: manual ? manualDri(s.thermalManual!) : spec!.eff,
    visible: s.visibleManual && s.visibleManual.d > 0 ? manualDri(s.visibleManual) : null,
    spec,
  }
}

/**
 * 地圖最遠只算到這裡（m）。距離拉長，地形圖磚與視線取樣都跟著平方成長，手機算不動。
 * 山頂站理論上看得比這遠，所以填超過時畫面要講「只畫到這裡」，不默默截掉：
 * 填 60 公里卻只看到 40 公里的圈，使用者會以為算錯。
 */
export const IR_MAX_RANGE_M = 40_000

/** 偵測距離超過地圖上限的鏡頭（給畫面提醒用）；剛好等於上限不算超過。 */
export function overRangeLenses(
  r: { thermal: { d: number }; visible: { d: number } | null },
  cap: number = IR_MAX_RANGE_M,
): ('thermal' | 'visible')[] {
  const out: ('thermal' | 'visible')[] = []
  if (r.thermal.d > cap) out.push('thermal')
  if (r.visible && r.visible.d > cap) out.push('visible')
  return out
}

/**
 * 一次把全部站台的偵測距離改成同一個值（公尺）；沒填的鏡頭不動。
 * 辨認、識別交給 manualDri 照比例推（各站自己填過的辨認、識別會被蓋掉，這就是「全部套用」）。
 */
export function withRangeAll(list: IrStation[], r: { thermalM?: number; visibleM?: number }): IrStation[] {
  const ok = (v?: number) => typeof v === 'number' && Number.isFinite(v) && v > 0
  return list.map((s) =>
    normalizeIrStation({
      ...s,
      ...(ok(r.thermalM) ? { thermalMode: 'manual' as const, thermalManual: { d: r.thermalM! } } : {}),
      ...(ok(r.visibleM) ? { visibleManual: { d: r.visibleM! } } : {}),
    }),
  )
}

/** 方位在不在一組遮蔽方位裡（從 from 順時針到 to，可跨過正北）。 */
export function inBlindSector(bearingDeg: number, b: BlindSector): boolean {
  const span = (((b.toDeg - b.fromDeg) % 360) + 360) % 360
  const off = (((bearingDeg - b.fromDeg) % 360) + 360) % 360
  return span === 0 ? false : off <= span
}

/** 幾何 DRI 距離（公尺）。 */
export function geometricDri(ifovRad: number, critM: number): Dri {
  const k = critM / Math.max(1e-9, ifovRad)
  return { d: k / DRI_PIXELS.d, r: k / DRI_PIXELS.r, i: k / DRI_PIXELS.i }
}

// ── 大氣 ──────────────────────────────────────────────────────

/** 飽和水氣壓（hPa），Magnus 公式（WMO 建議係數）。 */
export function satVaporHpa(tempC: number): number {
  return 6.112 * Math.exp((17.62 * tempC) / (243.12 + tempC))
}

/** 絕對濕度（g/m³）。 */
export function absHumidity(tempC: number, rh: number): number {
  const e = (Math.max(0, Math.min(100, rh)) / 100) * satVaporHpa(tempC)
  return (216.7 * e) / (tempC + 273.15)
}

export interface Extinction {
  /** 水氣吸收（每公里）。 */
  h2o: number
  /** 霧霾散射。 */
  aerosol: number
  rain: number
  /** 乾空氣底數（CO₂、吸收線）。 */
  base: number
  total: number
}

/** Kim 2001 的 q（能見度 km）。 */
function kimQ(v: number): number {
  if (v > 50) return 1.6
  if (v > 6) return 1.3
  if (v > 1) return 0.16 * v + 0.34
  if (v > 0.5) return v - 0.5
  return 0
}

/** 消光係數（每公里），分項列出（面板要講「主要是被什麼吃掉」）。 */
export function extinctionPerKm(w: IrWeather, band: IrBand): Extinction {
  const T = w.tempC + 273.15
  const eHpa = (Math.max(0, Math.min(100, w.rh)) / 100) * satVaporHpa(w.tempC)
  const eAtm = eHpa / 1013.25
  const rhoGcm3 = absHumidity(w.tempC, w.rh) * 1e-6
  const nu = 1000 // 10 µm
  const k = 4.18 + 5578 * Math.exp(-7.87e-3 * nu)
  const lw = k * rhoGcm3 * (eAtm + 0.002) * Math.exp(1800 * (1 / T - 1 / 296)) * 1e5 // 每 cm → 每 km
  // 中波窗口（3.4–4.1 µm）的水氣連續吸收小得多，乾空氣（N₂ 連續吸收、CO₂ 邊帶）反而大一點
  const h2o = band === 'lwir' ? lw : 0.1 * lw
  const base = band === 'lwir' ? 0.02 : 0.05
  const v = Math.max(0.05, w.visKm)
  const lambdaUm = band === 'lwir' ? 10 : 4
  const aerosol = (3.912 / v) * Math.pow(lambdaUm / 0.55, -kimQ(v))
  const rain = w.rainMmH > 0 ? (1.076 * Math.pow(w.rainMmH, 0.67)) / 4.343 : 0
  return { h2o, aerosol, rain, base, total: h2o + aerosol + rain + base }
}

export interface DriResult {
  geom: Dri
  eff: Dri
  ext: Extinction
  /** 大氣極限（m）。 */
  atmM: number
  /** 主要衰減原因（給人看）。 */
  mainLoss: '水氣' | '霧霾' | '雨' | '—'
}

/** 某站台對某目標、在某天氣下的實際 DRI（公尺）。 */
export function stationDri(s: IrStation, target: IrTarget, w: IrWeather, contrast: IrContrast): DriResult {
  const geom = geometricDri(stationIfovRad(s), target.critM)
  const ext = extinctionPerKm(w, s.band)
  const atmM = (Math.max(0.3, contrast.margin) / Math.max(1e-6, ext.total)) * 1000
  const blend = (g: number) => 1 / (1 / g + 1 / atmM)
  const parts: [DriResult['mainLoss'], number][] = [
    ['水氣', ext.h2o],
    ['霧霾', ext.aerosol],
    ['雨', ext.rain],
  ]
  parts.sort((a, b) => b[1] - a[1])
  return {
    geom,
    eff: { d: blend(geom.d), r: blend(geom.r), i: blend(geom.i) },
    ext,
    atmM,
    mainLoss: parts[0][1] > ext.base ? parts[0][0] : '—',
  }
}

// ── 扇區、近處盲區、浪遮 ───────────────────────────────────────

/** 方位差（-180..180）。 */
export function angleDiff(a: number, b: number): number {
  return ((((a - b) % 360) + 540) % 360) - 180
}

/** 方位是否在轉動範圍內。 */
export function inSector(bearingDeg: number, centerDeg: number, widthDeg: number): boolean {
  if (widthDeg >= 359.999) return true
  return Math.abs(angleDiff(bearingDeg, centerDeg)) <= widthDeg / 2
}

/** 鏡頭正下方看不到的半徑（m，平地估算）：目標頂在俯角極限外。 */
export function nearBlindRadiusM(mastM: number, targetM: number, maxDepressionDeg: number): number {
  if (maxDepressionDeg >= 89.9) return 0
  const dh = Math.max(0, mastM - targetM)
  return dh / Math.tan((Math.max(0.5, maxDepressionDeg) * Math.PI) / 180)
}

/**
 * 平均浪高 ÷ 示性波高。示性波高是「最大的三分之一」的平均；浪高照 Rayleigh 分布時，
 * 一般的浪（平均）只有它的 0.63 倍。目標比平均浪高還矮＝約一半的浪比它高，才算「常被浪遮」。
 */
export const MEAN_WAVE_RATIO = 0.627

/** 深水波長（m）：1.56 × 週期²。 */
export function waveLengthM(periodS: number): number {
  return 1.56 * Math.max(1, periodS) ** 2
}

/**
 * 浪遮從多遠開始（m，海面、未計曲率）。目標比平均浪高還矮時，
 * 視線擦海角度小到「浪峰後面的陰影長 ＞ 半個波長」，目標落在浪谷就會被前一道浪峰擋住。
 *   陰影長 ＝ 浪高 ÷ tanψ ＞ 波長/2  →  tanψ ＜ 2·浪高／波長，tanψ ≈ 鏡頭高／距離
 * waveM 是示性波高（氣象報的浪高）；目標不比平均浪高矮回 Infinity（偶爾被大浪遮，不算）。
 */
export function waveMaskStartM(camAboveSeaM: number, targetM: number, waveM: number, periodS: number): number {
  const h = waveM * MEAN_WAVE_RATIO
  if (!(h > 0) || targetM >= h) return Infinity
  return (camAboveSeaM * waveLengthM(periodS)) / (2 * h)
}

/** 目視／雷達地平線（m）：鏡頭與目標各自的地平線相加（等效地球半徑 k）。 */
export function horizonM(camAboveM: number, targetM: number, k: number): number {
  const R = 6371000 * k
  return Math.sqrt(2 * R * Math.max(0, camAboveM)) + Math.sqrt(2 * R * Math.max(0, targetM))
}

// ── 時間相關提醒：熱交越、低角度太陽 ─────────────────────────────

export interface TimeWindow {
  start: Date
  end: Date
}

/**
 * 熱交越可能的時段：清晨地面開始被曬熱、傍晚開始降溫時，目標和背景的溫度會有一刻一樣，
 * 熱像幾乎看不出來。實際只有幾分鐘到幾十分鐘（陰天較長），時間點隨材質而變，
 * 所以給「可能發生」的寬時段：日出前半小時到日出後 2 小時、日落前 1 小時到日落後 1.5 小時。
 */
export function crossoverWindows(date: Date, lat: number, lng: number): TimeWindow[] {
  const t = getSunTimes(date, lat, lng)
  const h = 3600_000
  const out: TimeWindow[] = []
  if (Number.isFinite(t.sunrise.getTime())) out.push({ start: new Date(t.sunrise.getTime() - 0.5 * h), end: new Date(t.sunrise.getTime() + 2 * h) })
  if (Number.isFinite(t.sunset.getTime())) out.push({ start: new Date(t.sunset.getTime() - h), end: new Date(t.sunset.getTime() + 1.5 * h) })
  return out
}

export interface SunGlare {
  when: '日出' | '日落'
  start: Date
  end: Date
  /** 太陽在這段時間掃過的方位（度）。 */
  fromAz: number
  toAz: number
  /** 跟鏡頭轉動範圍有重疊。 */
  hitsSector: boolean
}

/**
 * 太陽低於 15° 時正好在鏡頭水平附近：熱像儀直對太陽可能燒傷感測器，
 * 雙光譜機的可見光鏡頭也會整片眩光。算出日出、日落那段時間太陽掃過的方位，
 * 跟鏡頭轉動範圍比對。
 */
export function sunGlare(date: Date, lat: number, lng: number, panCenterDeg: number, panWidthDeg: number): SunGlare[] {
  const t = getSunTimes(date, lat, lng)
  const step = 5 * 60_000
  const out: SunGlare[] = []
  const scan = (when: SunGlare['when'], from: number, dir: 1 | -1) => {
    if (!Number.isFinite(from)) return
    let tt = from
    let end = from
    const azs: number[] = []
    // 每 5 分鐘取一次方位：窄扇區（固定鏡頭 30°）也不會因為只看頭尾而漏掉
    for (let i = 0; i < 48; i++) {
      const alt = sunAltitudeDeg(new Date(tt), lat, lng)
      if (alt > 15) break
      azs.push(sunAzimuthDeg(new Date(tt), lat, lng))
      end = tt
      tt += dir * step
    }
    if (!azs.length) return
    const a0 = azs[0]
    const a1 = azs[azs.length - 1]
    const hits = azs.some((a) => inSector(a, panCenterDeg, panWidthDeg))
    const [s, e] = dir === 1 ? [from, end] : [end, from]
    out.push({ when, start: new Date(s), end: new Date(e), fromAz: dir === 1 ? a0 : a1, toAz: dir === 1 ? a1 : a0, hitsSector: hits })
  }
  scan('日出', t.sunrise.getTime(), 1)
  scan('日落', t.sunset.getTime(), -1)
  return out
}

// ── 存取（只存本機）───────────────────────────────────────────

const LS_STATIONS = 'argus.ir.v1'
const LS_SETTINGS = 'argus.irSettings.v1'

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

/** 補預設：舊紀錄或手改壞的欄位不能讓計算拿到 NaN。 */
export function normalizeIrStation(r: Partial<IrStation>): IrStation {
  const lens = IR_LENSES.find((l) => l.id === r.lensId)
  const lensId = lens ? lens.id : r.lensId === 'custom' || r.lensId === 'sheet' ? r.lensId : 'f100'
  const base = lens ?? IR_LENSES.find((l) => l.id === 'f100')!
  return {
    id: typeof r.id === 'string' ? r.id : newIrId(),
    name: typeof r.name === 'string' && r.name.trim() ? r.name : '紅外線站',
    lat: r.lat as number,
    lng: r.lng as number,
    mastM: Math.max(1, num(r.mastM, 20)),
    lensId,
    focalMm: Math.max(1, num(r.focalMm, base.focalMm)),
    pitchUm: Math.max(1, num(r.pitchUm, base.pitchUm)),
    band: r.band === 'mwir' || r.band === 'lwir' ? r.band : base.band,
    sheetHumanDetectM: Number.isFinite(r.sheetHumanDetectM as number) ? (r.sheetHumanDetectM as number) : undefined,
    panCenterDeg: ((num(r.panCenterDeg, 0) % 360) + 360) % 360,
    panWidthDeg: Math.max(5, Math.min(360, num(r.panWidthDeg, 360))),
    maxDepressionDeg: Math.max(1, Math.min(90, num(r.maxDepressionDeg, 90))),
    thermalMode: r.thermalMode === 'manual' ? 'manual' : 'spec',
    thermalManual: normalizeManualDri(r.thermalManual),
    visibleManual: normalizeManualDri(r.visibleManual),
    blindSectors: normalizeSectors(r.blindSectors),
    off: r.off === true ? true : undefined,
  }
}

function normalizeManualDri(v: unknown): ManualDri | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Partial<ManualDri>
  if (!(typeof o.d === 'number' && Number.isFinite(o.d) && o.d > 0)) return undefined
  const pos = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : undefined)
  return { d: Math.min(200_000, o.d), r: pos(o.r), i: pos(o.i) }
}

function normalizeSectors(v: unknown): BlindSector[] | undefined {
  if (!Array.isArray(v)) return undefined
  const wrap = (x: number) => ((x % 360) + 360) % 360
  const out: BlindSector[] = []
  for (const x of v) {
    if (!x || typeof x !== 'object') continue
    const o = x as Partial<BlindSector>
    if (typeof o.fromDeg !== 'number' || typeof o.toDeg !== 'number' || !Number.isFinite(o.fromDeg) || !Number.isFinite(o.toDeg)) continue
    out.push({ fromDeg: wrap(o.fromDeg), toDeg: wrap(o.toDeg), fromM: Math.max(0, num(o.fromM, 0)) })
    if (out.length >= MAX_BLIND_SECTORS) break
  }
  return out.length ? out : undefined
}

export function normalizeIrSettings(r: Partial<IrSettings> | null | undefined): IrSettings {
  const d = IR_DEFAULT_SETTINGS
  const o = r ?? {}
  const pick = <T extends { id: string }>(list: T[], v: unknown, dv: string) =>
    typeof v === 'string' && list.some((x) => x.id === v) ? v : dv
  const live =
    o.live && Number.isFinite(o.live.visKm) && Number.isFinite(o.live.rh) && Number.isFinite(o.live.tempC)
      ? { ...o.live, rainMmH: num(o.live.rainMmH, 0) }
      : undefined
  return {
    targetId: pick(IR_TARGETS, o.targetId, d.targetId),
    weatherId: o.weatherId === 'live' && live ? 'live' : pick(IR_WEATHER, o.weatherId, d.weatherId),
    live,
    contrastId: pick(IR_CONTRAST, o.contrastId, d.contrastId),
    propId: pick(RADAR_PROP_MODES, o.propId, d.propId),
    waveM: Math.max(0, Math.min(10, num(o.waveM, d.waveM))),
    wavePeriodS: Math.max(2, Math.min(20, num(o.wavePeriodS, d.wavePeriodS))),
    obstacleKm: Math.max(0.5, Math.min(5, num(o.obstacleKm, d.obstacleKm))),
    useBuildings: typeof o.useBuildings === 'boolean' ? o.useBuildings : d.useBuildings,
    useTrees: typeof o.useTrees === 'boolean' ? o.useTrees : d.useTrees,
    useWalls: typeof o.useWalls === 'boolean' ? o.useWalls : d.useWalls,
    buildingDefaultM: Math.max(2, Math.min(100, num(o.buildingDefaultM, d.buildingDefaultM))),
    treeDefaultM: Math.max(2, Math.min(40, num(o.treeDefaultM, d.treeDefaultM))),
    overlayOpacity: Math.max(0.2, Math.min(1, num(o.overlayOpacity, d.overlayOpacity))),
    sensor: o.sensor === 'visible' || o.sensor === 'both' ? o.sensor : 'thermal',
    drawMode: o.drawMode === 'cause' ? 'cause' : 'notch',
    // 舊設定沒有這個欄位 → 照預設只畫海上；只有明確關掉（false）才海陸都畫
    seaOnly: o.seaOnly !== false,
  }
}

export function loadIrStations(): IrStation[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_STATIONS) || '[]')
    if (!Array.isArray(raw)) return []
    return raw.filter((r) => r && typeof r.lat === 'number' && typeof r.lng === 'number').map(normalizeIrStation)
  } catch {
    return []
  }
}

export function persistIrStations(list: IrStation[]): void {
  try {
    localStorage.setItem(LS_STATIONS, JSON.stringify(list))
  } catch {
    /* 空間滿：這一輪不存 */
  }
}

export function loadIrSettings(): IrSettings {
  try {
    return normalizeIrSettings(JSON.parse(localStorage.getItem(LS_SETTINGS) || 'null'))
  } catch {
    return { ...IR_DEFAULT_SETTINGS }
  }
}

export function persistIrSettings(s: IrSettings): void {
  try {
    localStorage.setItem(LS_SETTINGS, JSON.stringify(s))
  } catch {
    /* 空間滿：這一輪不存 */
  }
}

export function newIrId(): string {
  return 'ir' + Math.abs(Date.now() ^ ((Math.random() * 1e9) | 0)).toString(36)
}

// ── 備份匯出／匯入（只在裝置本機產生檔案，不上傳）──────────────
export function exportIrJson(list: IrStation[]): string {
  return JSON.stringify({ tag: 'argus-ir-stations', v: 1, ts: Date.now(), stations: list }, null, 2)
}

/** 從備份解析站台（去 id）。格式不符回 null。 */
export function parseIrJson(text: string): Omit<IrStation, 'id'>[] | null {
  try {
    const j = JSON.parse(text) as { stations?: unknown }
    const arr = Array.isArray(j.stations) ? j.stations : Array.isArray(j) ? (j as unknown[]) : null
    if (!arr) return null
    const out: Omit<IrStation, 'id'>[] = []
    for (const raw of arr) {
      if (!raw || typeof raw !== 'object') continue
      const r = raw as Partial<IrStation>
      if (typeof r.lat !== 'number' || typeof r.lng !== 'number') continue
      const { id: _drop, ...rest } = normalizeIrStation({ ...r, name: typeof r.name === 'string' ? r.name : '匯入站台' })
      void _drop
      out.push(rest)
    }
    return out
  } catch {
    return null
  }
}
