import { create } from 'zustand'
import type { BBox, DetectionCollection, TacticalMode } from '../types'
import type { DriftPoint } from '../lib/drift'
import type { MarineEnv } from '../lib/marineEnv'
import type { HourlySeries } from '../lib/marineSeries'
import type { Vessel } from '../lib/ais'
import type { ConnAttempt, Diagnosis } from '../lib/aisRoute'
import { IDLE_CHECK, type SentinelCheck } from '../lib/sentinelLayers'
import type { FeedState, FeedStatus } from '../lib/feedState'
import type { ImagerySourceId, OpticalSource } from '../lib/imagerySources'
import { baseForOptical, daysEarlier, opticalForBase } from '../lib/imagerySources'
import type { Detection } from '../lib/detection'
import type { IssFix } from '../lib/issTrack'
import type { SatPassOverlay } from '../lib/passPlan'
import type { Snap } from '../lib/sheet'
import type { Typhoon } from '../lib/typhoon'
import { resolveStoredBase, type BaseLayerId } from '../lib/basemaps'
import type { TideEvent, SeaAreaForecast } from '../lib/cwaMarine'
import type { CwaAlert } from '../lib/cwaAlerts'
import {
  loadSaved,
  persistSaved,
  loadHistory,
  persistHistory,
  pushHistory,
  newId,
  type SavedCoord,
  type HistItem,
} from '../lib/savedCoords'
import {
  loadGroups,
  persistGroups,
  loadPoints,
  persistPoints,
  loadHidden,
  persistHidden,
  type PoiGroup,
  type PoiPoint,
} from '../lib/poi'
import { loadRadar, persistRadar, newRadarId, loadRadarSeaOnly, persistRadarSeaOnly, type RadarSite } from '../lib/radar'
import { loadRepeaters, persistRepeaters, newRepeaterId, type Repeater } from '../lib/radio'
import { loadLookouts, persistLookouts, newLookoutId, type Lookout } from '../lib/lookout'
import {
  loadIrStations,
  persistIrStations,
  loadIrSettings,
  persistIrSettings,
  newIrId,
  normalizeIrStation,
  normalizeIrSettings,
  type IrStation,
  type IrSettings,
} from '../lib/irStation'
import type { IrCoverage } from '../lib/irCompute'
import { loadManual, persistManual, normalizeManual, type ManualShape, type IrDraw } from '../lib/irManual'
import { loadPeekIds, persistPeekIds } from '../lib/launcher'
import { isSecureLockSet } from '../lib/secure'
import { loadUiScale, persistUiScale, applyUiScale } from '../lib/uiScale'
import { loadDistUnit, persistDistUnit, type DistUnit } from '../lib/units'

/**
 * 全域戰術狀態 —— 整個 App 唯一的「真相來源 (single source of truth)」。
 *
 * 設計重點：UI 元件只負責「改狀態」，地圖圖層由 LayerControl 監聽狀態後
 * 自動 add/remove。這樣就不會有兩個地方同時操作 Leaflet 而邏輯打架。
 */
/** 前後對照的左右兩側設定（來源 + 日期）。 */
export interface CompareSpec {
  left: { src: ImagerySourceId; date: string }
  right: { src: ImagerySourceId; date: string }
}

interface TacticalState {
  // ── 核心：當前戰術模式（互斥）─────────────────────────
  mode: TacticalMode

  // ── 光學模式的參數 ───────────────────────────────────
  /** 最大雲量 %（注入 WMS 的 MAXCC 參數）。 */
  maxCloudCover: number
  /** 歷史觀測日期（YYYY-MM-DD）。 */
  observationDate: string
  /** 免金鑰光學影像來源：esri=高解析空拍(沿岸最銳利)、eox=Sentinel-2無雲(10m平滑)、nasa=每日MODIS(有雲/較糊)。 */
  opticalSource: OpticalSource
  /** 光學模式：true=改用 Sentinel-1 雷達(穿雲/夜視)同日期，false=Sentinel-2 真彩。需 Instance ID。 */
  opticalRadar: boolean
  /** 亮點掃描：每次按鈕 +1 觸發一次掃描。 */
  scanTick: number
  /** 掃描靈敏度（門檻 kStd，越小越敏感）。 */
  scanSensitivity: number
  /** 掃描到的疑似目標（含框、分類、AIS 比對）。 */
  brightSpots: Detection[]
  /**
   * 每掃描「完成」一次 +1。一鍵掃描靠它知道結果出來了——
   * 不能只看 brightSpots，因為「掃完但一個都沒有」也是合法結果。
   */
  scanDoneTick: number
  /**
   * 前後對照：左右各一層影像，中間可拖的分隔線。null＝關閉。
   * 最常用的是「同來源、兩個日期」，一眼看出海面多了什麼。
   * 注意這是 LayerControl「同時只掛一層重度影像」原則的刻意例外，流量約兩倍。
   */
  compare: CompareSpec | null
  /**
   * 設定（金鑰）改過幾次。圖層與面板把它放進 deps／訂閱它，
   * 填完金鑰就能立刻生效，不必像以前那樣整頁重載而把地圖位置和模式都洗掉。
   */
  configRev: number

  // ── 軌道模式：ISS 即時星下點 ──────────────────────────
  /** 是否開啟 ISS 即時追蹤（會持續用網路，所以預設關閉、也不記憶）。 */
  showIss: boolean
  /** 最後一筆 ISS 位置。取不到時保留上一筆，不清空。 */
  issFix: IssFix | null
  /** 最近一段航跡（新的在後面）。 */
  issTrail: { lat: number; lng: number; at: number }[]

  /** 設定視窗開著沒（以前是設定元件自己的 state，現在搜尋列與功能清單都要能開它）。 */
  settingsOpen: boolean
  /** 每次 +1 就跑一次一鍵掃描（按鈕從浮動圓鈕搬進功能清單，觸發改走 store）。 */
  quickScanTick: number
  /** 底部抽屜停在哪一段。 */
  sheetSnap: Snap

  /**
   * 使用者點選要在地圖上看的那一趟衛星過境。
   * 不持久化：根數會過期，存下來下次開 App 會畫出一條舊的軌跡。
   */
  satPass: SatPassOverlay | null

  // ── AI 分析結果 ─────────────────────────────────────
  detections: DetectionCollection | null
  aiStatus: 'idle' | 'loading' | 'done' | 'error'
  aiError: string | null

  // ── 使用者框選的分析區域 ─────────────────────────────
  selecting: boolean
  selectedBBox: BBox | null

  // ── 搜救推演模式 (rescue) ────────────────────────────
  /** 落海點（最後已知位置）。 */
  manOverboard: { lat: number; lng: number } | null
  /** 該點的即時海象。 */
  rescueEnv: MarineEnv | null
  /** 漂流預測結果（順推：往未來漂）。 */
  driftPoints: DriftPoint[]
  /** 回推來源結果（逆推：從datum往前推來源）。 */
  sourcePoints: DriftPoint[]
  rescueStatus: 'idle' | 'loading' | 'done'
  /** 時間軸拉桿的小時數（0 = 不顯示 scrubber）。 */
  scrubHours: number
  /** 漂流物體類型的風壓係數 (leeway)。 */
  driftLeeway: number
  /** 目前選的漂流物體類型 id。 */
  driftTargetId: string
  /** 漂流推演方向：forward=落海點往未來漂；backward=發現點回推來源。 */
  driftMode: 'forward' | 'backward'
  /** 回報/落海時間（epoch ms）。可為過去，用逐時歷史海象積分。 */
  incidentTime: number
  /** 該點的逐時風/洋流序列（時變漂流用）。 */
  rescueSeries: HourlySeries | null
  /** 是否顯示蒙地卡羅機率密度圖 (SAROPS 式)。 */
  showProbability: boolean
  /** 蒙地卡羅結果摘要（峰值/質心/95% 半徑 m），供搜索航線與報告使用。 */
  mcSummary: {
    peak: { lat: number; lng: number } | null
    centroid: { lat: number; lng: number } | null
    radius95: number
  } | null
  /** 是否顯示平行梳掃搜索航線。 */
  showSearchPattern: boolean
  /** 航線間距（海浬）＝有效搜索寬度。 */
  trackSpacingNm: number

  // ── AIS 船舶識別 (ais) ──────────────────────────────
  vessels: Vessel[]
  /**
   * 這份 AIS 資料現在可不可以信（有金鑰、連著、而且最近真的有收到船位）。
   * 掃描的「無AIS=可疑」只能在 true 時下結論——拿過期船位比對會兩個方向都判錯：
   * 移走的船留在舊位置害目標被誤判為「已知」，真的在那裡的船因為位置沒更新
   * 而被標成「可疑」。
   */
  aisUsable: boolean
  /** 距離最後一筆船位多久（毫秒）。沒收過回 null。 */
  aisAgeMs: number | null
  /** AIS 連線診斷（每條連線結束時更新），面板用來講「到底卡在哪」。 */
  aisDiag: (Diagnosis & { history: ConnAttempt[] }) | null
  /** 手機按了 3D 地球：先問要不要開（內容是為什麼可能跑不動）。null＝沒在問。 */
  globeAsk: string | null
  /** 分享連結指定要追蹤的船（MMSI）：AIS 圖層一收到這艘就開它的資訊、飛過去，然後清掉。 */
  focusMmsi: string | null
  /** 「測試金鑰」：按一次 tick+1，AisLayer 收到就跑；結果放 aisKeyTest。 */
  aisKeyTestTick: number
  aisKeyTest: { running: boolean; text: string }
  /** 疊「VIIRS 夜間漁火」衛星圖層（免金鑰，看外海漁船燈光）。 */
  showBoatLights: boolean
  /** 疊「Sentinel-1 雷達暗船」圖層（需金鑰，看不廣播 AIS 的金屬船）。 */
  showRadarVessels: boolean
  /** Sentinel 組態檢查結果（實際有哪些圖層、ID 對不對）。影像圖層依它決定掛哪一層。 */
  sentinelCheck: SentinelCheck
  /** 各資料來源目前的狀態（圖層面板的燈號）。鍵是來源代號，例如 fairway、visibility。 */
  feeds: Record<string, FeedStatus>
  /** 按「重新檢查」+1。不借用 configRev：那會連 AIS 連線一起重建。 */
  sentinelCheckTick: number

  // ── 海況熱力圖 (seastate) ────────────────────────────
  /** 熱力圖顯示哪個欄位：海溫或浪高。 */
  seaStateField: 'sst' | 'wave'
  /** 目前畫面資料的實際範圍（動態上色/圖例用）。 */
  seaStateRange: { min: number; max: number } | null

  // ── CWA 在地官方海象（潮汐 / 海面預報）────────────────
  /** 落海點附近的 CWA 潮汐事件（null=未取得/未設定）。 */
  cwaTide: TideEvent[] | null
  /** CWA 台灣各海域海面天氣/波浪預報。 */
  cwaSeaAreas: SeaAreaForecast[] | null
  /** CWA 目前生效天氣警特報（強風/濃霧/大雨…）。 */
  cwaAlerts: CwaAlert[] | null

  // ── 颱風 (typhoon) ───────────────────────────────────
  /** 主要颱風（最接近台灣者），供控制面板算警報/解讀。 */
  activeTyphoon: Typhoon | null
  /** 所有活動中颱風（由近到遠）；多颱時全部畫在圖上。 */
  activeTyphoons: Typhoon[]
  /** 颱風時間軸：拖曳看「+N 小時」暴風圈預判位置（0=關）。 */
  tyScrubHours: number

  // ── 環境時間動畫 (envanim) ───────────────────────────
  /** 動畫目前顯示的小時 epoch（0=未載入）。 */
  animEpoch: number
  /** 動畫是否播放中。 */
  animPlaying: boolean
  /** 動畫可用的時間點(epoch) 陣列。 */
  animTimes: number[]

  // ── 底圖選擇（戰術暗色 / 中文電子地圖 / 中文衛星混合）──
  baseLayer: BaseLayerId

  /** 目前開啟的工具面板 id（由功能清單啟動；null=全部關閉）。 */
  openTool: string | null
  /** 介面字體大小倍率（0.9/1.0/1.15/1.3）；改根 font-size 讓全站等比縮放。 */
  uiScale: number
  /** 距離顯示單位。預設「浬」——海上作業通用單位。 */
  distUnit: DistUnit

  // ── 微波備用鏈路（點對點路徑剖面）────────────────────────
  /** 已分析的微波路徑，供地圖畫線與標示最糟遮蔽點。null＝未分析。 */
  mwPath: {
    a: { lat: number; lng: number; name: string }
    b: { lat: number; lng: number; name: string }
    /** 最糟淨空點；null＝全程無瓶頸。 */
    worst: { lat: number; lng: number; km: number; ratio: number; groundM: number } | null
    /** 是否達 60% F1 淨空。 */
    ok: boolean
    /** 幾何視線是否被擋。 */
    blocked: boolean
    totalKm: number
  } | null

  // ── 領海基線/鄰接區參考線（跨模式覆蓋層）────────────
  showTerritorial: boolean
  /** 風場圖層（風向風速箭頭，跨模式常駐）。 */
  showWind: boolean
  /** 離岸風電場圖層。 */
  showWindFarms: boolean
  /** 台灣海峽中線（示意）。 */
  showMedianLine: boolean
  /** 主要漁港／避風港。 */
  showPorts: boolean
  /** 即時降雨雷達（RainViewer）。 */
  showRainRadar: boolean
  /** 附近飛機（ADS-B，adsb.lol）。 */
  showAircraft: boolean
  /** GPS 干擾推估（用飛機回報的定位精度，見 lib/gnssIntegrity）。 */
  showGnss: boolean
  /** 無人機禁限航區（民航局圖資，見 lib/droneZones）。 */
  showDroneZones: boolean
  /** 🛸 面板正在檢查的位置（點地圖換）；面板關著時沒有用。 */
  droneTarget: { lat: number; lng: number } | null
  /** 能見度/霧況（Open-Meteo）。 */
  showVisibility: boolean
  /** 金馬外離島禁／限制水域（示意）。 */
  showRestricted: boolean
  /** 台日／台菲 暫定執法線（示意）。 */
  showEnforceLine: boolean
  /** OpenSeaMap 航海標記（燈塔／浮標／航道／水深，免金鑰）。 */
  showSeamark: boolean
  /** 航道／分道通航（OSM）。 */
  showFairway: boolean
  /** 海底電纜（OSM）。 */
  showCable: boolean
  /** 沙洲／淺灘（OSM＋內建示意）。 */
  showShoal: boolean

  // ── 無線電中繼台覆蓋（私密，localStorage）──────────────────
  repeaters: Repeater[]
  /** 回收桶：最近刪除的中繼台（可還原，防誤刪）。最多留 20 筆，不持久化。 */
  radioTrash: Repeater[]
  showRepeater: boolean
  /** 編輯模式：開啟後地圖上的中繼台記號可拖曳微調位置（防誤觸預設關）。 */
  radioEdit: boolean
  /** 正在編輯的中繼台 id（點地圖記號或清單✏️帶入表單修改）。 */
  radioEditingId: string | null
  /** 正在編輯的雷達站 id。 */
  radarEditingId: string | null
  /** 通訊死角標示：多台覆蓋聯集後仍收不到的網格反白。 */
  showRadioGap: boolean
  /** 目前死角是否已納入地形遮蔽（true=含山後死角；false=僅視距圓估算）。 */
  radioGapTerrain: boolean
  /** 現場單位定位（數位回傳座標）：測距＋鏈路研判用。 */
  radioProbe: { lat: number; lng: number; label: string } | null
  /** 地形遮蔽覆蓋多邊形（key=中繼台 id）。 */
  terrainRings: Record<string, [number, number][]>
  /** 顯示地形遮蔽覆蓋（取代圓圈）。 */
  showTerrain: boolean
  /** 地形高程計算中。 */
  terrainBusy: boolean

  // ── 雷達涵蓋規劃（私密，localStorage）─────────────────────
  radarSites: RadarSite[]
  showRadar: boolean
  /** 小艇死角高亮：對每站疊「漁船10m 對比 小艇2m」涵蓋，凸顯縫隙。 */
  showRadarGap: boolean
  /** 雷達地形遮蔽覆蓋多邊形（key=雷達站 id）。 */
  radarTerrainRings: Record<string, [number, number][]>
  /** 顯示雷達地形遮蔽（取代圓圈）。 */
  showRadarTerrain: boolean
  /** 雷達涵蓋只畫海上（陸地不畫），預設開。 */
  radarSeaOnly: boolean
  /** 離岸風電雷達雜波區：把離岸風電場標成雷達雜波/陰影（偵測可信度低）。 */
  showWindClutter: boolean
  /** 雷達地形計算中（與無線電的 terrainBusy 分開，避免互相卡住）。 */
  radarTerrainBusy: boolean

  // ── 瞭望哨視域（私密，localStorage）───────────────────────
  lookouts: Lookout[]
  /** 回收桶：最近刪除的瞭望哨（可還原，防誤刪）。最多 20 筆，不持久化。 */
  lookoutTrash: Lookout[]
  showLookout: boolean
  /** 瞭望哨地形視域多邊形（key=哨所 id）。 */
  lookoutRings: Record<string, [number, number][]>
  /** 顯示地形視域（取代圓圈）。 */
  showLookoutTerrain: boolean
  /** 視域計算中。 */
  lookoutBusy: boolean

  // ── 紅外線站台（私密，localStorage；機敏鎖鎖著時整個看不到）─────────
  irStations: IrStation[]
  /** 回收桶：最近刪除的站台（可還原，防誤刪）。最多 20 筆，不持久化。 */
  irTrash: IrStation[]
  irSettings: IrSettings
  showIr: boolean
  irBusy: boolean
  /** 計算進度（面板顯示）。 */
  irProgress: string
  /** 上次計算失敗的原因（講使用者能做什麼）。 */
  irError: string | null
  /** 上次的計算結果。不持久化：圖很大，重開 App 再按一次就好。 */
  irCoverage: IrCoverage | null
  /** 手畫的障礙物與盲區（所有站共用，存本機）。 */
  irManual: ManualShape[]
  /** 正在地圖上畫的那一個；null＝沒在畫。 */
  irDraw: IrDraw | null
  /** 紅外線面板目前的分頁（畫完回到「手動」分頁）。 */
  irTab: 'stations' | 'cond' | 'manual' | 'result'

  /** 抽屜收起時那一排的常用鍵（使用者自己挑；null＝用預設）。 */
  peekIds: string[] | null

  /**
   * 別的「匯入備份」按鈕讀到風哨的檔案時，把內容交給「匯入風哨」面板（讀完就清掉）。
   * 不存 localStorage：完整備份裡有風哨的授權碼等憑證，不能留在這支手機的儲存裡。
   */
  gpImportText: string | null

  // ── 機敏功能鎖（縱深防禦第二層）───────────────────────────
  /** 是否已設定機敏 PIN（設了 → 機敏功能預設隱藏）。 */
  secureHasLock: boolean
  /** 本次工作階段是否已解鎖（重開即歸零，不持久化）。 */
  secureUnlocked: boolean
  /** 解鎖 PIN 輸入視窗是否開啟（由不明顯手勢觸發）。 */
  securePromptOpen: boolean

  // ── 地圖飛行目標（座標查詢用，設定後地圖飛過去再清空）────
  flyToTarget: { lat: number; lng: number; zoom?: number } | null
  /** 縮放至涵蓋這些點（設定後 fitBounds 再清空）；供「一次看到全部船」用。 */
  fitPointsTarget: [number, number][] | null
  /**
   * 搜尋定位預覽標記（地址/地名/電線桿搜尋用）：純暫時、**不存 localStorage**、
   * 不寫入「最近用過」。離開/重整就消失——沒按「存成點位/釘選」就是沒儲存。
   */
  searchMarker: { lat: number; lng: number; label: string } | null

  // ── 量測工具（距離/方位，跨模式）──────────────────────
  measuring: boolean
  measurePoints: { lat: number; lng: number }[]
  /** 距離圈中心（浬同心圓，判斷「幾浬內」）；null=關閉。 */
  rangeCenter: { lat: number; lng: number } | null
  /** 攔截解算的圖上疊層（我方→攔截點、目標→攔截點）；null=不顯示。 */
  interceptSolution: {
    own: { lat: number; lng: number }
    target: { lat: number; lng: number }
    point: { lat: number; lng: number }
  } | null
  /** 從地圖上點船「攔截／推算此船」時，把船的位置與航向航速帶進對應面板。 */
  /** 航向／航速沒回報（AIS 的 360／102.3）時是 null，面板要請使用者手動填。 */
  targetPrefill: { lat: number; lng: number; cog: number | null; sog: number | null; name: string } | null

  // ── 座標管理：已存(最愛/釘選) + 歷史（localStorage 持久化）──
  savedCoords: SavedCoord[]
  coordHistory: HistItem[]

  // ── 自訂點位/群組（檢查據點等，私有・只存本機）───────────
  poiGroups: PoiGroup[]
  poiPoints: PoiPoint[]
  /** 一鍵全部隱藏（旁邊有人時保護隱私）。 */
  poiHidden: boolean

  // ── 地圖畫面中心（給「在中心新增點位」用）─────────────
  mapView: { lat: number; lng: number; zoom: number }

  // ── 我的位置 (GPS，跨模式保留) ──────────────────────
  ownPosition: { lat: number; lng: number; accuracy: number } | null
  /** 航跡記錄中（連續 GPS）。 */
  trackRecording: boolean
  /** 自船航跡點（搜索覆蓋麵包屑）。 */
  ownTrack: { lat: number; lng: number }[]

  // ── 狀態提示（給海上人員的即時回饋，畫面上幾秒後自動收起）──
  statusMessage: string

  // ── actions ─────────────────────────────────────────
  setMode: (mode: TacticalMode) => void
  setMaxCloudCover: (v: number) => void
  setObservationDate: (d: string) => void
  setOpticalSource: (s: OpticalSource) => void
  setCompare: (c: CompareSpec | null) => void
  bumpConfigRev: () => void
  setShowIss: (v: boolean) => void
  /** 寫入一筆 ISS 位置並接到航跡尾端（maxTrail 為航跡上限）。 */
  setIssFix: (f: IssFix, maxTrail: number) => void
  /** 選一趟過境畫到地圖上；再點一次同一趟（或傳 null）就收起來。 */
  setSatPass: (p: SatPassOverlay | null) => void
  setSettingsOpen: (v: boolean) => void
  requestQuickScan: () => void
  setSheetSnap: (s: Snap) => void
  setOpticalRadar: (v: boolean) => void
  bumpScan: () => void
  setScanSensitivity: (v: number) => void
  setBrightSpots: (s: Detection[]) => void
  setDetections: (d: DetectionCollection | null) => void
  setAiStatus: (s: TacticalState['aiStatus'], error?: string | null) => void
  setSelecting: (v: boolean) => void
  setSelectedBBox: (b: BBox | null) => void
  setStatus: (msg: string) => void
  setManOverboard: (p: { lat: number; lng: number } | null) => void
  setRescueResult: (env: MarineEnv | null, points: DriftPoint[]) => void
  setRescueStatus: (s: TacticalState['rescueStatus']) => void
  setVessels: (v: Vessel[]) => void
  setAisFresh: (usable: boolean, ageMs: number | null) => void
  setAisDiag: (d: TacticalState['aisDiag']) => void
  setFocusMmsi: (mmsi: string | null) => void
  setGlobeAsk: (why: string | null) => void
  requestAisKeyTest: () => void
  setAisKeyTest: (r: TacticalState['aisKeyTest']) => void
  setShowBoatLights: (b: boolean) => void
  setShowRadarVessels: (b: boolean) => void
  setSentinelCheck: (c: SentinelCheck) => void
  setFeed: (id: string, state: FeedState, text: string) => void
  recheckSentinel: () => void
  setOwnPosition: (p: TacticalState['ownPosition']) => void
  toggleTrackRecording: () => void
  pushTrackPoint: (p: { lat: number; lng: number }) => void
  clearTrack: () => void
  setFlyTo: (t: { lat: number; lng: number; zoom?: number } | null) => void
  /** 縮放地圖至涵蓋所有給定點（空/單點自動忽略）。 */
  fitPoints: (pts: [number, number][] | null) => void
  /** 跳到座標並記錄歷史（座標查詢/清單點擊共用）。 */
  gotoCoord: (lat: number, lng: number, zoom?: number) => void
  /**
   * 搜尋預覽：飛到座標並放暫時定位標記 📍，但**不記錄歷史、不存檔**。
   * 供地址/地名/電線桿搜尋用——只看、不儲存。
   */
  previewCoord: (lat: number, lng: number, label?: string, zoom?: number) => void
  /** 清除搜尋定位預覽標記。 */
  clearSearchMarker: () => void
  /** 新增一筆已存座標（釘選或最愛）。 */
  addSavedCoord: (c: { lat: number; lng: number; label?: string; pinned?: boolean; favorite?: boolean }) => void
  updateSavedCoord: (id: string, patch: Partial<SavedCoord>) => void
  removeSavedCoord: (id: string) => void
  clearHistory: () => void
  toggleMeasure: () => void
  addMeasurePoint: (p: { lat: number; lng: number }) => void
  updateMeasurePoint: (i: number, p: { lat: number; lng: number }) => void
  popMeasurePoint: () => void
  clearMeasure: () => void
  setRangeCenter: (p: { lat: number; lng: number } | null) => void
  setInterceptSolution: (
    s: {
      own: { lat: number; lng: number }
      target: { lat: number; lng: number }
      point: { lat: number; lng: number }
    } | null,
  ) => void
  setTargetPrefill: (p: TacticalState['targetPrefill']) => void
  setOpenTool: (id: string | null) => void
  setUiScale: (v: number) => void
  setDistUnit: (v: DistUnit) => void
  setMwPath: (v: TacticalState['mwPath']) => void
  setBaseLayer: (id: BaseLayerId) => void
  setShowTerritorial: (v: boolean) => void
  setShowWind: (v: boolean) => void
  setShowWindFarms: (v: boolean) => void
  setShowMedianLine: (v: boolean) => void
  setShowPorts: (v: boolean) => void
  setShowRainRadar: (v: boolean) => void
  setShowAircraft: (v: boolean) => void
  setShowGnss: (v: boolean) => void
  setShowDroneZones: (v: boolean) => void
  setDroneTarget: (p: { lat: number; lng: number } | null) => void
  setShowVisibility: (v: boolean) => void
  setShowRestricted: (v: boolean) => void
  setShowEnforceLine: (v: boolean) => void
  setShowSeamark: (v: boolean) => void
  setShowFairway: (v: boolean) => void
  setShowCable: (v: boolean) => void
  setShowShoal: (v: boolean) => void
  setShowRepeater: (v: boolean) => void
  /** 一鍵關閉所有疊加圖層（底圖不動）。 */
  clearAllOverlays: () => void
  addRepeater: (r: Omit<Repeater, 'id'>) => void
  updateRepeater: (id: string, patch: Partial<Repeater>) => void
  removeRepeater: (id: string) => void
  /** 從回收桶還原一筆中繼台。 */
  restoreRepeater: (id: string) => void
  /** 清空中繼台回收桶。 */
  clearRadioTrash: () => void
  /** 匯入一批中繼台（備份還原用，會自動配新 id、避免覆蓋現有）。 */
  importRepeaters: (list: Omit<Repeater, 'id'>[]) => void
  setRadioProbe: (p: TacticalState['radioProbe']) => void
  setRadioEdit: (v: boolean) => void
  setRadioEditingId: (id: string | null) => void
  setRadarEditingId: (id: string | null) => void
  setShowRadioGap: (v: boolean) => void
  setRadioGapTerrain: (v: boolean) => void
  setShowTerrain: (v: boolean) => void
  setTerrainBusy: (v: boolean) => void
  setTerrainRing: (id: string, ring: [number, number][]) => void
  clearTerrain: () => void
  setShowRadar: (v: boolean) => void
  setShowRadarGap: (v: boolean) => void
  setShowWindClutter: (v: boolean) => void
  setShowRadarTerrain: (v: boolean) => void
  setRadarSeaOnly: (v: boolean) => void
  setRadarTerrainBusy: (v: boolean) => void
  setRadarTerrainRing: (id: string, ring: [number, number][]) => void
  clearRadarTerrain: () => void
  setSecureHasLock: (v: boolean) => void
  setSecureUnlocked: (v: boolean) => void
  setSecurePromptOpen: (v: boolean) => void
  addRadarSite: (s: Omit<RadarSite, 'id'>) => void
  updateRadarSite: (id: string, patch: Partial<RadarSite>) => void
  removeRadarSite: (id: string) => void
  setShowLookout: (v: boolean) => void
  addLookout: (l: Omit<Lookout, 'id'>) => void
  removeLookout: (id: string) => void
  restoreLookout: (id: string) => void
  clearLookoutTrash: () => void
  importLookouts: (list: Omit<Lookout, 'id'>[]) => void
  setShowLookoutTerrain: (v: boolean) => void
  setLookoutBusy: (v: boolean) => void
  setLookoutRing: (id: string, ring: [number, number][]) => void
  clearLookoutTerrain: () => void
  setShowIr: (v: boolean) => void
  addIrStation: (s: Omit<IrStation, 'id'>) => void
  updateIrStation: (id: string, patch: Partial<IrStation>) => void
  removeIrStation: (id: string) => void
  restoreIrStation: (id: string) => void
  clearIrTrash: () => void
  importIrStations: (list: Omit<IrStation, 'id'>[]) => void
  setIrSettings: (patch: Partial<IrSettings>) => void
  setIrBusy: (v: boolean) => void
  setIrProgress: (t: string) => void
  setIrError: (e: string | null) => void
  setIrCoverage: (c: IrCoverage | null) => void
  addIrManual: (m: Omit<ManualShape, 'id'>) => boolean
  removeIrManual: (id: string) => void
  setIrDraw: (d: IrDraw | null) => void
  addIrDrawPoint: (p: [number, number]) => void
  undoIrDrawPoint: () => void
  setIrTab: (t: 'stations' | 'cond' | 'manual' | 'result') => void
  setPeekIds: (ids: string[] | null) => void
  /** 打開「匯入風哨」；text 是別的匯入按鈕讀到的檔案內容（沒有就傳 null）。 */
  openGalepostImport: (text: string | null) => void
  clearGpImportText: () => void
  importRadarSites: (list: Omit<RadarSite, 'id'>[]) => void
  /** 整份換掉（「一次套用全部站台」用；只存一次，不要一站一站寫 localStorage）。 */
  replaceRadarSites: (list: RadarSite[]) => void
  replaceIrStations: (list: IrStation[]) => void
  setSeaStateField: (f: 'sst' | 'wave') => void
  setSeaStateRange: (r: { min: number; max: number } | null) => void
  setCwaTide: (t: TideEvent[] | null) => void
  setCwaAlerts: (a: CwaAlert[] | null) => void
  setCwaSeaAreas: (s: SeaAreaForecast[] | null) => void
  setActiveTyphoon: (t: Typhoon | null) => void
  setActiveTyphoons: (list: Typhoon[]) => void
  setTyScrubHours: (h: number) => void
  setAnimEpoch: (e: number) => void
  setAnimPlaying: (v: boolean) => void
  setAnimTimes: (t: number[]) => void
  setScrubHours: (h: number) => void
  setDriftTarget: (id: string, leeway: number) => void
  setDriftPoints: (points: DriftPoint[]) => void
  setSourcePoints: (points: DriftPoint[]) => void
  setDriftMode: (m: 'forward' | 'backward') => void
  setIncidentTime: (t: number) => void
  setRescueSeries: (s: HourlySeries | null) => void
  setShowProbability: (v: boolean) => void
  setMcSummary: (s: TacticalState['mcSummary']) => void
  setShowSearchPattern: (v: boolean) => void
  setTrackSpacingNm: (nm: number) => void
  // 自訂點位/群組
  addPoiGroup: (g: { name: string; icon: string; color: string }) => string
  updatePoiGroup: (id: string, patch: Partial<Omit<PoiGroup, 'id'>>) => void
  removePoiGroup: (id: string) => void
  addPoiPoint: (p: { groupId: string; label: string; lat: number; lng: number; note?: string; elevM?: number | null }) => void
  updatePoiPoint: (id: string, patch: Partial<Omit<PoiPoint, 'id'>>) => void
  removePoiPoint: (id: string) => void
  setPoiHidden: (v: boolean) => void
  setMapView: (v: { lat: number; lng: number; zoom: number }) => void
}

// 預設用「昨天」：衛星影像（GIBS/Sentinel）當天常還沒處理好，昨天最保險。
const today = new Date(Date.now() - 86400000).toISOString().slice(0, 10)

export const useTacticalStore = create<TacticalState>((set, get) => ({
  // 打開就是乾淨的地圖。以前直接進「衛星過境」並把面板拉到一半，第一眼全是字。
  mode: 'basic',
  maxCloudCover: 100,
  observationDate: today,
  opticalSource: 'esri',
  compare: null,
  configRev: 0,
  showIss: false,
  issFix: null,
  issTrail: [],
  satPass: null,
  settingsOpen: false,
  quickScanTick: 0,
  sheetSnap: 'peek',
  opticalRadar: false,
  scanTick: 0,
  scanSensitivity: 3,
  brightSpots: [],
  scanDoneTick: 0,
  detections: null,
  aiStatus: 'idle',
  aiError: null,
  selecting: false,
  selectedBBox: null,
  manOverboard: null,
  rescueEnv: null,
  driftPoints: [],
  sourcePoints: [],
  rescueStatus: 'idle',
  scrubHours: 0,
  driftLeeway: 0.014,
  driftTargetId: 'piw',
  driftMode: 'forward',
  incidentTime: Date.now(),
  rescueSeries: null,
  showProbability: false,
  mcSummary: null,
  showSearchPattern: false,
  trackSpacingNm: 1,
  vessels: [],
  aisUsable: false,
  aisAgeMs: null,
  aisDiag: null,
  focusMmsi: null,
  globeAsk: null,
  aisKeyTestTick: 0,
  aisKeyTest: { running: false, text: '' },
  showBoatLights: false,
  showRadarVessels: false,
  sentinelCheck: IDLE_CHECK,
  feeds: {},
  sentinelCheckTick: 0,
  seaStateField: 'sst',
  seaStateRange: null,
  activeTyphoon: null,
  activeTyphoons: [],
  tyScrubHours: 0,
  cwaTide: null,
  cwaSeaAreas: null,
  cwaAlerts: null,
  animEpoch: 0,
  animPlaying: false,
  animTimes: [],
  flyToTarget: null,
  searchMarker: null,
  fitPointsTarget: null,
  savedCoords: loadSaved(),
  coordHistory: loadHistory(),
  poiGroups: loadGroups(),
  poiPoints: loadPoints(),
  poiHidden: loadHidden(),
  mapView: { lat: 24.0, lng: 121.5, zoom: 7 },
  measuring: false,
  measurePoints: [],
  rangeCenter: null,
  interceptSolution: null,
  targetPrefill: null,
  ownPosition: null,
  trackRecording: false,
  ownTrack: [],
  baseLayer: ((): BaseLayerId => {
    const read = (k: string) => {
      try {
        return localStorage.getItem(k)
      } catch {
        return null
      }
    }
    return resolveStoredBase(read(BASE_KEY), read(BASE_KEY_LEGACY))
  })(),
  openTool: null,
  uiScale: loadUiScale(),
  distUnit: loadDistUnit(),
  mwPath: null,
  showTerritorial: false,
  showWind: false,
  showWindFarms: false,
  showMedianLine: false,
  showPorts: false,
  showRainRadar: false,
  showAircraft: false,
  showGnss: false,
  showDroneZones: false,
  droneTarget: null,
  showVisibility: false,
  showRestricted: false,
  showEnforceLine: false,
  showSeamark: false,
  showFairway: false,
  showCable: false,
  showShoal: false,
  repeaters: loadRepeaters(),
  radioTrash: [],
  showRepeater: false,
  radioEdit: false,
  radioEditingId: null,
  radarEditingId: null,
  showRadioGap: false,
  radioGapTerrain: false,
  radioProbe: null,
  terrainRings: {},
  showTerrain: false,
  terrainBusy: false,
  radarSites: loadRadar(),
  showRadar: false,
  showRadarGap: false,
  showWindClutter: false,
  radarTerrainRings: {},
  showRadarTerrain: false,
  radarSeaOnly: loadRadarSeaOnly(),
  radarTerrainBusy: false,
  lookouts: loadLookouts(),
  lookoutTrash: [],
  showLookout: false,
  lookoutRings: {},
  showLookoutTerrain: false,
  lookoutBusy: false,
  irStations: loadIrStations(),
  irTrash: [],
  irSettings: loadIrSettings(),
  showIr: false,
  irBusy: false,
  irProgress: '',
  irError: null,
  irCoverage: null,
  irManual: loadManual(),
  irDraw: null,
  irTab: 'stations',
  peekIds: loadPeekIds(),
  gpImportText: null,
  secureHasLock: isSecureLockSet(),
  secureUnlocked: false,
  securePromptOpen: false,
  statusMessage: '',

  setMode: (mode) =>
    set(() => ({
      mode,
      // 切模式時清掉上一個模式殘留的結果與框選，避免圖層疊加打架。
      detections: null,
      selecting: false,
      selectedBBox: null,
      aiStatus: 'idle',
      aiError: null,
      // 離開搜救/AIS 時清掉其狀態
      manOverboard: null,
      rescueEnv: null,
      driftPoints: [],
      sourcePoints: [],
      rescueStatus: 'idle',
      scrubHours: 0,
      driftLeeway: 0.014,
      driftTargetId: 'piw',
      driftMode: 'forward',
      incidentTime: Date.now(),
      rescueSeries: null,
      showProbability: false,
      mcSummary: null,
      showSearchPattern: false,
      trackSpacingNm: 1,
      // 注意：vessels 不清空——保留最後已知 AIS，供光學亮點掃描做「無AIS=可疑」比對。
      brightSpots: [],
      compare: null,
      // 離開軌道模式就停掉 ISS 輪詢，別在背景一直吃網路。
      showIss: false,
      issFix: null,
      issTrail: [],
      satPass: null,
      cwaTide: null,
      cwaSeaAreas: null,
      animPlaying: false,
      animTimes: [],
      animEpoch: 0,
      seaStateRange: null,
      tyScrubHours: 0,
      statusMessage: MODE_HINT[mode],
    })),

  setMaxCloudCover: (v) => set({ maxCloudCover: v }),
  setObservationDate: (d) => {
    // 日期是全域的「要看哪一天」。前後對照的兩側跟著平移，保持原本的間隔——
    // 本來是「比 7 天前」，換個日期後仍然是「比 7 天前」，不會變成亂掉的兩個日期。
    const cmp = get().compare
    if (!cmp) {
      set({ observationDate: d })
      return
    }
    const prev = Date.parse(`${get().observationDate}T00:00:00Z`)
    const shift = (side: { src: ImagerySourceId; date: string }) => {
      const gap = Math.round((prev - Date.parse(`${side.date}T00:00:00Z`)) / 86400000)
      return Number.isFinite(gap) ? { ...side, date: daysEarlier(d, gap) } : side
    }
    set({ observationDate: d, compare: { left: shift(cmp.left), right: shift(cmp.right) } })
  },
  setOpticalSource: (s: OpticalSource) => {
    // 反向連動（見 setBaseLayer）。
    const base = baseForOptical(s)
    if (base) {
      try {
        localStorage.setItem(BASE_KEY, base)
      } catch {
        /* ignore */
      }
    }
    set(base ? { opticalSource: s, baseLayer: base } : { opticalSource: s })
  },
  setCompare: (c) => set({ compare: c }),
  bumpConfigRev: () => set({ configRev: get().configRev + 1 }),
  setShowIss: (v) => set({ showIss: v, ...(v ? {} : { issFix: null, issTrail: [] }) }),
  setSatPass: (p) => set({ satPass: p }),
  setSettingsOpen: (v) => set({ settingsOpen: v }),
  requestQuickScan: () => set((st) => ({ quickScanTick: st.quickScanTick + 1 })),
  setSheetSnap: (v) => set({ sheetSnap: v }),
  setIssFix: (f, maxTrail) => {
    const trail = [...get().issTrail, { lat: f.lat, lng: f.lng, at: f.at }]
    // 跨換日線時經度會從 +180 跳到 -180，直接連起來會在地圖上拉一條橫貫全圖的
    // 假線。偵測到大跳躍就把航跡重新開始，寧可斷掉也不要畫錯。
    const prev = trail[trail.length - 2]
    const wrapped = prev && Math.abs(prev.lng - f.lng) > 180
    set({
      issFix: f,
      issTrail: wrapped ? [{ lat: f.lat, lng: f.lng, at: f.at }] : trail.slice(-maxTrail),
    })
  },
  setOpticalRadar: (v) => set({ opticalRadar: v }),
  bumpScan: () => set((st) => ({ scanTick: st.scanTick + 1 })),
  setScanSensitivity: (v) => set({ scanSensitivity: v }),
  setBrightSpots: (s) => set({ brightSpots: s, scanDoneTick: get().scanDoneTick + 1 }),
  setDetections: (d) => set({ detections: d }),
  setAiStatus: (s, error = null) => set({ aiStatus: s, aiError: error }),
  setSelecting: (v) => set({ selecting: v }),
  setSelectedBBox: (b) => set({ selectedBBox: b }),
  setStatus: (msg) => set({ statusMessage: msg }),
  setManOverboard: (p) => set({ manOverboard: p }),
  setRescueResult: (env, points) => set({ rescueEnv: env, driftPoints: points }),
  setRescueStatus: (s) => set({ rescueStatus: s }),
  setVessels: (v) => set({ vessels: v }),
  setAisFresh: (usable, ageMs) => set({ aisUsable: usable, aisAgeMs: ageMs }),
  setAisDiag: (d) => set({ aisDiag: d }),
  setFocusMmsi: (mmsi) => set({ focusMmsi: mmsi }),
  setGlobeAsk: (why) => set({ globeAsk: why }),
  requestAisKeyTest: () => set((st) => ({ aisKeyTestTick: st.aisKeyTestTick + 1 })),
  setAisKeyTest: (r) => set({ aisKeyTest: r }),
  setShowBoatLights: (b) => set({ showBoatLights: b }),
  setShowRadarVessels: (b) => set({ showRadarVessels: b }),
  setSentinelCheck: (c) => set({ sentinelCheck: c }),
  setFeed: (id, state, text) => set((st) => ({ feeds: { ...st.feeds, [id]: { state, text, at: Date.now() } } })),
  recheckSentinel: () => set((st) => ({ sentinelCheckTick: st.sentinelCheckTick + 1 })),
  setOwnPosition: (p) => set({ ownPosition: p }),
  toggleTrackRecording: () =>
    set((st) => ({ trackRecording: !st.trackRecording, ownTrack: st.trackRecording ? st.ownTrack : [] })),
  pushTrackPoint: (p) =>
    set((st) => {
      const last = st.ownTrack[st.ownTrack.length - 1]
      // 去抖：距上一點 <15m 不記，避免原地漂移塞爆
      if (last) {
        const dLat = (p.lat - last.lat) * 111000
        const dLng = (p.lng - last.lng) * 111000 * Math.cos(last.lat * 0.0174533)
        if (Math.hypot(dLat, dLng) < 15) return {}
      }
      return { ownTrack: [...st.ownTrack, p] }
    }),
  clearTrack: () => set({ ownTrack: [] }),
  setFlyTo: (t) => set({ flyToTarget: t }),
  fitPoints: (pts) => set({ fitPointsTarget: pts }),
  gotoCoord: (lat, lng, zoom) =>
    set((st) => {
      const coordHistory = pushHistory(st.coordHistory, lat, lng, Date.now())
      persistHistory(coordHistory)
      return { flyToTarget: { lat, lng, zoom: zoom ?? 12 }, coordHistory }
    }),
  // 搜尋預覽：只飛過去＋放暫時標記，不寫歷史、不存檔（離開即消失）。
  previewCoord: (lat, lng, label, zoom) =>
    set({
      flyToTarget: { lat, lng, zoom: zoom ?? 14 },
      searchMarker: { lat, lng, label: label?.trim() || `${lat.toFixed(5)}, ${lng.toFixed(5)}` },
    }),
  clearSearchMarker: () => set({ searchMarker: null }),
  addSavedCoord: (c) =>
    set((st) => {
      const now = Date.now()
      const item: SavedCoord = {
        id: newId(now),
        lat: c.lat,
        lng: c.lng,
        label: c.label?.trim() || defaultLabel(st.savedCoords.length + 1),
        favorite: c.favorite ?? false,
        pinned: c.pinned ?? false,
        createdAt: now,
      }
      const savedCoords = [item, ...st.savedCoords]
      persistSaved(savedCoords)
      return { savedCoords }
    }),
  updateSavedCoord: (id, patch) =>
    set((st) => {
      const savedCoords = st.savedCoords.map((c) => (c.id === id ? { ...c, ...patch } : c))
      persistSaved(savedCoords)
      return { savedCoords }
    }),
  removeSavedCoord: (id) =>
    set((st) => {
      const savedCoords = st.savedCoords.filter((c) => c.id !== id)
      persistSaved(savedCoords)
      return { savedCoords }
    }),
  clearHistory: () =>
    set(() => {
      persistHistory([])
      return { coordHistory: [] }
    }),
  toggleMeasure: () =>
    set((st) => ({ measuring: !st.measuring, measurePoints: st.measuring ? st.measurePoints : [] })),
  addMeasurePoint: (p) => set((st) => ({ measurePoints: [...st.measurePoints, p] })),
  updateMeasurePoint: (i, p) =>
    set((st) => ({ measurePoints: st.measurePoints.map((q, idx) => (idx === i ? p : q)) })),
  popMeasurePoint: () => set((st) => ({ measurePoints: st.measurePoints.slice(0, -1) })),
  clearMeasure: () => set({ measurePoints: [] }),
  setRangeCenter: (p) => set({ rangeCenter: p }),
  setInterceptSolution: (s) => set({ interceptSolution: s }),
  setTargetPrefill: (p) => set({ targetPrefill: p }),
  setOpenTool: (id) => set({ openTool: id }),
  setUiScale: (v) => {
    persistUiScale(v)
    applyUiScale(v)
    set({ uiScale: v })
  },
  setDistUnit: (v) => {
    persistDistUnit(v)
    set({ distUnit: v })
  },
  setMwPath: (v) => set({ mwPath: v }),
  setBaseLayer: (id) => {
    try {
      localStorage.setItem(BASE_KEY, id)
    } catch {
      /* ignore */
    }
    // 底圖與光學影像來源指的是同一批衛星影像，有對應的就一起換，
    // 免得「選了衛星底圖，切到光學模式卻還是另一種影像」。
    const optical = opticalForBase(id)
    set(optical ? { baseLayer: id, opticalSource: optical } : { baseLayer: id })
  },
  setShowTerritorial: (v) => set({ showTerritorial: v }),
  setShowWind: (v) => set({ showWind: v }),
  setShowWindFarms: (v) => set({ showWindFarms: v }),
  setShowMedianLine: (v) => set({ showMedianLine: v }),
  setShowPorts: (v) => set({ showPorts: v }),
  setShowRainRadar: (v) => set({ showRainRadar: v }),
  setShowAircraft: (v) => set({ showAircraft: v }),
  setShowGnss: (v) => set({ showGnss: v }),
  setShowDroneZones: (v) => set({ showDroneZones: v }),
  setDroneTarget: (p) => set({ droneTarget: p }),
  setShowVisibility: (v) => set({ showVisibility: v }),
  setShowRestricted: (v) => set({ showRestricted: v }),
  setShowEnforceLine: (v) => set({ showEnforceLine: v }),
  setShowSeamark: (v) => set({ showSeamark: v }),
  setShowFairway: (v) => set({ showFairway: v }),
  setShowCable: (v) => set({ showCable: v }),
  setShowShoal: (v) => set({ showShoal: v }),
  setShowRepeater: (v) => set({ showRepeater: v }),
  clearAllOverlays: () =>
    set({
      showTerritorial: false,
      showWind: false,
      showWindFarms: false,
      showMedianLine: false,
      showPorts: false,
      showRainRadar: false,
      showAircraft: false,
      showGnss: false,
      showDroneZones: false,
      showVisibility: false,
      showRestricted: false,
      showEnforceLine: false,
      showSeamark: false,
      showFairway: false,
      showCable: false,
      showShoal: false,
      showRadar: false,
      showRepeater: false,
      showLookout: false,
      showIr: false,
      compare: null,
    }),
  addRepeater: (r) => {
    const item: Repeater = { ...r, id: newRepeaterId() }
    const repeaters = [...get().repeaters, item]
    persistRepeaters(repeaters)
    set({ repeaters, showRepeater: true })
  },
  updateRepeater: (id, patch) => {
    const st = get()
    const repeaters = st.repeaters.map((r) => (r.id === id ? { ...r, ...patch } : r))
    persistRepeaters(repeaters)
    // 位置變了→原地形視域多邊形已失準，丟掉該站的舊 ring（避免顯示在舊位置）
    if (patch.lat !== undefined || patch.lng !== undefined) {
      const terrainRings = { ...st.terrainRings }
      delete terrainRings[id]
      set({ repeaters, terrainRings })
    } else {
      set({ repeaters })
    }
  },
  removeRepeater: (id) => {
    const st = get()
    const gone = st.repeaters.find((r) => r.id === id)
    const repeaters = st.repeaters.filter((r) => r.id !== id)
    persistRepeaters(repeaters)
    // 推進回收桶（最新在前，最多 20 筆），可還原防誤刪
    const radioTrash = gone ? [gone, ...st.radioTrash].slice(0, 20) : st.radioTrash
    set({ repeaters, radioTrash })
  },
  restoreRepeater: (id) => {
    const st = get()
    const back = st.radioTrash.find((r) => r.id === id)
    if (!back) return
    const repeaters = [...st.repeaters, back]
    persistRepeaters(repeaters)
    set({ repeaters, radioTrash: st.radioTrash.filter((r) => r.id !== id), showRepeater: true })
  },
  clearRadioTrash: () => set({ radioTrash: [] }),
  importRepeaters: (incoming) => {
    const st = get()
    const added: Repeater[] = incoming.map((r) => ({ ...r, id: newRepeaterId() }))
    const repeaters = [...st.repeaters, ...added]
    persistRepeaters(repeaters)
    set({ repeaters, showRepeater: true })
  },
  setRadioProbe: (p) => set({ radioProbe: p, showRepeater: true }),
  setRadioEdit: (v) => set({ radioEdit: v }),
  setRadioEditingId: (id) => set({ radioEditingId: id }),
  setRadarEditingId: (id) => set({ radarEditingId: id }),
  setShowRadioGap: (v) => set({ showRadioGap: v }),
  setRadioGapTerrain: (v) => set({ radioGapTerrain: v }),
  setShowTerrain: (v) => set({ showTerrain: v }),
  setTerrainBusy: (v) => set({ terrainBusy: v }),
  setTerrainRing: (id, ring) => set((st) => ({ terrainRings: { ...st.terrainRings, [id]: ring } })),
  clearTerrain: () => set({ terrainRings: {}, showTerrain: false }),
  setShowRadar: (v) => set({ showRadar: v }),
  setShowRadarGap: (v) => set({ showRadarGap: v }),
  setShowWindClutter: (v) => set({ showWindClutter: v }),
  setShowRadarTerrain: (v) => set({ showRadarTerrain: v }),
  setRadarSeaOnly: (v) => {
    persistRadarSeaOnly(v)
    set({ radarSeaOnly: v })
  },
  setRadarTerrainBusy: (v) => set({ radarTerrainBusy: v }),
  setRadarTerrainRing: (id, ring) => set((st) => ({ radarTerrainRings: { ...st.radarTerrainRings, [id]: ring } })),
  clearRadarTerrain: () => set({ radarTerrainRings: {}, showRadarTerrain: false }),
  setSecureHasLock: (v) => set({ secureHasLock: v }),
  setSecureUnlocked: (v) => set({ secureUnlocked: v }),
  setSecurePromptOpen: (v) => set({ securePromptOpen: v }),
  addRadarSite: (s) => {
    const site: RadarSite = { ...s, id: newRadarId() }
    const radarSites = [...get().radarSites, site]
    persistRadar(radarSites)
    set({ radarSites, showRadar: true })
  },
  updateRadarSite: (id, patch) => {
    const radarSites = get().radarSites.map((r) => (r.id === id ? { ...r, ...patch } : r))
    persistRadar(radarSites)
    set({ radarSites })
  },
  removeRadarSite: (id) => {
    const radarSites = get().radarSites.filter((r) => r.id !== id)
    persistRadar(radarSites)
    set({ radarSites })
  },
  setShowLookout: (v) => set({ showLookout: v }),
  addLookout: (l) => {
    const item: Lookout = { ...l, id: newLookoutId() }
    const lookouts = [...get().lookouts, item]
    persistLookouts(lookouts)
    set({ lookouts, showLookout: true })
  },
  removeLookout: (id) => {
    const st = get()
    const gone = st.lookouts.find((l) => l.id === id)
    const lookouts = st.lookouts.filter((l) => l.id !== id)
    persistLookouts(lookouts)
    // 連同該哨視域多邊形一起移除；推進回收桶可還原
    const lookoutRings = { ...st.lookoutRings }
    delete lookoutRings[id]
    const lookoutTrash = gone ? [gone, ...st.lookoutTrash].slice(0, 20) : st.lookoutTrash
    set({ lookouts, lookoutRings, lookoutTrash })
  },
  restoreLookout: (id) => {
    const st = get()
    const back = st.lookoutTrash.find((l) => l.id === id)
    if (!back) return
    const lookouts = [...st.lookouts, back]
    persistLookouts(lookouts)
    set({ lookouts, lookoutTrash: st.lookoutTrash.filter((l) => l.id !== id), showLookout: true })
  },
  clearLookoutTrash: () => set({ lookoutTrash: [] }),
  importLookouts: (incoming) => {
    const st = get()
    const added: Lookout[] = incoming.map((l) => ({ ...l, id: newLookoutId() }))
    const lookouts = [...st.lookouts, ...added]
    persistLookouts(lookouts)
    set({ lookouts, showLookout: true })
  },
  setShowLookoutTerrain: (v) => set({ showLookoutTerrain: v }),
  setLookoutBusy: (v) => set({ lookoutBusy: v }),
  setLookoutRing: (id, ring) => set((st) => ({ lookoutRings: { ...st.lookoutRings, [id]: ring } })),
  clearLookoutTerrain: () => set({ lookoutRings: {}, showLookoutTerrain: false }),
  setShowIr: (v) => set({ showIr: v }),
  addIrStation: (s) => {
    const item = normalizeIrStation({ ...s, id: newIrId() })
    const irStations = [...get().irStations, item]
    persistIrStations(irStations)
    set({ irStations, showIr: true })
  },
  updateIrStation: (id, patch) => {
    const irStations = get().irStations.map((s) => (s.id === id ? normalizeIrStation({ ...s, ...patch, id }) : s))
    persistIrStations(irStations)
    set({ irStations })
  },
  removeIrStation: (id) => {
    const st = get()
    const gone = st.irStations.find((s) => s.id === id)
    const irStations = st.irStations.filter((s) => s.id !== id)
    persistIrStations(irStations)
    set({ irStations, irTrash: gone ? [gone, ...st.irTrash].slice(0, 20) : st.irTrash })
  },
  restoreIrStation: (id) => {
    const st = get()
    const back = st.irTrash.find((s) => s.id === id)
    if (!back) return
    const irStations = [...st.irStations, back]
    persistIrStations(irStations)
    set({ irStations, irTrash: st.irTrash.filter((s) => s.id !== id), showIr: true })
  },
  clearIrTrash: () => set({ irTrash: [] }),
  importIrStations: (incoming) => {
    const added = incoming.map((s) => normalizeIrStation({ ...s, id: newIrId() }))
    const irStations = [...get().irStations, ...added]
    persistIrStations(irStations)
    set({ irStations, showIr: true })
  },
  setIrSettings: (patch) => {
    const irSettings = normalizeIrSettings({ ...get().irSettings, ...patch })
    persistIrSettings(irSettings)
    set({ irSettings })
  },
  setIrBusy: (v) => set({ irBusy: v }),
  setIrProgress: (t) => set({ irProgress: t }),
  setIrError: (e) => set({ irError: e }),
  setPeekIds: (ids) => {
    persistPeekIds(ids)
    set({ peekIds: ids })
  },
  // 設定面板不歸 openTool 管：從設定的「匯入還原」轉過來時要一起關，不然兩層疊著、關掉匯入又露出設定
  openGalepostImport: (text) => set({ gpImportText: text, openTool: 'gpimport', settingsOpen: false }),
  clearGpImportText: () => set({ gpImportText: null }),
  importRadarSites: (incoming) => {
    const added: RadarSite[] = incoming.map((s) => ({ ...s, id: newRadarId() }))
    const radarSites = [...get().radarSites, ...added]
    persistRadar(radarSites)
    set({ radarSites, showRadar: true })
  },
  replaceRadarSites: (radarSites) => {
    persistRadar(radarSites)
    set({ radarSites })
  },
  replaceIrStations: (irStations) => {
    persistIrStations(irStations)
    set({ irStations })
  },
  addIrManual: (m) => {
    const item = normalizeManual(m)
    if (!item) return false
    const irManual = [...get().irManual, item]
    persistManual(irManual)
    set({ irManual, showIr: true })
    return true
  },
  removeIrManual: (id) => {
    const irManual = get().irManual.filter((m) => m.id !== id)
    persistManual(irManual)
    set({ irManual })
  },
  setIrDraw: (d) => set({ irDraw: d }),
  addIrDrawPoint: (p) => {
    const d = get().irDraw
    if (d && d.pts.length < 200) set({ irDraw: { ...d, pts: [...d.pts, p] } })
  },
  undoIrDrawPoint: () => {
    const d = get().irDraw
    if (d) set({ irDraw: { ...d, pts: d.pts.slice(0, -1) } })
  },
  setIrTab: (t) => set({ irTab: t }),
  setIrCoverage: (c) => {
    // 舊圖的網址要放掉，不然每算一次就多佔幾 MB 記憶體
    const old = get().irCoverage
    if (old && old.imageUrl !== c?.imageUrl) URL.revokeObjectURL(old.imageUrl)
    set({ irCoverage: c })
  },
  setSeaStateField: (f) => set({ seaStateField: f }),
  setSeaStateRange: (r) => set({ seaStateRange: r }),
  setCwaTide: (t) => set({ cwaTide: t }),
  setCwaAlerts: (a) => set({ cwaAlerts: a }),
  setCwaSeaAreas: (s) => set({ cwaSeaAreas: s }),
  setActiveTyphoon: (t) => set({ activeTyphoon: t }),
  setActiveTyphoons: (list) => set({ activeTyphoons: list }),
  setTyScrubHours: (h) => set({ tyScrubHours: h }),
  setAnimEpoch: (e) => set({ animEpoch: e }),
  setAnimPlaying: (v) => set({ animPlaying: v }),
  setAnimTimes: (t) => set({ animTimes: t }),
  setScrubHours: (h) => set({ scrubHours: h }),
  setDriftTarget: (id, leeway) => set({ driftTargetId: id, driftLeeway: leeway }),
  setDriftPoints: (points) => set({ driftPoints: points }),
  setSourcePoints: (points) => set({ sourcePoints: points }),
  setDriftMode: (m) => set({ driftMode: m }),
  setIncidentTime: (t) => set({ incidentTime: t }),
  setRescueSeries: (s) => set({ rescueSeries: s }),
  setShowProbability: (v) => set({ showProbability: v }),
  setMcSummary: (s) => set({ mcSummary: s }),
  setShowSearchPattern: (v) => set({ showSearchPattern: v }),
  setTrackSpacingNm: (nm) => set({ trackSpacingNm: nm }),
  addPoiGroup: (g) => {
    const id = newId(Date.now())
    set((st) => {
      const poiGroups = [...st.poiGroups, { id, name: g.name.trim() || '新群組', icon: g.icon, color: g.color, visible: true }]
      persistGroups(poiGroups)
      return { poiGroups }
    })
    return id
  },
  updatePoiGroup: (id, patch) =>
    set((st) => {
      const poiGroups = st.poiGroups.map((g) => (g.id === id ? { ...g, ...patch } : g))
      persistGroups(poiGroups)
      return { poiGroups }
    }),
  removePoiGroup: (id) =>
    set((st) => {
      const poiGroups = st.poiGroups.filter((g) => g.id !== id)
      const poiPoints = st.poiPoints.filter((p) => p.groupId !== id) // 連同群組內點位一起刪
      persistGroups(poiGroups)
      persistPoints(poiPoints)
      return { poiGroups, poiPoints }
    }),
  addPoiPoint: (p) =>
    set((st) => {
      const now = Date.now()
      const item: PoiPoint = {
        id: newId(now),
        groupId: p.groupId,
        label: p.label.trim() || '未命名點位',
        lat: p.lat,
        lng: p.lng,
        note: p.note?.trim() || undefined,
        elevM: p.elevM,
        createdAt: now,
      }
      const poiPoints = [item, ...st.poiPoints]
      persistPoints(poiPoints)
      return { poiPoints }
    }),
  updatePoiPoint: (id, patch) =>
    set((st) => {
      const poiPoints = st.poiPoints.map((p) => (p.id === id ? { ...p, ...patch } : p))
      persistPoints(poiPoints)
      return { poiPoints }
    }),
  removePoiPoint: (id) =>
    set((st) => {
      const poiPoints = st.poiPoints.filter((p) => p.id !== id)
      persistPoints(poiPoints)
      return { poiPoints }
    }),
  setPoiHidden: (v) => {
    persistHidden(v)
    set({ poiHidden: v })
  },
  setMapView: (v) => set({ mapView: v }),
}))

function defaultLabel(n: number): string {
  return `座標 ${n}`
}

// 底圖的儲存鍵。改版（v2）換了一批樣式 id，舊鍵只在第一次開啟時讀來轉換，
// 見 lib/basemaps.ts 的 resolveStoredBase。
const BASE_KEY = 'argus.baseLayer.v2'
const BASE_KEY_LEGACY = 'argus.baseLayer.v1'

// 切模式時跳出的提示。模式名稱已經在抽屜標題列上了，這裡只講「下一步要做什麼」；
// 沒有下一步的就不出聲——每切一次就跳一行重複標題的字，只是噪音。
const MODE_HINT: Record<TacticalMode, string> = {
  basic: '',
  orbit: '',
  sar: '在地圖上框選一塊海域，開始 AI 辨識',
  optical: '',
  ais: '',
  rescue: '點地圖標記落海點，開始計算漂流',
  seastate: '',
  envanim: '',
  typhoon: '',
}
