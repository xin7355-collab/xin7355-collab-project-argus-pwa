import { useEffect, useState } from 'react'
import L from 'leaflet'
import { useTacticalStore } from '../store/tacticalStore'
import { isSentinelConfigured } from '../lib/sentinel'

/**
 * 畫面資訊條：即時顯示「畫面中心座標」，以及（光學模式）目前影像的時間注記，
 * 讓回放歷史影像時清楚知道「這張是哪時候的」。位於搜尋列下方左側。
 */
export function MapInfoBar({ map }: { map: L.Map }) {
  const mode = useTacticalStore((s) => s.mode)
  const opticalSource = useTacticalStore((s) => s.opticalSource)
  const observationDate = useTacticalStore((s) => s.observationDate)
  const opticalRadar = useTacticalStore((s) => s.opticalRadar)
  const setMapView = useTacticalStore((s) => s.setMapView)
  const vessels = useTacticalStore((s) => s.vessels)
  const aisUsable = useTacticalStore((s) => s.aisUsable)
  const aisAgeMs = useTacticalStore((s) => s.aisAgeMs)
  // 涵蓋圖只畫海上時，地圖上直接講：陸地上空白不是「沒算到」
  const radarSea = useTacticalStore(
    (s) => s.showRadar && s.radarSeaOnly && !(s.secureHasLock && !s.secureUnlocked) && s.radarSites.some((x) => !x.off),
  )
  const irSea = useTacticalStore((s) => s.showIr && s.irSettings.seaOnly && s.irCoverage !== null)
  const [center, setCenter] = useState<{ lat: number; lng: number; zoom: number }>(() => {
    const c = map.getCenter()
    return { lat: c.lat, lng: c.lng, zoom: map.getZoom() }
  })

  useEffect(() => {
    const read = () => {
      const c = map.getCenter()
      return { lat: c.lat, lng: c.lng, zoom: map.getZoom() }
    }
    // 左上角座標：拖動中每個畫格最多更新一次，只重畫這一小塊。
    let raf = 0
    const onMove = () => {
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        setCenter(read())
      })
    }
    // 共用的「畫面中心」（各面板「用畫面中心」讀它）：地圖停下來才更新。
    // 以前拖動中每格都寫進共用狀態，17 個訂閱它的元件（含沒打開的面板）跟著每格重算——
    // 實測（CPU 降速 4 倍）拖地圖時最耗時的就是這個，連沒開的日月光照都在重算月亮。
    const onEnd = () => {
      const v = read()
      setCenter(v)
      setMapView(v)
    }
    onEnd()
    map.on('move', onMove)
    map.on('moveend zoomend', onEnd)
    return () => {
      cancelAnimationFrame(raf)
      map.off('move', onMove)
      map.off('moveend zoomend', onEnd)
    }
  }, [map, setMapView])

  const coord = `${fmt(center.lat)}${center.lat >= 0 ? 'N' : 'S'} ${fmt(center.lng)}${center.lng >= 0 ? 'E' : 'W'}`

  // 影像時間注記：如實反映「當下地圖真正掛的那一層」，而非使用者挑的來源鈕。
  // 有 Sentinel 金鑰時，光學模式畫的一定是 Sentinel（真實日期），不是免金鑰鑲嵌。
  let imgTime: string | null = null
  if (mode === 'optical') {
    if (isSentinelConfigured()) {
      imgTime = opticalRadar
        ? `📡 ${observationDate} 前後 · Sentinel-1 雷達（穿雲/非真彩）`
        : `📅 ≤${observationDate} · Sentinel-2 10m（近10日最少雲一景 · 過境約上午10–11時 · 非即時）`
    } else if (opticalSource === 'nasa') imgTime = `📅 影像 ${observationDate}（VIIRS/MODIS 當日）`
    else if (opticalSource === 'eox') imgTime = '📅 Sentinel-2 無雲 2023 年合成（非每日）'
    else if (opticalSource === 'ocean') imgTime = '🌊 海底地形（非時間性）'
    else imgTime = '📅 高解析空拍鑲嵌（Esri · 非即時、非單一日期）'
  }

  // AIS 船位新不新，要常駐顯示而不是只丟一行狀態提示——提示幾秒就收起、也會被後面的
  // 訊息蓋掉，但「這些船位是幾小時前的」是看地圖時隨時都要知道的事。
  // 實測確認過：AIS 連線可能握手成功後就沉默，船位會一直停在舊位置。
  let aisAge = ''
  if (vessels.length > 0 && !aisUsable) {
    const min = aisAgeMs === null ? null : Math.round(aisAgeMs / 60000)
    aisAge =
      min === null
        ? '⚠ AIS 船位：尚未收到更新，畫面上的船位不可當即時用'
        : `⚠ AIS 船位已 ${min < 60 ? `${min} 分鐘` : `${Math.round(min / 60)} 小時`}未更新，不是即時`
  }

  return (
    <div className="map-info-pos pointer-events-none absolute left-3 z-[1000] flex flex-col gap-0.5">
      <span className="w-fit rounded bg-slate-900/80 px-2 py-0.5 font-mono text-[0.6875rem] text-tactical-cyan">
        ✛ 畫面中心 {coord} · z{Math.round(center.zoom)}
      </span>
      {(radarSea || irSea) && (
        <span className="w-fit rounded bg-slate-900/80 px-2 py-0.5 text-[0.6875rem] text-sky-200">
          🌊 {[radarSea ? '雷達' : '', irSea ? '紅外線' : ''].filter(Boolean).join('、')}涵蓋只畫海上，陸地不畫
        </span>
      )}
      {imgTime && (
        <span className="w-fit rounded bg-slate-900/80 px-2 py-0.5 font-mono text-[0.625rem] text-amber-300">{imgTime}</span>
      )}
      {aisAge && (
        <span className="w-fit rounded bg-slate-900/80 px-2 py-0.5 font-mono text-[0.625rem] text-tactical-alert">{aisAge}</span>
      )}
    </div>
  )
}

function fmt(v: number): string {
  return Math.abs(v).toFixed(4)
}
