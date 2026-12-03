import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { CompareLayer } from './CompareLayer'
import { IssLayer } from './IssLayer'
import { ScaleControl } from './ScaleControl'
import { SatPassLayer } from './SatPassLayer'
import { LayerControl } from './LayerControl'
import { BaseLayerControl } from './BaseLayerControl'
import { BBoxSelector } from './BBoxSelector'
import { AisLayer } from './AisLayer'
import { AdsbLayer } from './AdsbLayer'
import { DroneZoneLayer } from './DroneZoneLayer'
import { RescueLayer } from './RescueLayer'
import { SeaStateLayer } from './SeaStateLayer'
import { EnvAnimLayer } from './EnvAnimLayer'
import { TyphoonLayer } from './TyphoonLayer'
import { LocateControl } from './LocateControl'
import { OfflineControl } from './OfflineControl'
import { TerritorialLayer } from './TerritorialLayer'
import { WindLayer } from './WindLayer'
import { VisibilityLayer } from './VisibilityLayer'
import {
  WindFarmLayer,
  MedianLineLayer,
  PortLayer,
  RainRadarLayer,
  RestrictedZoneLayer,
  EnforcementLineLayer,
  SeamarkLayer,
  FairwayLayer,
  CableLayer,
  ShoalLayer,
} from './MaritimeRefLayer'
import { MapFlyTo } from './MapFlyTo'
import { BrightSpotLayer } from './BrightSpotLayer'
import { SavedCoordsLayer } from './SavedCoordsLayer'
import { PoiLayer } from './PoiLayer'
import { SearchMarkerLayer } from './SearchMarkerLayer'
import { MeasureLayer } from './MeasureLayer'
import { RadarLayer, WindClutterLayer } from './RadarLayer'
import { RadioLayer } from './RadioLayer'
import { MicrowaveLayer } from './MicrowaveLayer'
import { LookoutLayer } from './LookoutLayer'
import { IrStationLayer } from './IrStationLayer'
import { RangeRingLayer } from './RangeRingLayer'
import { InterceptLayer } from './InterceptLayer'
import { MapInfoBar } from '../components/MapInfoBar'
import { PickCoordLayer } from './PickCoordLayer'

/**
 * MapContainer —— 唯一的地圖實體。
 *
 * 這裡只負責建立 L.map 和 Base Layer（OSM 暗色底圖）。
 * 其餘所有圖層的增減都交給 <LayerControl> 依戰術模式狀態去做，
 * 避免把所有邏輯塞進同一個檔案而互相打架。
 */
export function MapContainer() {
  const elRef = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<L.Map | null>(null)

  useEffect(() => {
    if (!elRef.current) return
    const m = L.map(elRef.current, {
      center: [24.5, 122.0], // 台灣東部海域
      zoom: 7,
      // 底圖原生多半到 z19，再放大一層由 Leaflet 內插（看港內細節夠用）
      maxZoom: 20,
      zoomControl: false,
      attributionControl: true,
      preferCanvas: true,
    })

    // Base Layer 改由 <BaseLayerControl> 依 store.baseLayer 管理（可切中文底圖）。

    // 手機以雙指縮放為主，移除佔版面的縮放按鈕。比例尺見 <ScaleControl>（浬）。
    // 版權字前綴的「Leaflet」連結不是授權要求（BSD），拿掉省一整段寬度——
    // 不然好幾家圖資的版權字串在 iPhone 上會折成兩行，蓋住比例尺。
    m.attributionControl.setPrefix(false)
    // 版權字被截成一行時，點一下可以展開看完整內容
    m.attributionControl.getContainer()?.addEventListener('click', (e) => {
      ;(e.currentTarget as HTMLElement).classList.toggle('expanded')
    })

    // 系統設定開了「減少動態效果」：地圖飛行改成直接跳過去。
    // 專案裡有好幾處呼叫 flyTo／flyToBounds，在這裡統一換掉，不用每處各自判斷
    // （CSS 的 prefers-reduced-motion 管不到 Leaflet 用 JS 跑的飛行動畫）。
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      m.options.zoomAnimation = false
      m.options.fadeAnimation = false
      m.options.markerZoomAnimation = false
      m.flyTo = (center, zoom, opts) => m.setView(center, zoom, { ...opts, animate: false })
      m.flyToBounds = (bounds, opts) => m.fitBounds(bounds, { ...opts, animate: false })
    }

    setMap(m)
    return () => {
      m.remove() // 卸載時徹底移除地圖，釋放所有資源
      setMap(null)
    }
  }, [])

  return (
    <div className="absolute inset-0">
      <div ref={elRef} className="h-full w-full" />
      <div className="radar-vignette" />
      {/* 畫面中心 ✛：左上角的座標就是這一點（以前只有 12% 透明的整條細線，看不出座標指哪裡） */}
      <div className="map-center-mark" aria-hidden>
        <svg width="30" height="30" viewBox="0 0 30 30">
          <path d="M15 2v9M15 19v9M2 15h9M19 15h9" stroke="#0f172a" strokeWidth="4" strokeLinecap="round" />
          <path d="M15 2v9M15 19v9M2 15h9M19 15h9" stroke="#22d3ee" strokeWidth="2" strokeLinecap="round" />
          <circle cx="15" cy="15" r="1.8" fill="#22d3ee" stroke="#0f172a" strokeWidth="1" />
        </svg>
      </div>
      {map && <BaseLayerControl map={map} />}
      {map && <LayerControl map={map} />}
      {map && <CompareLayer map={map} />}
      {map && <ScaleControl map={map} />}
      {map && <IssLayer map={map} />}
      {map && <SatPassLayer map={map} />}
      {map && <BBoxSelector map={map} />}
      {map && <AisLayer map={map} />}
      {map && <DroneZoneLayer map={map} />}
      {map && <AdsbLayer map={map} />}
      {map && <RescueLayer map={map} />}
      {map && <SeaStateLayer map={map} />}
      {map && <EnvAnimLayer map={map} />}
      {map && <TyphoonLayer map={map} />}
      {map && <LocateControl map={map} />}
      {map && <OfflineControl map={map} />}
      {map && <TerritorialLayer map={map} />}
      {map && <WindLayer map={map} />}
      {map && <VisibilityLayer map={map} />}
      {map && <WindFarmLayer map={map} />}
      {map && <MedianLineLayer map={map} />}
      {map && <PortLayer map={map} />}
      {map && <RainRadarLayer map={map} />}
      {map && <RestrictedZoneLayer map={map} />}
      {map && <EnforcementLineLayer map={map} />}
      {map && <SeamarkLayer map={map} />}
      {map && <FairwayLayer map={map} />}
      {map && <CableLayer map={map} />}
      {map && <ShoalLayer map={map} />}
      {map && <RadarLayer map={map} />}
      {map && <WindClutterLayer map={map} />}
      {map && <RadioLayer map={map} />}
      {map && <MicrowaveLayer map={map} />}
      {map && <LookoutLayer map={map} />}
      {map && <IrStationLayer map={map} />}
      {map && <RangeRingLayer map={map} />}
      {map && <InterceptLayer map={map} />}
      {map && <MapFlyTo map={map} />}
      {map && <BrightSpotLayer map={map} />}
      {map && <SavedCoordsLayer map={map} />}
      {map && <PoiLayer map={map} />}
      {map && <SearchMarkerLayer map={map} />}
      {map && <MeasureLayer map={map} />}
      {map && <MapInfoBar map={map} />}
      {map && <PickCoordLayer map={map} />}
    </div>
  )
}
