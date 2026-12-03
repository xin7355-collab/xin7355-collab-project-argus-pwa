import { lazy, Suspense, useEffect } from 'react'
import { MapContainer } from './map/MapContainer'
import { Dashboard } from './components/Dashboard'
import { SearchBar } from './components/SearchBar'
import { Toast } from './components/Toast'
import { BaseMapSwitcher } from './components/BaseMapSwitcher'
import { SettingsPanel } from './components/SettingsPanel'
import { CoordManager } from './components/CoordManager'
import { MeasureControl } from './components/MeasureControl'
import { RangeRingControl } from './components/RangeRingControl'
import { InterceptControl } from './components/InterceptControl'
import { FieldOpsPanel } from './components/FieldOpsPanel'
import { LayerManager } from './components/LayerManager'
import { NightOpsPanel } from './components/NightOpsPanel'
import { RadarPanel } from './components/RadarPanel'
import { RadioPanel } from './components/RadioPanel'
import { MicrowavePanel } from './components/MicrowavePanel'
import { LookoutPanel } from './components/LookoutPanel'
import { IrStationPanel } from './components/IrStationPanel'
import { GalepostImportPanel } from './components/GalepostImportPanel'
import { PickCoordBar } from './components/PickCoordBar'
import { IrDrawBar } from './components/IrDrawBar'
import { InterceptPanel } from './components/InterceptPanel'
import { DrPanel } from './components/DrPanel'
import { SecureUnlock } from './components/SecureUnlock'
import { QuickScan } from './components/QuickScan'
import { SituationOverview } from './components/SituationOverview'
import { applyUiScale } from './lib/uiScale'
import { useTacticalStore } from './store/tacticalStore'
import { useSentinelCheck } from './components/useSentinelCheck'
import { useShareLink } from './components/useShareLink'
import { GlobeAsk } from './components/GlobeAsk'
import { AssistantPanel } from './components/AssistantPanel'
import { DronePanel } from './components/DronePanel'

// 3D 地球整個延遲載入：沒按「🌐 3D 地球」的人（大多數手機使用者）一個位元組都不用下載
const GlobeView = lazy(() => import('./globe/GlobeView'))

export default function App() {
  const uiScale = useTacticalStore((s) => s.uiScale)
  // 開啟時套用字體大小（改根 font-size → 全站 rem 等比縮放）
  useEffect(() => {
    applyUiScale(uiScale)
  }, [uiScale])
  useSentinelCheck()
  useShareLink()
  const globeOpen = useTacticalStore((s) => s.openTool === 'globe')

  return (
    <div className="app-shell relative h-full w-full bg-tactical-bg text-slate-200">
      <MapContainer />
      <SearchBar />
      <SituationOverview />
      <SettingsPanel />
      <QuickScan />
      <BaseMapSwitcher />
      {/* 抽屜正上方的一欄：進行中的工具（量距離、距離圈、攔截）＋狀態提示。
          放在一個欄裡由下往上疊，彼此不會重疊；靠近拇指，比放頂端好按。 */}
      <div
        className="follow-sheet hide-when-sheet-tall pointer-events-none absolute left-3 right-[4.5rem] z-[1100] flex flex-col items-start gap-1.5 md:right-auto md:w-[26rem]"
        style={{ bottom: 'calc(var(--sheet-h) + 0.75rem)' }}
      >
        <MeasureControl />
        <IrDrawBar />
        <PickCoordBar />
        <RangeRingControl />
        <InterceptControl />
        <Toast />
      </div>
      <CoordManager />
      <LayerManager />
      <FieldOpsPanel />
      <NightOpsPanel />
      <RadarPanel />
      <RadioPanel />
      <MicrowavePanel />
      <LookoutPanel />
      <IrStationPanel />
      <GalepostImportPanel />
      <InterceptPanel />
      <DrPanel />
      <SecureUnlock />
      <Dashboard />
      <GlobeAsk />
      <AssistantPanel />
      <DronePanel />
      {globeOpen && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-[3000] flex items-center justify-center bg-black text-sm text-slate-300">⏳ 載入 3D 地球…</div>
          }
        >
          <GlobeView />
        </Suspense>
      )}
    </div>
  )
}
