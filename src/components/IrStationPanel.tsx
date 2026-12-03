import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useTacticalStore } from '../store/tacticalStore'
import { looksLikeGalepost } from '../lib/galepostImport'
import {
  IR_LENSES,
  IR_TARGETS,
  IR_WEATHER,
  IR_CONTRAST,
  IR_OBSTACLE_KM,
  IR_OPACITY,
  MAX_BLIND_SECTORS,
  irTarget,
  irWeather,
  irContrast,
  stationRanges,
  overRangeLenses,
  withRangeAll,
  IR_MAX_RANGE_M,
  nearBlindRadiusM,
  horizonM,
  irKFactor,
  waveMaskStartM,
  crossoverWindows,
  sunGlare,
  exportIrJson,
  parseIrJson,
  type IrStation,
  type IrBand,
  type ManualDri,
} from '../lib/irStation'
import { RADAR_PROP_MODES } from '../lib/radar'
import { irInputsKey } from '../lib/irCompute'
import { fetchIrWeatherNow, fetchSeaNow } from '../lib/irWeather'
import { CLASS_INFO, CLS, N_CLS, coverageOutline, sensorDri } from '../lib/viewshed'
import { MANUAL_KINDS, manualKind, type ManualKind } from '../lib/irManual'
import { coverageKml } from '../lib/irExport'
import { formatDist } from '../lib/units'
import { saveOrShareText, saveResultMsg } from '../lib/fileShare'
import { CoordField } from './CoordField'
import { runIrCoverage, stopIrCoverage, seaShares, redrawIrCoverage } from './irRunner'
import { CloseButton } from './CloseButton'
import { ImportStationsButton } from './ImportStationsButton'

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
const pct = (v: number) => `${v >= 0.095 ? Math.round(v * 100) : (v * 100).toFixed(1)}%`
const deg = (v: number) => `${Math.round(v)}°`

const PAN_WIDTHS = [
  { w: 360, label: '全周 360°（雲台）' },
  { w: 270, label: '270°' },
  { w: 180, label: '180°（左右各 90°）' },
  { w: 120, label: '120°' },
  { w: 90, label: '90°' },
  { w: 60, label: '60°' },
  { w: 30, label: '固定鏡頭 30°' },
]
const COMPASS = [
  { d: 0, label: '北 0°' },
  { d: 45, label: '東北 45°' },
  { d: 90, label: '東 90°' },
  { d: 135, label: '東南 135°' },
  { d: 180, label: '南 180°' },
  { d: 225, label: '西南 225°' },
  { d: 270, label: '西 270°' },
  { d: 315, label: '西北 315°' },
]
const DEPRESSIONS = [
  { d: 90, label: '90°（雲台可朝正下）' },
  { d: 60, label: '60°' },
  { d: 45, label: '45°' },
  { d: 30, label: '30°' },
  { d: 20, label: '20°' },
  { d: 15, label: '15°' },
  { d: 10, label: '10°' },
  { d: 5, label: '固定鏡頭 5°' },
]
const MASTS = [5, 10, 20, 30, 50]
const WAVES = [0, 0.5, 1, 1.5, 2, 3]

type RUnit = 'm' | 'km' | 'nm'
const UNIT_M: Record<RUnit, number> = { m: 1, km: 1000, nm: 1852 }
const UNIT_LABEL: Record<RUnit, string> = { m: '公尺', km: '公里', nm: '浬' }

const inputCls = 'min-h-[2.5rem] w-full rounded-lg border border-slate-600 bg-slate-800 px-2.5 text-sm text-slate-100'
const btnCls = 'min-h-[2.5rem] rounded-lg border px-3 text-sm font-semibold active:scale-95 disabled:opacity-50'

/** 偵測距離超過地圖上限時講清楚「只畫到這裡」，不讓使用者對著比較小的圈以為算錯。 */
function OverRangeNote({ lenses, cap, who }: { lenses: ('thermal' | 'visible')[]; cap: string; who?: string }) {
  if (!lenses.length) return null
  const names = lenses.map((l) => (l === 'thermal' ? '熱像' : '可見光')).join('、')
  return (
    <div className="text-amber-300">
      ⚠ {who ? `${who}：` : ''}
      {names}超過 {cap}，地圖只畫到 {cap}（再遠手機算不動）。
    </div>
  )
}

/**
 * 📏 一次設定全部站台的偵測距離。匯入的站都是預設規格，不用一站一站改。
 * 先按一次、再按「確定套用」才改（不用系統對話框）；各站之後還可以自己編輯。
 */
function IrRangeAll({ stations, capText }: { stations: IrStation[]; capText: string }) {
  const replaceIrStations = useTacticalStore((s) => s.replaceIrStations)
  const setStatus = useTacticalStore((s) => s.setStatus)
  const [t, setT] = useState('')
  const [v, setV] = useState('')
  const [u, setU] = useState<RUnit>('km')
  const [ask, setAsk] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const pos = (x: string) => {
    const n = Number(x)
    return x.trim() !== '' && Number.isFinite(n) && n > 0 ? n * UNIT_M[u] : undefined
  }
  const thermalM = pos(t)
  const visibleM = pos(v)
  const what = [thermalM ? `熱像偵測 ${t} ${UNIT_LABEL[u]}` : '', visibleM ? `可見光偵測 ${v} ${UNIT_LABEL[u]}` : ''].filter(Boolean).join('、')
  const edit = (f: (x: string) => void) => (e: { target: { value: string } }) => {
    f(e.target.value)
    setAsk(false)
    setNote(null)
  }
  const apply = () => {
    if (!what) return
    replaceIrStations(withRangeAll(stations, { thermalM, visibleM }))
    setAsk(false)
    setNote(`已把 ${stations.length} 站改成${what}。辨認、識別照偵測的 1/4、1/8 推，要細調再一站一站編輯；改完記得重新計算。`)
    setStatus(`🌡️ 已把 ${stations.length} 座紅外線站台改成${what}`)
  }
  return (
    <details className="rounded-lg border border-slate-700 bg-slate-900/40 px-3 py-2 text-xs text-slate-300">
      <summary className="min-h-[2rem] cursor-pointer text-sm text-slate-200">📏 一次設定全部站台的距離（{stations.length} 站）</summary>
      <div className="mt-2 flex flex-col gap-2">
        <div className="grid grid-cols-[1fr_1fr_5.5rem] gap-1.5">
          <Row label="熱像偵測">
            <input type="number" inputMode="decimal" value={t} onChange={edit(setT)} placeholder="例：3" aria-label="全部站台的熱像偵測距離" className={inputCls} />
          </Row>
          <Row label="可見光偵測">
            <input type="number" inputMode="decimal" value={v} onChange={edit(setV)} placeholder="沒有就空著" aria-label="全部站台的可見光偵測距離" className={inputCls} />
          </Row>
          <Row label="單位">
            <select value={u} onChange={edit((x) => setU(x as RUnit))} aria-label="距離單位" className={inputCls}>
              {(['m', 'km', 'nm'] as RUnit[]).map((x) => (
                <option key={x} value={x}>
                  {UNIT_LABEL[x]}
                </option>
              ))}
            </select>
          </Row>
        </div>
        <OverRangeNote lenses={overRangeLenses({ thermal: { d: thermalM ?? 0 }, visible: visibleM ? { d: visibleM } : null })} cap={capText} />
        {!ask ? (
          <button onClick={() => setAsk(true)} disabled={!what} className={`${btnCls} border-orange-400/70 text-orange-200`}>
            套用到全部 {stations.length} 站
          </button>
        ) : (
          <div className="flex flex-col gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/10 p-2">
            <span className="text-amber-200">確定把 {stations.length} 站都改成{what}？各站自己填過的距離會被蓋掉。</span>
            <div className="flex gap-1.5">
              <button onClick={apply} className={`${btnCls} flex-1 border-amber-400 bg-amber-400/15 text-amber-200`}>
                確定套用
              </button>
              <button onClick={() => setAsk(false)} className={`${btnCls} border-slate-600 text-slate-300`}>
                取消
              </button>
            </div>
          </div>
        )}
        {note && <p className="leading-relaxed text-emerald-300">✅ {note}</p>}
      </div>
    </details>
  )
}

function Row({ label, children, note }: { label: string; children: ReactNode; note?: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-xs text-slate-300">{label}</span>
      {children}
      {note && <span className="text-[0.6875rem] leading-snug text-slate-400">{note}</span>}
    </label>
  )
}

interface SectorDraft {
  from: string
  to: string
  fromM: string
}

interface Draft {
  name: string
  pos: 'coord' | 'center' | 'gps'
  lat: string
  lng: string
  mastM: number
  lensId: string
  focalMm: number
  pitchUm: number
  band: IrBand
  sheetM: number
  panWidthDeg: number
  panCenterDeg: number
  maxDepressionDeg: number
  thermalMode: 'spec' | 'manual'
  tD: string
  tR: string
  tI: string
  hasVis: boolean
  vD: string
  vR: string
  vI: string
  rUnit: RUnit
  sectors: SectorDraft[]
}

const EMPTY: Draft = {
  name: '',
  pos: 'center',
  lat: '',
  lng: '',
  mastM: 20,
  lensId: 'f100',
  focalMm: 100,
  pitchUm: 12,
  band: 'lwir',
  sheetM: 3000,
  panWidthDeg: 360,
  panCenterDeg: 270,
  maxDepressionDeg: 90,
  thermalMode: 'spec',
  tD: '',
  tR: '',
  tI: '',
  hasVis: false,
  vD: '',
  vR: '',
  vI: '',
  rUnit: 'm',
  sectors: [],
}

const numStr = (v: number | undefined) => (v === undefined ? '' : String(Math.round(v * 100) / 100))
const posNum = (v: string): number | undefined => {
  const x = parseFloat(v)
  return Number.isFinite(x) && x > 0 ? x : undefined
}

function draftOf(s: IrStation): Draft {
  return {
    ...EMPTY,
    name: s.name,
    pos: 'coord',
    lat: String(s.lat),
    lng: String(s.lng),
    mastM: s.mastM,
    lensId: s.lensId,
    focalMm: s.focalMm,
    pitchUm: s.pitchUm,
    band: s.band,
    sheetM: s.sheetHumanDetectM ?? 3000,
    panWidthDeg: s.panWidthDeg,
    panCenterDeg: s.panCenterDeg,
    maxDepressionDeg: s.maxDepressionDeg,
    thermalMode: s.thermalMode === 'manual' ? 'manual' : 'spec',
    tD: numStr(s.thermalManual?.d),
    tR: numStr(s.thermalManual?.r),
    tI: numStr(s.thermalManual?.i),
    hasVis: !!s.visibleManual,
    vD: numStr(s.visibleManual?.d),
    vR: numStr(s.visibleManual?.r),
    vI: numStr(s.visibleManual?.i),
    rUnit: 'm',
    sectors: (s.blindSectors ?? []).map((b) => ({ from: String(b.fromDeg), to: String(b.toDeg), fromM: String(b.fromM) })),
  }
}

/** 偵測／辨認／識別三格＋單位。只有偵測必填。 */
function DriFields({
  title,
  d,
  r,
  i,
  unit,
  onChange,
  onUnit,
  note,
}: {
  title: string
  d: string
  r: string
  i: string
  unit: RUnit
  onChange: (p: { d?: string; r?: string; i?: string }) => void
  onUnit: (u: RUnit) => void
  note?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-slate-700/70 p-2">
      <div className="text-xs font-semibold text-slate-200">{title}</div>
      <div className="grid grid-cols-[1fr_auto] gap-1.5">
        <Row label="偵測（看得到有東西）">
          <input type="number" inputMode="decimal" value={d} onChange={(e) => onChange({ d: e.target.value })} placeholder="必填" className={inputCls} />
        </Row>
        <Row label="單位">
          <select value={unit} onChange={(e) => onUnit(e.target.value as RUnit)} className={`${inputCls} w-20`}>
            {(Object.keys(UNIT_LABEL) as RUnit[]).map((u) => (
              <option key={u} value={u}>
                {UNIT_LABEL[u]}
              </option>
            ))}
          </select>
        </Row>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <Row label="辨認（分得出人、船）">
          <input type="number" inputMode="decimal" value={r} onChange={(e) => onChange({ r: e.target.value })} placeholder="選填" className={inputCls} />
        </Row>
        <Row label="識別（看得出是誰）">
          <input type="number" inputMode="decimal" value={i} onChange={(e) => onChange({ i: e.target.value })} placeholder="選填" className={inputCls} />
        </Row>
      </div>
      {note && <span className="text-[0.6875rem] leading-snug text-slate-400">{note}</span>}
    </div>
  )
}

/**
 * 🌡️ 紅外線站台：熱像＋可見光兩個鏡頭的偵測／辨認／識別範圍，盲區畫成缺角或照原因上色，
 * 可以自己填距離、設遮蔽方位、在地圖上畫障礙物與盲區。面板沒開時不掛（不訂閱 store、不算東西）。
 */
export function IrStationPanel() {
  const open = useTacticalStore((s) => s.openTool === 'irstation')
  if (!open) return null
  return <IrStationPanelOpen />
}

function IrStationPanelOpen() {
  const stations = useTacticalStore((s) => s.irStations)
  const trash = useTacticalStore((s) => s.irTrash)
  const settings = useTacticalStore((s) => s.irSettings)
  const manual = useTacticalStore((s) => s.irManual)
  const busy = useTacticalStore((s) => s.irBusy)
  const progress = useTacticalStore((s) => s.irProgress)
  const error = useTacticalStore((s) => s.irError)
  const coverage = useTacticalStore((s) => s.irCoverage)
  const unit = useTacticalStore((s) => s.distUnit)
  const mapView = useTacticalStore((s) => s.mapView)
  const ownPosition = useTacticalStore((s) => s.ownPosition)
  const tab = useTacticalStore((s) => s.irTab)
  const setTab = useTacticalStore((s) => s.setIrTab)
  const addIrStation = useTacticalStore((s) => s.addIrStation)
  const updateIrStation = useTacticalStore((s) => s.updateIrStation)
  const removeIrStation = useTacticalStore((s) => s.removeIrStation)
  const restoreIrStation = useTacticalStore((s) => s.restoreIrStation)
  const clearIrTrash = useTacticalStore((s) => s.clearIrTrash)
  const importIrStations = useTacticalStore((s) => s.importIrStations)
  const setIrSettings = useTacticalStore((s) => s.setIrSettings)
  const removeIrManual = useTacticalStore((s) => s.removeIrManual)
  const setIrDraw = useTacticalStore((s) => s.setIrDraw)
  const setShowIr = useTacticalStore((s) => s.setShowIr)
  const setStatus = useTacticalStore((s) => s.setStatus)
  const openGalepostImport = useTacticalStore((s) => s.openGalepostImport)
  const setOpenTool = useTacticalStore((s) => s.setOpenTool)
  const setSheetSnap = useTacticalStore((s) => s.setSheetSnap)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [formMsg, setFormMsg] = useState('')
  const [fetchMsg, setFetchMsg] = useState('')
  const [fetching, setFetching] = useState(false)
  const [mk, setMk] = useState<{ kind: ManualKind; closed: boolean; heightM: number; name: string }>({ kind: 'building', closed: true, heightM: 10, name: '' })
  const fileRef = useRef<HTMLInputElement | null>(null)

  const target = irTarget(settings.targetId)
  const weather = irWeather(settings)
  const contrast = irContrast(settings.contrastId)
  const k = irKFactor(settings.propId)
  const stale = coverage ? coverage.key !== irInputsKey(stations, settings, manual) : false
  const km = (m: number) => formatDist(m / 1000, unit, m < 1852 ? 2 : 1)
  const anyVis = stations.some((s) => !s.off && s.visibleManual)
  const sensorLabel = settings.sensor === 'visible' ? '可見光' : settings.sensor === 'both' ? '熱像＋可見光' : '熱像'
  const capText = km(IR_MAX_RANGE_M)
  const overRange = stations
    .filter((s) => !s.off)
    .map((s) => ({ s, lenses: overRangeLenses(stationRanges(s, target, weather, contrast)) }))
    .filter((x) => x.lenses.length > 0)

  const set = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }))
  const toManual = (d: string, r: string, i: string): ManualDri | undefined => {
    const u = UNIT_M[draft.rUnit]
    const D = posNum(d)
    if (!D) return undefined
    const R = posNum(r)
    const I = posNum(i)
    return { d: D * u, r: R ? R * u : undefined, i: I ? I * u : undefined }
  }

  /** 表單 → 站台；不合法回錯誤訊息（講要改哪裡）。 */
  const draftStation = (): Omit<IrStation, 'id'> | string => {
    let lat: number
    let lng: number
    if (draft.pos === 'gps') {
      if (!ownPosition) return '還沒有 GPS 定位：改用「畫面中心」或手動座標'
      lat = ownPosition.lat
      lng = ownPosition.lng
    } else if (draft.pos === 'center') {
      lat = mapView.lat
      lng = mapView.lng
    } else {
      lat = parseFloat(draft.lat)
      lng = parseFloat(draft.lng)
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return '座標不對：緯度 −90～90、經度 −180～180'
    }
    const thermalManual = toManual(draft.tD, draft.tR, draft.tI)
    if (draft.thermalMode === 'manual' && !thermalManual) return '熱像選了「自己填距離」：偵測距離要填'
    const visibleManual = draft.hasVis ? toManual(draft.vD, draft.vR, draft.vI) : undefined
    if (draft.hasVis && !visibleManual) return '可見光鏡頭的偵測距離要填（沒有可見光鏡頭就把勾勾取消）'
    const sectors = []
    for (const [n, sec] of draft.sectors.entries()) {
      const from = parseFloat(sec.from)
      const to = parseFloat(sec.to)
      if (!Number.isFinite(from) || !Number.isFinite(to)) return `遮蔽方位第 ${n + 1} 組：「從」「到」的度數要填`
      sectors.push({ fromDeg: from, toDeg: to, fromM: Math.max(0, parseFloat(sec.fromM) || 0) })
    }
    const lens = IR_LENSES.find((l) => l.id === draft.lensId)
    return {
      name: draft.name.trim() || `紅外線站 ${stations.length + 1}`,
      lat,
      lng,
      mastM: Math.max(1, draft.mastM || 1),
      lensId: draft.lensId,
      focalMm: lens ? lens.focalMm : Math.max(1, draft.focalMm || 1),
      pitchUm: lens ? lens.pitchUm : Math.max(1, draft.pitchUm || 1),
      band: lens ? lens.band : draft.band,
      sheetHumanDetectM: draft.lensId === 'sheet' ? Math.max(50, draft.sheetM || 50) : undefined,
      panCenterDeg: draft.panCenterDeg,
      panWidthDeg: draft.panWidthDeg,
      maxDepressionDeg: draft.maxDepressionDeg,
      thermalMode: draft.thermalMode,
      thermalManual,
      visibleManual,
      blindSectors: sectors.length ? sectors : undefined,
    }
  }

  const preview = useMemo(() => {
    const lens = IR_LENSES.find((l) => l.id === draft.lensId)
    const u = UNIT_M[draft.rUnit]
    const man = (d: string, r: string, i: string): ManualDri | undefined => {
      const D = posNum(d)
      return D ? { d: D * u, r: posNum(r) ? posNum(r)! * u : undefined, i: posNum(i) ? posNum(i)! * u : undefined } : undefined
    }
    const s = {
      id: '',
      name: '',
      lat: 0,
      lng: 0,
      mastM: draft.mastM,
      lensId: draft.lensId,
      focalMm: lens ? lens.focalMm : draft.focalMm,
      pitchUm: lens ? lens.pitchUm : draft.pitchUm,
      band: lens ? lens.band : draft.band,
      sheetHumanDetectM: draft.sheetM,
      panCenterDeg: 0,
      panWidthDeg: 360,
      maxDepressionDeg: draft.maxDepressionDeg,
      thermalMode: draft.thermalMode,
      thermalManual: man(draft.tD, draft.tR, draft.tI),
      visibleManual: draft.hasVis ? man(draft.vD, draft.vR, draft.vI) : undefined,
    } as IrStation
    return stationRanges(s, target, weather, contrast)
  }, [draft, target, weather, contrast])

  const submit = () => {
    const s = draftStation()
    if (typeof s === 'string') {
      setFormMsg(s)
      return
    }
    setFormMsg('')
    if (editingId) {
      updateIrStation(editingId, s)
      setStatus(`🌡️ 已更新「${s.name}」；按「計算」更新涵蓋`)
    } else {
      addIrStation(s)
      setStatus(`🌡️ 已新增「${s.name}」；按「計算」看涵蓋與盲區`)
    }
    setEditingId(null)
    setDraft(EMPTY)
  }

  const fetchWeather = async () => {
    const p = stations.find((s) => !s.off) ?? { lat: mapView.lat, lng: mapView.lng }
    setFetching(true)
    setFetchMsg('')
    try {
      const w = await fetchIrWeatherNow(p.lat, p.lng)
      setIrSettings({ weatherId: 'live', live: w })
      const sea = await fetchSeaNow(p.lat, p.lng).catch(() => null)
      if (sea) setIrSettings({ waveM: Math.round(sea.waveM * 10) / 10, wavePeriodS: Math.round(sea.periodS) })
      setFetchMsg(`已抓到 ${hhmm(new Date(w.at))} 的天氣${sea ? `與海況（浪 ${sea.waveM.toFixed(1)} m、週期 ${Math.round(sea.periodS)} 秒）` : '（這裡抓不到海況，浪高請自己選）'}`)
    } catch (e) {
      setFetchMsg(`⚠ ${e instanceof Error ? e.message : '抓不到目前天氣'}`)
    } finally {
      setFetching(false)
    }
  }

  const exportBackup = async () => {
    if (!stations.length) return
    const r = await saveOrShareText(`argus-ir-${new Date().toISOString().slice(0, 10)}.json`, exportIrJson(stations), 'application/json')
    setStatus(saveResultMsg(r, `${stations.length} 座紅外線站台備份`))
  }
  const importBackup = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => {
      const text = String(reader.result || '')
      // 風哨的檔案（雷達、紅外線、中繼都在裡面）轉給「匯入風哨」照類別分，不回「格式不對」
      if (looksLikeGalepost(text)) return openGalepostImport(text)
      const parsed = parseIrJson(text)
      if (!parsed || !parsed.length) {
        setFormMsg('匯入失敗：檔案格式不對，或裡面沒有站台')
        return
      }
      importIrStations(parsed)
      setStatus(`🌡️ 已匯入 ${parsed.length} 座紅外線站台`)
    }
    reader.readAsText(file)
  }

  const exportKml = async () => {
    if (!coverage) return
    const kml = coverageKml(
      `紅外線涵蓋（${sensorLabel}、${target.label}）`,
      coverage.runs.map((r, n) => {
        const res = coverage.out.results[n]
        const dri = sensorDri(res, settings.sensor)
        return {
          name: r.station.name,
          lat: r.station.lat,
          lng: r.station.lng,
          outline: coverageOutline(res, dri, 720),
          note: dri ? `${sensorLabel}：偵測 ${km(dri.d)}、辨認 ${km(dri.r)}、識別 ${km(dri.i)}` : `這站沒有${sensorLabel}鏡頭`,
        }
      }),
      manual,
    )
    const r = await saveOrShareText(`argus-ir-${new Date().toISOString().slice(0, 10)}.kml`, kml, 'application/vnd.google-earth.kml+xml')
    setStatus(saveResultMsg(r, '紅外線涵蓋 KML'))
  }

  const startDraw = () => {
    setIrDraw({ kind: mk.kind, closed: mk.kind === 'blind' ? true : mk.closed, heightM: mk.kind === 'blind' ? 0 : mk.heightM, name: mk.name.trim(), pts: [] })
    setShowIr(true)
    setOpenTool(null)
    setSheetSnap('peek')
    setStatus(`✏️ 點地圖加點，畫${manualKind(mk.kind).label}；畫完按下面的「✓ 完成」`)
  }

  const close = () => setOpenTool(null)
  const showOnMap = () => {
    setOpenTool(null)
    setSheetSnap('peek')
  }
  const changeDisplay = (p: Parameters<typeof setIrSettings>[0]) => {
    setIrSettings(p)
    void redrawIrCoverage()
  }

  // ── 結果整理 ──
  const result = useMemo(() => {
    if (!coverage) return null
    const img = coverage.out.image
    // 只畫海上：統計也只算海面（陸地上看不看得到，對看外海沒意義）
    const counts = settings.seaOnly ? img.seaCounts : img.counts
    let total = 0
    for (let i = 1; i < N_CLS; i++) if (i !== CLS.OBST_SELF) total += counts[i]
    const vis = counts[CLS.VIS_I] + counts[CLS.VIS_R] + counts[CLS.VIS_D]
    const blind = []
    let blindSum = 0
    for (let i = 1; i < N_CLS; i++)
      if (CLASS_INFO[i].blind && counts[i] > 0) {
        blind.push({ i, share: counts[i] / total })
        blindSum += counts[i]
      }
    blind.sort((a, b) => b.share - a.share)
    return {
      areaKm2: (total * img.pxAreaM2) / 1e6,
      vis: total ? vis / total : 0,
      wave: total ? counts[CLS.WAVE] / total : 0,
      blindAll: total ? blindSum / total : 0,
      i: total ? counts[CLS.VIS_I] / total : 0,
      r: total ? counts[CLS.VIS_R] / total : 0,
      d: total ? counts[CLS.VIS_D] / total : 0,
      sea: settings.seaOnly ? null : seaShares(img.seaCounts),
      blind,
      empty: total === 0,
    }
  }, [coverage, settings.seaOnly])

  const advisories = useMemo(() => {
    const out: { tone: 'warn' | 'info'; text: string }[] = []
    const active = stations.filter((s) => !s.off)
    const ref = active[0]
    if (!ref) return out
    const now = new Date()
    const cw = crossoverWindows(now, ref.lat, ref.lng)
    if (cw.length)
      out.push({
        tone: 'info',
        text: `熱交越（目標跟背景一樣溫、熱像最難看）可能在今天 ${cw.map((w) => `${hhmm(w.start)}–${hhmm(w.end)}`).join('、')}：實際只有幾分鐘到幾十分鐘，陰天較長。這段時間請把「目標溫差」改成「溫差小」再算一次。`,
      })
    if (active.some((s) => s.visibleManual)) out.push({ tone: 'info', text: '可見光鏡頭晚上、濃霧時要有照明才看得到；夜間請把「看哪個鏡頭」切到熱像。' })
    for (const s of active) {
      for (const g of sunGlare(now, s.lat, s.lng, s.panCenterDeg, s.panWidthDeg)) {
        if (!g.hitsSector) continue
        out.push({
          tone: 'warn',
          text: `「${s.name}」${g.when} ${hhmm(g.start)}–${hhmm(g.end)} 太陽很低，方位 ${deg(g.fromAz)}→${deg(g.toAz)} 在鏡頭轉得到的範圍內：熱像儀不要直對太陽（可能燒傷感測器），可見光鏡頭會整片眩光。`,
        })
      }
      const nb = nearBlindRadiusM(s.mastM, target.heightM, s.maxDepressionDeg)
      if (nb > 5) out.push({ tone: 'info', text: `「${s.name}」腳下約 ${km(nb)} 內看不到（最多只能往下 ${s.maxDepressionDeg}°）：近處要靠別的鏡頭或巡邏。` })
    }
    const camAbove = ref.mastM
    const hz = horizonM(camAbove, target.heightM, k)
    out.push({ tone: 'info', text: `「${ref.name}」看${target.label}的地平線約 ${km(hz)}（鏡頭架高 ${ref.mastM} m、不含地面海拔）；再遠的海面目標會沉到地平線下。` })
    if (settings.waveM > 0) {
      const ws = waveMaskStartM(camAbove, target.heightM, settings.waveM, settings.wavePeriodS)
      out.push(
        ws === Infinity
          ? { tone: 'info', text: `浪高 ${settings.waveM} m 時一般的浪約 ${(settings.waveM * 0.627).toFixed(1)} m，沒有比${target.label}（${target.heightM} m）高，不算浪遮（偶爾被大浪蓋過）。` }
          : { tone: 'warn', text: `浪高 ${settings.waveM} m（一般的浪約 ${(settings.waveM * 0.627).toFixed(1)} m）比${target.label}（${target.heightM} m）還高：「${ref.name}」約 ${km(ws)} 外，目標常躲在浪谷、浪峰上才看得到（地圖上青色）。` },
      )
    }
    return out
  }, [stations, target, k, settings.waveM, settings.wavePeriodS, unit])

  const tabBtn = (id: typeof tab, label: string) => (
    <button
      key={id}
      onClick={() => setTab(id)}
      className={`min-h-[2.5rem] flex-1 whitespace-nowrap rounded-lg px-0.5 text-sm font-semibold active:scale-95 ${tab === id ? 'bg-orange-500/20 text-orange-300' : 'text-slate-400'}`}
    >
      {label}
    </button>
  )

  return (
    <div className="pointer-events-auto fixed inset-0 z-[2000] flex items-end justify-center bg-black/60 p-3 pt-[calc(0.75rem+env(safe-area-inset-top))] md:items-center">
      <div className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-700 bg-tactical-bg">
        <div className="flex items-center justify-between px-4 pt-3">
          <h2 className="text-base font-bold text-orange-300">🌡️ 紅外線站台</h2>
          <CloseButton onClick={close} />
        </div>
        <div className="mx-4 mt-1 flex gap-1 rounded-lg bg-slate-900/60 p-1">
          {tabBtn('stations', '📍站台')}
          {tabBtn('cond', '⚙️條件')}
          {tabBtn('manual', '✏️手動')}
          {tabBtn('result', '📊結果')}
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {tab === 'stations' && (
            <div className="flex flex-col gap-3">
              <ImportStationsButton />
              <details className="rounded-lg border border-slate-700 bg-slate-900/40 px-3 py-2 text-xs leading-relaxed text-slate-300">
                <summary className="min-h-[2rem] cursor-pointer text-slate-200">這是什麼、怎麼算？</summary>
                <p className="mt-1">
                  算熱像（和可見光）鏡頭從站台<b>看得到哪裡</b>，看不到的地方畫成<b>缺角</b>，點一下就知道<b>被什麼擋</b>：山／稜線、低窪起伏、建物、防風林、堤防、地球曲率、鏡頭腳下、轉不到的方位、你設的遮蔽、浪。
                </p>
                <p className="mt-1">
                  距離可以照熱像鏡頭規格算（Johnson 準則，再依天氣折減），也可以<b>自己填</b>；可見光鏡頭直接填你知道的距離。地形用 AWS 地形圖磚（約 30 公尺網格），建物、樹林、堤防用 OpenStreetMap，OSM 沒畫的可以到「✏️手動」自己畫。都是<b>規劃用粗估</b>，實際以現場測試為準。
                </p>
                <p className="mt-1 text-slate-400">站台位置只存在這支手機，不會上傳。</p>
              </details>

              <div className="flex flex-col gap-2.5 rounded-xl border border-slate-700 bg-slate-900/40 p-3">
                <div className="text-sm font-semibold text-slate-200">{editingId ? '✏️ 編輯站台' : '＋ 新增站台'}</div>
                <Row label="名稱">
                  <input value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="例：東石漁港熱像" className={inputCls} />
                </Row>
                <Row label="位置">
                  <select value={draft.pos} onChange={(e) => set({ pos: e.target.value as Draft['pos'] })} className={inputCls}>
                    <option value="center">
                      畫面中心（{mapView.lat.toFixed(4)}, {mapView.lng.toFixed(4)}）
                    </option>
                    <option value="gps">我的 GPS{ownPosition ? '' : '（還沒有定位）'}</option>
                    <option value="coord">手動輸入座標</option>
                  </select>
                </Row>
                {draft.pos === 'coord' && (
                  <div className="flex flex-col gap-1.5">
                    <CoordField onParsed={(la, ln) => set({ lat: String(la), lng: String(ln) })} />
                    <div className="grid grid-cols-2 gap-1.5">
                      <input value={draft.lat} onChange={(e) => set({ lat: e.target.value })} inputMode="decimal" placeholder="緯度 例 23.45" className={inputCls} />
                      <input value={draft.lng} onChange={(e) => set({ lng: e.target.value })} inputMode="decimal" placeholder="經度 例 120.15" className={inputCls} />
                    </div>
                  </div>
                )}
                <Row label={`鏡頭離地高 ${draft.mastM} m`} note="含所在建物、鐵塔的高度；地面海拔由地形自動補，不要重複填。">
                  <div className="flex gap-1.5">
                    <select value={MASTS.includes(draft.mastM) ? String(draft.mastM) : ''} onChange={(e) => e.target.value && set({ mastM: Number(e.target.value) })} className={inputCls}>
                      {!MASTS.includes(draft.mastM) && <option value="">自訂</option>}
                      {MASTS.map((m) => (
                        <option key={m} value={m}>
                          {m} m
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      inputMode="decimal"
                      aria-label="鏡頭離地高（公尺）"
                      value={draft.mastM}
                      onChange={(e) => set({ mastM: Math.max(1, Number(e.target.value) || 1) })}
                      className={`${inputCls} w-24`}
                    />
                  </div>
                </Row>

                {/* 熱像鏡頭 */}
                <Row label="🌡️ 熱像鏡頭的距離">
                  <select value={draft.thermalMode} onChange={(e) => set({ thermalMode: e.target.value as Draft['thermalMode'] })} className={inputCls}>
                    <option value="spec">照鏡頭規格算（再依天氣打折）</option>
                    <option value="manual">自己填距離</option>
                  </select>
                </Row>
                {draft.thermalMode === 'spec' ? (
                  <>
                    <Row label="鏡頭">
                      <select value={draft.lensId} onChange={(e) => set({ lensId: e.target.value })} className={inputCls}>
                        {IR_LENSES.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.label}
                          </option>
                        ))}
                        <option value="sheet">照型錄：填「人員偵測距離」</option>
                        <option value="custom">自填焦距與像元大小</option>
                      </select>
                    </Row>
                    {draft.lensId === 'sheet' && (
                      <Row label="型錄上的人員偵測距離（公尺）" note="型錄通常寫 Detection／偵測，人員 1.8×0.5 m。">
                        <input type="number" inputMode="decimal" value={draft.sheetM} onChange={(e) => set({ sheetM: Number(e.target.value) || 0 })} className={inputCls} />
                      </Row>
                    )}
                    {draft.lensId === 'custom' && (
                      <div className="grid grid-cols-3 gap-1.5">
                        <Row label="焦距 mm">
                          <input type="number" inputMode="decimal" value={draft.focalMm} onChange={(e) => set({ focalMm: Number(e.target.value) || 0 })} className={inputCls} />
                        </Row>
                        <Row label="像元 µm">
                          <input type="number" inputMode="decimal" value={draft.pitchUm} onChange={(e) => set({ pitchUm: Number(e.target.value) || 0 })} className={inputCls} />
                        </Row>
                        <Row label="波段">
                          <select value={draft.band} onChange={(e) => set({ band: e.target.value as IrBand })} className={inputCls}>
                            <option value="lwir">長波</option>
                            <option value="mwir">中波</option>
                          </select>
                        </Row>
                      </div>
                    )}
                  </>
                ) : (
                  <DriFields
                    title="🌡️ 熱像能看多遠"
                    d={draft.tD}
                    r={draft.tR}
                    i={draft.tI}
                    unit={draft.rUnit}
                    onChange={(p) => set({ tD: p.d ?? draft.tD, tR: p.r ?? draft.tR, tI: p.i ?? draft.tI })}
                    onUnit={(u) => set({ rUnit: u })}
                    note="填多少就用多少，不再依天氣打折。只填偵測時，辨認、識別照常見比例（1/4、1/8）推。"
                  />
                )}

                {/* 可見光鏡頭 */}
                <label className="flex min-h-[2.5rem] items-center gap-2 text-sm text-slate-200">
                  <input type="checkbox" checked={draft.hasVis} onChange={(e) => set({ hasVis: e.target.checked })} className="h-5 w-5" />
                  📷 這站也有可見光鏡頭（白天、有光線時）
                </label>
                {draft.hasVis && (
                  <DriFields
                    title="📷 可見光能看多遠"
                    d={draft.vD}
                    r={draft.vR}
                    i={draft.vI}
                    unit={draft.rUnit}
                    onChange={(p) => set({ vD: p.d ?? draft.vD, vR: p.r ?? draft.vR, vI: p.i ?? draft.vI })}
                    onUnit={(u) => set({ rUnit: u })}
                    note="填你知道的距離（型錄或現場經驗）。兩個鏡頭裝在同一個雲台：看不看得到一樣，差在能看多遠。"
                  />
                )}

                <Row label="轉動範圍">
                  <select value={draft.panWidthDeg} onChange={(e) => set({ panWidthDeg: Number(e.target.value) })} className={inputCls}>
                    {PAN_WIDTHS.map((p) => (
                      <option key={p.w} value={p.w}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </Row>
                {draft.panWidthDeg < 360 && (
                  <Row label={`鏡頭朝向（中心方位）${draft.panCenterDeg}°`} note="轉不到的方位會畫成缺角。">
                    <div className="flex gap-1.5">
                      <select
                        value={COMPASS.some((c) => c.d === draft.panCenterDeg) ? draft.panCenterDeg : ''}
                        onChange={(e) => e.target.value !== '' && set({ panCenterDeg: Number(e.target.value) })}
                        className={inputCls}
                      >
                        {!COMPASS.some((c) => c.d === draft.panCenterDeg) && <option value="">自訂</option>}
                        {COMPASS.map((c) => (
                          <option key={c.d} value={c.d}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        inputMode="decimal"
                        aria-label="中心方位（度）"
                        value={draft.panCenterDeg}
                        onChange={(e) => set({ panCenterDeg: ((Number(e.target.value) % 360) + 360) % 360 || 0 })}
                        className={`${inputCls} w-24`}
                      />
                    </div>
                  </Row>
                )}
                <Row
                  label="最多往下看幾度"
                  note={draft.maxDepressionDeg < 90 ? `腳下約 ${km(nearBlindRadiusM(draft.mastM, target.heightM, draft.maxDepressionDeg))} 內看不到` : undefined}
                >
                  <select value={draft.maxDepressionDeg} onChange={(e) => set({ maxDepressionDeg: Number(e.target.value) })} className={inputCls}>
                    {DEPRESSIONS.map((d) => (
                      <option key={d.d} value={d.d}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </Row>

                {/* 手動遮蔽方位 */}
                <div className="flex flex-col gap-1.5 rounded-lg border border-slate-700/70 p-2">
                  <div className="text-xs font-semibold text-slate-200">🚫 手動遮蔽方位（選填）</div>
                  <p className="text-[0.6875rem] leading-snug text-slate-400">
                    鐵塔、自己的建物、旁邊的樹擋住某些方位時用。從幾度順時針到幾度、從幾公尺外開始看不到（0＝整個方位），會畫成缺角。
                  </p>
                  {draft.sectors.map((sec, n) => (
                    <div key={n} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-1.5">
                      <Row label="從（度）">
                        <input
                          type="number"
                          inputMode="decimal"
                          value={sec.from}
                          onChange={(e) => set({ sectors: draft.sectors.map((x, j) => (j === n ? { ...x, from: e.target.value } : x)) })}
                          className={inputCls}
                        />
                      </Row>
                      <Row label="到（度）">
                        <input
                          type="number"
                          inputMode="decimal"
                          value={sec.to}
                          onChange={(e) => set({ sectors: draft.sectors.map((x, j) => (j === n ? { ...x, to: e.target.value } : x)) })}
                          className={inputCls}
                        />
                      </Row>
                      <Row label="幾公尺外">
                        <input
                          type="number"
                          inputMode="decimal"
                          value={sec.fromM}
                          onChange={(e) => set({ sectors: draft.sectors.map((x, j) => (j === n ? { ...x, fromM: e.target.value } : x)) })}
                          className={inputCls}
                        />
                      </Row>
                      <button
                        onClick={() => set({ sectors: draft.sectors.filter((_, j) => j !== n) })}
                        aria-label={`刪除第 ${n + 1} 組遮蔽方位`}
                        className={`${btnCls} border-slate-600 px-2 text-rose-300`}
                      >
                        🗑
                      </button>
                    </div>
                  ))}
                  <button
                    onClick={() => set({ sectors: [...draft.sectors, { from: '', to: '', fromM: '0' }] })}
                    disabled={draft.sectors.length >= MAX_BLIND_SECTORS}
                    className={`${btnCls} border-slate-600 text-xs text-slate-200`}
                  >
                    ＋ 加一組遮蔽方位
                  </button>
                </div>

                <div className="rounded-lg bg-slate-800/70 px-3 py-2 text-xs leading-relaxed text-slate-200">
                  <div>
                    🌡️ 熱像（{target.label}）：偵測 <b className="text-orange-300">{km(preview.thermal.d)}</b>、辨認 {km(preview.thermal.r)}、識別 {km(preview.thermal.i)}
                  </div>
                  {preview.spec && (
                    <div className="text-slate-400">
                      規格 {km(preview.spec.geom.d)}；「{weather.label}」剩 {pct(preview.thermal.d / preview.spec.geom.d)}
                      {preview.spec.mainLoss !== '—' ? `（主要被${preview.spec.mainLoss}吃掉）` : ''}
                    </div>
                  )}
                  {preview.visible && (
                    <div className="mt-0.5">
                      📷 可見光：偵測 <b className="text-sky-300">{km(preview.visible.d)}</b>、辨認 {km(preview.visible.r)}、識別 {km(preview.visible.i)}
                    </div>
                  )}
                  <OverRangeNote lenses={overRangeLenses(preview)} cap={capText} />
                </div>
                {formMsg && <div className="text-xs text-rose-300">⚠ {formMsg}</div>}
                <div className="flex gap-1.5">
                  <button onClick={submit} className={`${btnCls} flex-1 border-orange-400 bg-orange-400/15 text-orange-300`}>
                    {editingId ? '儲存變更' : '＋ 加到地圖'}
                  </button>
                  {editingId && (
                    <button
                      onClick={() => {
                        setEditingId(null)
                        setDraft(EMPTY)
                        setFormMsg('')
                      }}
                      className={`${btnCls} border-slate-600 text-slate-300`}
                    >
                      取消
                    </button>
                  )}
                </div>
              </div>

              {stations.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <div className="text-xs font-semibold text-slate-400">已建站台（{stations.length}）</div>
                  {stations.map((s) => {
                    const rg = stationRanges(s, target, weather, contrast)
                    return (
                      <div key={s.id} className={`flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900/50 px-3 py-2 ${s.off ? 'opacity-50' : ''}`}>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-semibold text-slate-200">🌡️ {s.name}</div>
                          <div className="text-[0.6875rem] text-slate-400">
                            高 {s.mastM} m｜{s.panWidthDeg >= 360 ? '全周' : `朝 ${s.panCenterDeg}°、${s.panWidthDeg}°`}｜熱像 {km(rg.thermal.d)}
                            {rg.visible ? `、可見光 ${km(rg.visible.d)}` : ''}
                            {s.blindSectors?.length ? `｜遮蔽 ${s.blindSectors.length} 組` : ''}
                          </div>
                        </div>
                        <button
                          onClick={() => updateIrStation(s.id, { off: !s.off })}
                          className={`${btnCls} border-slate-600 px-2 text-xs ${s.off ? 'text-slate-400' : 'text-emerald-300'}`}
                          aria-label={s.off ? `打開 ${s.name}` : `暫時關閉 ${s.name}`}
                        >
                          {s.off ? '關' : '開'}
                        </button>
                        <button
                          onClick={() => {
                            setEditingId(s.id)
                            setDraft(draftOf(s))
                          }}
                          className={`${btnCls} border-slate-600 px-2 text-xs text-slate-200`}
                          aria-label={`編輯 ${s.name}`}
                        >
                          ✏️
                        </button>
                        <button onClick={() => removeIrStation(s.id)} className={`${btnCls} border-slate-600 px-2 text-xs text-rose-300`} aria-label={`刪除 ${s.name}`}>
                          🗑
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}

              {trash.length > 0 && (
                <div className="flex flex-col gap-1 rounded-lg border border-slate-700 bg-slate-900/40 p-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-400">🗑 回收桶（{trash.length}）</span>
                    <button onClick={clearIrTrash} className="min-h-[2rem] px-2 text-xs text-slate-400 active:scale-95">
                      清空
                    </button>
                  </div>
                  {trash.map((s) => (
                    <div key={s.id} className="flex items-center justify-between rounded border border-slate-700/60 bg-slate-800/40 px-2 py-1">
                      <span className="truncate text-xs text-slate-300">🌡️ {s.name}</span>
                      <button onClick={() => restoreIrStation(s.id)} className={`${btnCls} border-orange-400/60 px-2 text-xs text-orange-300`}>
                        ↩ 還原
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {stations.length >= 2 && <IrRangeAll stations={stations} capText={capText} />}

              <div className="flex gap-1.5">
                <button onClick={exportBackup} disabled={!stations.length} className={`${btnCls} flex-1 border-slate-600 text-xs text-slate-300`}>
                  ⬇ 匯出備份
                </button>
                <button onClick={() => fileRef.current?.click()} className={`${btnCls} flex-1 border-slate-600 text-xs text-slate-300`}>
                  ⬆ 匯入備份
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) importBackup(f)
                    e.target.value = ''
                  }}
                />
              </div>
            </div>
          )}

          {tab === 'cond' && (
            <div className="flex flex-col gap-3 rounded-xl border border-slate-700 bg-slate-900/40 p-3">
              <Row label="要找什麼目標" note="自己填的距離不會跟著目標改。">
                <select value={settings.targetId} onChange={(e) => setIrSettings({ targetId: e.target.value })} className={inputCls}>
                  {IR_TARGETS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}（高 {t.heightM} m）
                    </option>
                  ))}
                </select>
              </Row>
              <Row label="天氣（照規格算的熱像距離才會打折）" note={fetchMsg || '熱像（長波）最怕潮濕：海邊濕熱時偵測距離常剩規格的一半到七成。'}>
                <div className="flex gap-1.5">
                  <select value={settings.weatherId} onChange={(e) => setIrSettings({ weatherId: e.target.value })} className={inputCls}>
                    {settings.live && <option value="live">{settings.live.label}</option>}
                    {IR_WEATHER.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.label}
                      </option>
                    ))}
                  </select>
                  <button onClick={fetchWeather} disabled={fetching} className={`${btnCls} shrink-0 border-sky-500/60 text-xs text-sky-300`}>
                    {fetching ? '抓取中…' : '🔄 抓目前'}
                  </button>
                </div>
              </Row>
              <Row label="目標與背景的溫差">
                <select value={settings.contrastId} onChange={(e) => setIrSettings({ contrastId: e.target.value })} className={inputCls}>
                  {IR_CONTRAST.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </Row>
              <Row label="浪高（算浪遮）" note={settings.waveM > 0 ? `週期 ${settings.wavePeriodS} 秒（按上面「抓目前」會一起抓）` : '小目標比浪矮時，視線擦海面很低就會間歇躲在浪谷。'}>
                <select value={WAVES.includes(settings.waveM) ? settings.waveM : ''} onChange={(e) => e.target.value !== '' && setIrSettings({ waveM: Number(e.target.value) })} className={inputCls}>
                  {!WAVES.includes(settings.waveM) && <option value="">目前 {settings.waveM} m</option>}
                  {WAVES.map((w) => (
                    <option key={w} value={w}>
                      {w === 0 ? '不算浪遮' : `${w} m`}
                    </option>
                  ))}
                </select>
              </Row>
              <Row label="大氣折射">
                <select value={settings.propId} onChange={(e) => setIrSettings({ propId: e.target.value })} className={inputCls}>
                  {RADAR_PROP_MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </Row>
              <details className="rounded-lg border border-slate-700 px-3 py-2">
                <summary className="min-h-[2rem] cursor-pointer text-sm text-slate-200">🏢 建物、防風林、堤防（OpenStreetMap）</summary>
                <div className="mt-2 flex flex-col gap-2">
                  {(
                    [
                      ['useBuildings', '建物、油槽'],
                      ['useTrees', '防風林、樹林、樹籬'],
                      ['useWalls', '海堤、防波堤、圍牆'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="flex min-h-[2.25rem] items-center gap-2 text-sm text-slate-200">
                      <input type="checkbox" checked={settings[key]} onChange={(e) => setIrSettings({ [key]: e.target.checked })} className="h-5 w-5" />
                      {label}
                    </label>
                  ))}
                  <Row label="查多遠" note="越遠資料越多、越慢。第一次向 OpenStreetMap 要，公共伺服器實測常等 40 秒到 1 分鐘；抓過的地方存在手機裡 30 天，之後不用等、沒訊號也能算。">
                    <select value={settings.obstacleKm} onChange={(e) => setIrSettings({ obstacleKm: Number(e.target.value) })} className={inputCls}>
                      {IR_OBSTACLE_KM.map((v) => (
                        <option key={v} value={v}>
                          站台周圍 {v} 公里
                        </option>
                      ))}
                    </select>
                  </Row>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Row label="沒標高度的建物（m）">
                      <input type="number" inputMode="decimal" value={settings.buildingDefaultM} onChange={(e) => setIrSettings({ buildingDefaultM: Number(e.target.value) || 0 })} className={inputCls} />
                    </Row>
                    <Row label="沒標高度的樹林（m）">
                      <input type="number" inputMode="decimal" value={settings.treeDefaultM} onChange={(e) => setIrSettings({ treeDefaultM: Number(e.target.value) || 0 })} className={inputCls} />
                    </Row>
                  </div>
                  <p className="text-[0.6875rem] leading-snug text-slate-400">預設 9 m 約三層透天；海岸木麻黃防風林多半 10–15 m。OSM 沒畫的到「✏️手動」自己畫。</p>
                </div>
              </details>
              {stations.length > 0 && (
                <div className="flex flex-col gap-1">
                  <div className="text-xs font-semibold text-slate-400">在這個條件下（{target.label}）</div>
                  {stations
                    .filter((s) => !s.off)
                    .map((s) => {
                      const rg = stationRanges(s, target, weather, contrast)
                      return (
                        <div key={s.id} className="rounded-lg bg-slate-800/60 px-3 py-1.5 text-xs text-slate-200">
                          {s.name}：🌡️ 偵測 <b className="text-orange-300">{km(rg.thermal.d)}</b>、辨認 {km(rg.thermal.r)}、識別 {km(rg.thermal.i)}
                          {rg.spec ? <span className="text-slate-400">（規格的 {pct(rg.thermal.d / rg.spec.geom.d)}）</span> : <span className="text-slate-400">（自己填的）</span>}
                          {rg.visible && (
                            <div>
                              📷 偵測 <b className="text-sky-300">{km(rg.visible.d)}</b>、辨認 {km(rg.visible.r)}、識別 {km(rg.visible.i)}
                            </div>
                          )}
                          <OverRangeNote lenses={overRangeLenses(rg)} cap={capText} />
                        </div>
                      )
                    })}
                </div>
              )}
            </div>
          )}

          {tab === 'manual' && (
            <div className="flex flex-col gap-3">
              <details className="rounded-lg border border-slate-700 bg-slate-900/40 px-3 py-2 text-xs leading-relaxed text-slate-300">
                <summary className="min-h-[2rem] cursor-pointer text-slate-200">什麼時候要自己畫？</summary>
                <p className="mt-1">OSM 沒畫到的東西（新蓋的倉庫、貨櫃堆、新種的防風林），或現場知道「那一塊就是看不到」。</p>
                <p className="mt-1">建物、樹林、牆有高度，會照實際算出後面的影子；「直接當盲區」不用高度，畫起來那一塊所有站都算看不到，但不擋後面。</p>
                <p className="mt-1">每一站自己的遮蔽方位（鐵塔、旁邊的樹）在「📍站台」編輯站台時設。</p>
              </details>
              <div className="flex flex-col gap-2.5 rounded-xl border border-slate-700 bg-slate-900/40 p-3">
                <div className="text-sm font-semibold text-slate-200">＋ 在地圖上畫</div>
                <Row label="畫什麼">
                  <select
                    value={mk.kind}
                    onChange={(e) => {
                      const kind = e.target.value as ManualKind
                      setMk({ ...mk, kind, heightM: manualKind(kind).defaultM || mk.heightM, closed: kind === 'blind' ? true : mk.closed })
                    }}
                    className={inputCls}
                  >
                    {MANUAL_KINDS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.icon} {m.label}
                      </option>
                    ))}
                  </select>
                </Row>
                {mk.kind !== 'blind' && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <Row label="形狀">
                      <select value={mk.closed ? 'area' : 'line'} onChange={(e) => setMk({ ...mk, closed: e.target.value === 'area' })} className={inputCls}>
                        <option value="area">一塊（面）</option>
                        <option value="line">一條（線）</option>
                      </select>
                    </Row>
                    <Row label="高度（m）">
                      <input type="number" inputMode="decimal" value={mk.heightM} onChange={(e) => setMk({ ...mk, heightM: Number(e.target.value) || 0 })} className={inputCls} />
                    </Row>
                  </div>
                )}
                <Row label="名稱（選填）">
                  <input value={mk.name} onChange={(e) => setMk({ ...mk, name: e.target.value })} placeholder={`例：${mk.kind === 'blind' ? '港內死角' : mk.kind === 'tree' ? '新防風林' : mk.kind === 'wall' ? '漁港圍牆' : '新倉庫'}`} className={inputCls} />
                </Row>
                <button onClick={startDraw} className={`${btnCls} border-orange-400 bg-orange-400/15 text-orange-300`}>
                  ✏️ 開始在地圖上畫
                </button>
                <p className="text-[0.6875rem] leading-snug text-slate-400">面板會收起來；在地圖上一點一點點出形狀，下面的工具列可以「復原一點」「完成」「取消」。畫完記得按「重新計算」。</p>
              </div>
              {manual.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <div className="text-xs font-semibold text-slate-400">畫好的（{manual.length}）</div>
                  {manual.map((m) => {
                    const info = manualKind(m.kind)
                    return (
                      <div key={m.id} className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900/50 px-3 py-2">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-semibold text-slate-200">
                            {info.icon} {m.name}
                          </div>
                          <div className="text-[0.6875rem] text-slate-400">
                            {info.label}｜{m.closed ? '面' : '線'}・{m.pts.length} 點{m.kind === 'blind' ? '' : `｜高 ${m.heightM} m`}
                          </div>
                        </div>
                        <button onClick={() => removeIrManual(m.id)} className={`${btnCls} border-slate-600 px-2 text-xs text-rose-300`} aria-label={`刪除 ${m.name}`}>
                          🗑
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'result' && (
            <div className="flex flex-col gap-3">
              {!coverage && (
                <div className="rounded-xl border border-slate-700 bg-slate-900/40 p-3 text-sm leading-relaxed text-slate-300">
                  {stations.length
                    ? '還沒算過。按下面「計算涵蓋與盲區」：先用地形算，一兩秒就畫好；建物、樹林第一次要向 OpenStreetMap 抓（常等 40 秒到 1 分鐘），抓到會自動更新。'
                    : '先到「📍站台」新增至少一座站台。'}
                </div>
              )}
              {coverage && result && (
                <>
                  {stale && <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">⚠ 站台、條件或手畫的東西改過了，地圖上是舊的結果：按下面「重新計算」。</div>}
                  {overRange.length > 0 && (
                    <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs">
                      {overRange.map(({ s, lenses }) => (
                        <OverRangeNote key={s.id} who={s.name} lenses={lenses} cap={capText} />
                      ))}
                    </div>
                  )}
                  <div className="flex flex-col gap-2 rounded-xl border border-slate-700 bg-slate-900/40 p-3">
                    <div className="grid grid-cols-2 gap-1.5">
                      <Row label="看哪個鏡頭">
                        <select value={settings.sensor} onChange={(e) => changeDisplay({ sensor: e.target.value as typeof settings.sensor })} className={inputCls}>
                          <option value="thermal">🌡️ 熱像</option>
                          <option value="visible" disabled={!anyVis}>
                            📷 可見光{anyVis ? '' : '（沒設）'}
                          </option>
                          <option value="both" disabled={!anyVis}>
                            兩個合併
                          </option>
                        </select>
                      </Row>
                      <Row label="畫法">
                        <select value={settings.drawMode} onChange={(e) => changeDisplay({ drawMode: e.target.value as typeof settings.drawMode })} className={inputCls}>
                          <option value="notch">缺角</option>
                          <option value="cause">盲區上色</option>
                        </select>
                      </Row>
                    </div>
                    <Row label="範圍">
                      <select value={settings.seaOnly ? 'sea' : 'all'} onChange={(e) => changeDisplay({ seaOnly: e.target.value === 'sea' })} aria-label="涵蓋範圍" className={inputCls}>
                        <option value="sea">🌊 只畫海上（陸地不畫）</option>
                        <option value="all">海陸都畫</option>
                      </select>
                    </Row>
                    <p className="text-[0.6875rem] leading-snug text-slate-400">
                      {settings.drawMode === 'notch' ? '缺角：只畫看得到的範圍，盲區、轉不到的方位留空，外框是每個方位最遠看得到的地方。' : '盲區上色：看不到的地方照原因上色（顏色見下面圖例）。'}
                      {settings.sensor === 'both' ? '兩個合併：每個距離取看得遠的那個鏡頭。' : ''}
                      {settings.seaOnly ? '只畫海上：看外海用，陸地、內陸不畫，統計也只算海面（地形高度 0 公尺以下算海）。' : ''}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-700 bg-slate-900/40 p-3 text-sm leading-relaxed text-slate-200">
                    {result.empty ? (
                      <div className="text-slate-300">「{sensorLabel}」這次沒有範圍可以畫：開著的站都沒有設這個鏡頭。</div>
                    ) : (
                      <>
                        <div>
                          {sensorLabel}偵測範圍內{settings.seaOnly ? '的海面' : ''}約 <b>{result.areaKm2.toFixed(result.areaKm2 < 10 ? 1 : 0)} 平方公里</b>：看得到 <b className="text-emerald-300">{pct(result.vis)}</b>、看不到{' '}
                          <b className="text-rose-300">{pct(result.blindAll)}</b>
                          {result.wave > 0 && (
                            <>
                              、浪遮（間歇）<b className="text-cyan-300">{pct(result.wave)}</b>
                            </>
                          )}
                        </div>
                        <div className="text-xs text-slate-400">
                          看得到的部分：可識別 {pct(result.i)}、可辨認 {pct(result.r)}、可偵測 {pct(result.d)}
                          {result.sea !== null && (
                            <>
                              ；海面看得到 {pct(result.sea.vis)}
                              {result.sea.wave > 0 ? `、浪遮 ${pct(result.sea.wave)}` : ''}
                            </>
                          )}
                        </div>
                      </>
                    )}
                    {result.blind.length > 0 && (
                      <div className="mt-2 flex flex-col gap-1">
                        <div className="text-xs font-semibold text-slate-400">盲區（由大到小）</div>
                        {result.blind.map(({ i, share }) => (
                          <div key={i} className="flex items-start gap-2 text-xs">
                            <span className="mt-0.5 inline-block h-3 w-3 shrink-0 rounded-sm" style={{ background: CLASS_INFO[i].color }} />
                            <span className="min-w-0 flex-1">
                              {CLASS_INFO[i].emoji} {CLASS_INFO[i].label} <b>{pct(share)}</b>
                              <span className="block text-slate-400">{CLASS_INFO[i].hint}</span>
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {coverage.osmPending.length > 0 && (
                      <div className="mt-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1.5 text-xs text-sky-200">
                        {busy
                          ? `⏳ 現在看到的是只算地形的一版；${coverage.osmPending.join('、')}的建物、樹林還在抓，抓到會自動更新。`
                          : `這一版只算了地形（${coverage.osmPending.join('、')}的建物、樹林沒抓完）：再按一次「重新計算」。`}
                      </div>
                    )}
                    <div className="mt-2 text-xs text-slate-400">
                      {coverage.obstacles
                        ? `用到 OSM：建物 ${coverage.obstacles.buildings} 棟（有標高度或樓層 ${pct(coverage.obstacles.buildingKnown)}）、樹林 ${coverage.obstacles.trees} 處、堤防圍牆 ${coverage.obstacles.walls} 段。`
                        : '這次沒有用到 OSM 建物、樹林（沒勾或抓不到）。'}
                      {manual.length > 0 ? ` 手畫的 ${manual.length} 個也算進去了。` : ''}
                    </div>
                    {coverage.obstacleErrors.map((m) => (
                      <div key={m} className="mt-1 text-xs text-rose-300">
                        ⚠ {m}（這站只算了地形：建物、樹林擋的盲區沒算到，有訊號時再按一次）
                      </div>
                    ))}
                    {coverage.out.results.some((r) => r.ownStructureIgnored) && (
                      <div className="mt-1 text-xs text-slate-400">站台所在的建物（或樹）比鏡頭還高，已當成架設處不算遮蔽；鏡頭高度請填含建物的離地高。</div>
                    )}
                    <div className="mt-2">
                      <Row label="地圖上的濃淡">
                        <select value={settings.overlayOpacity} onChange={(e) => setIrSettings({ overlayOpacity: Number(e.target.value) })} className={inputCls}>
                          {IR_OPACITY.map((o) => (
                            <option key={o.v} value={o.v}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </Row>
                    </div>
                    <div className="mt-2 flex gap-1.5">
                      <button onClick={showOnMap} className={`${btnCls} flex-1 border-slate-600 text-slate-200`}>
                        🗺️ 看地圖
                      </button>
                      <button onClick={exportKml} className={`${btnCls} flex-1 border-slate-600 text-slate-200`}>
                        ⬇ 匯出 KML
                      </button>
                    </div>
                    <p className="mt-1 text-center text-[0.6875rem] text-slate-400">收起面板後，點地圖任一點看那裡被什麼擋；KML 用 Google Earth 開得了。</p>
                  </div>
                </>
              )}
              {advisories.length > 0 && (
                <div className="flex flex-col gap-1.5 rounded-xl border border-slate-700 bg-slate-900/40 p-3">
                  <div className="text-xs font-semibold text-slate-400">💡 你可能沒想到的</div>
                  {advisories.map((a, i) => (
                    <div key={i} className={`text-xs leading-relaxed ${a.tone === 'warn' ? 'text-amber-200' : 'text-slate-300'}`}>
                      {a.tone === 'warn' ? '⚠ ' : '・'}
                      {a.text}
                    </div>
                  ))}
                </div>
              )}
              <details className="rounded-lg border border-slate-700 px-3 py-2 text-xs leading-relaxed text-slate-300">
                <summary className="min-h-[2rem] cursor-pointer text-slate-200">圖例與限制</summary>
                <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-1">
                  {CLASS_INFO.slice(1, CLS.VIS).map((c) => (
                    <div key={c.label} className="flex items-center gap-1.5">
                      <span className="inline-block h-3 w-3 shrink-0 rounded-sm" style={{ background: c.color }} />
                      {c.label}
                    </div>
                  ))}
                </div>
                <ul className="mt-2 list-disc pl-4 text-slate-400">
                  <li>地形 30 公尺一格：小土堤、田埂、排水溝抓不到。</li>
                  <li>高架道路（例如台 61 線）橋面會擋一段、橋下看得到，這種懸空的障礙還沒算。</li>
                  <li>OSM 沒畫的建物、樹林不會算到；新蓋的、剛砍的也不會更新（可以到「✏️手動」自己畫）。</li>
                  <li>天候折減是粗估模型，不是廠商實測；溫差、熱交越會讓實際距離差很多。</li>
                </ul>
                <p className="mt-2 text-slate-500">資料：地形 AWS Terrain Tiles（Mapzen；SRTM 等）、建物樹林 © OpenStreetMap 貢獻者、天氣 Open-Meteo。</p>
              </details>
            </div>
          )}
        </div>

        <div className="border-t border-slate-700 bg-slate-900/80 px-4 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))]">
          {busy && <div className="mb-1.5 text-xs text-sky-300">⏳ {progress || '計算中…'}</div>}
          {!busy && error && <div className="mb-1.5 text-xs leading-snug text-rose-300">⚠ {error}</div>}
          <div className="flex gap-1.5">
            <button
              onClick={() => {
                void runIrCoverage()
                setTab('result')
              }}
              disabled={busy || !stations.some((s) => !s.off)}
              className={`${btnCls} flex-1 border-orange-400 bg-orange-500/20 text-orange-200`}
            >
              {busy ? '計算中…' : coverage ? '🔥 重新計算' : '🔥 計算涵蓋與盲區'}
            </button>
            {busy && (
              <button onClick={stopIrCoverage} className={`${btnCls} border-slate-500 text-slate-200`}>
                停止
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
