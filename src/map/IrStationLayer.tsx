import { useEffect } from 'react'
import L from 'leaflet'
import { useTacticalStore } from '../store/tacticalStore'
import { stationDri, irTarget, irWeather, irContrast, type IrStation } from '../lib/irStation'
import { lookupAt, CLASS_INFO, CLS } from '../lib/viewshed'
import { metersPerDeg } from '../lib/irObstacles'
import { formatDist } from '../lib/units'

const ATTRIBUTION = '紅外線涵蓋：地形 AWS Terrain Tiles；建物樹林 © OpenStreetMap 貢獻者'
const COLOR = '#fb923c'

/** 站台座標系的一點（距離 m、方位度）→ [緯度, 經度]。 */
function offset(s: { lat: number; lng: number }, distM: number, brgDeg: number): [number, number] {
  const { mLat, mLng } = metersPerDeg(s.lat)
  const t = (brgDeg * Math.PI) / 180
  return [s.lat + (distM * Math.cos(t)) / mLat, s.lng + (distM * Math.sin(t)) / mLng]
}

function el(tag: string, text?: string, css?: string): HTMLElement {
  const e = document.createElement(tag)
  if (text !== undefined) e.textContent = text
  if (css) e.style.cssText = css
  return e
}

/** 站名是使用者輸入的：放進 divIcon 的 HTML 前先轉義。 */
const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/**
 * 🌡️ 紅外線站台圖層：站台記號、轉動範圍的扇形邊線、算好的涵蓋與盲區圖（一張 Web Mercator 圖）；
 * 點地圖任一點跳出「看不看得到、被什麼擋」，擋點用 ✕ 標在地圖上。機敏鎖鎖著時什麼都不畫。
 */
export function IrStationLayer({ map }: { map: L.Map }) {
  const show = useTacticalStore((s) => s.showIr)
  const locked = useTacticalStore((s) => s.secureHasLock && !s.secureUnlocked)
  const stations = useTacticalStore((s) => s.irStations)
  const settings = useTacticalStore((s) => s.irSettings)
  const coverage = useTacticalStore((s) => s.irCoverage)
  const unit = useTacticalStore((s) => s.distUnit)
  const opacity = useTacticalStore((s) => s.irSettings.overlayOpacity)

  // 站台記號＋扇形；還沒算過的站畫虛線圓（照天氣折減後的偵測距離）
  useEffect(() => {
    if (!show || locked) return
    const g = L.layerGroup().addTo(map)
    const target = irTarget(settings.targetId)
    const weather = irWeather(settings)
    const contrast = irContrast(settings.contrastId)
    const computed = new Set(coverage?.runs.map((r) => r.station.id) ?? [])
    const km = (m: number) => formatDist(m / 1000, unit, m < 1852 ? 2 : 1)
    for (const s of stations) {
      const c = s.off ? '#64748b' : COLOR
      const d = stationDri(s, target, weather, contrast)
      const R = Math.min(d.eff.d, 40_000)
      if (!s.off && !computed.has(s.id)) {
        if (s.panWidthDeg >= 360) L.circle([s.lat, s.lng], { radius: R, color: c, weight: 1.5, dashArray: '5 5', fill: false, interactive: false }).addTo(g)
      }
      if (!s.off && s.panWidthDeg < 360) {
        const pts: [number, number][] = [[s.lat, s.lng]]
        const a0 = s.panCenterDeg - s.panWidthDeg / 2
        for (let k = 0; k <= 24; k++) pts.push(offset(s, R, a0 + (s.panWidthDeg * k) / 24))
        pts.push([s.lat, s.lng])
        L.polyline(pts, { color: c, weight: 1.5, dashArray: computed.has(s.id) ? undefined : '5 5', opacity: 0.9, interactive: false }).addTo(g)
      }
      const m = L.marker([s.lat, s.lng], {
        icon: L.divIcon({
          className: '',
          html: `<div class="ir-marker" style="border-color:${c}">🌡️<div class="ir-label" style="color:${c}">${esc(s.name)}<br/>${s.off ? '（關閉）' : km(R)}</div></div>`,
          iconSize: [30, 30],
          iconAnchor: [15, 15],
        }),
      })
      m.bindPopup(() => popupForStation(s, d, km, target.label))
      m.addTo(g)
    }
    return () => {
      g.remove()
    }
  }, [show, locked, stations, settings, coverage, unit, map])

  // 涵蓋與盲區圖
  useEffect(() => {
    if (!show || locked || !coverage) return
    const ov = L.imageOverlay(coverage.imageUrl, coverage.out.image.bounds, { opacity, interactive: false, className: 'ir-overlay' })
    ov.addTo(map)
    map.attributionControl.addAttribution(ATTRIBUTION)
    return () => {
      ov.remove()
      map.attributionControl.removeAttribution(ATTRIBUTION)
    }
  }, [show, locked, coverage, opacity, map])

  // 點地圖：這裡看不看得到、被什麼擋（量距離、其他工具開著時讓它們優先）
  useEffect(() => {
    if (!show || locked || !coverage) return
    let blockMark: L.Layer | null = null
    const clearMark = () => {
      blockMark?.remove()
      blockMark = null
    }
    const km = (m: number) => formatDist(m / 1000, unit, m < 1852 ? 2 : 1)
    const onClick = (e: L.LeafletMouseEvent) => {
      const st = useTacticalStore.getState()
      if (st.measuring || st.openTool || st.mode === 'rescue') return
      const hit = lookupAt(coverage.out.results, e.latlng.lat, e.latlng.lng)
      if (!hit.best) return
      clearMark()
      const best = hit.best
      const info = CLASS_INFO[best.cls]
      const box = el('div', undefined, 'line-height:1.45;max-width:16rem;font-size:12px')
      const vis = best.cls === CLS.VIS_I || best.cls === CLS.VIS_R || best.cls === CLS.VIS_D
      const tLabel = irTarget(st.irSettings.targetId).label
      box.appendChild(el('div', `${info.emoji} ${vis ? `${info.label}（${tLabel}）` : info.label}${best.sea ? '・海面' : ''}`, 'font-weight:700;margin-bottom:2px'))
      if (info.hint) box.appendChild(el('div', info.hint, 'color:#94a3b8;font-size:11px'))
      for (const h of hit.all) {
        const run = coverage.runs[h.station]
        const hi = CLASS_INFO[h.cls]
        const line = `${run.station.name}：距 ${km(h.dM)}、方位 ${Math.round(h.bearingDeg)}°｜${hi.emoji} ${hi.label}${h.blockM > 0 && h.cls !== CLS.B_TREE ? `（擋點在 ${km(h.blockM)} 處）` : ''}`
        box.appendChild(el('div', line, 'margin-top:4px;padding-top:4px;border-top:1px solid #334155'))
      }
      // 盲區：把擋點標出來（最有用的資訊——是哪一棟、哪一段林子、哪道稜線）
      if (best.blockM > 0 && CLASS_INFO[best.cls].blind && best.cls !== CLS.B_NEAR && best.cls !== CLS.B_SECTOR) {
        const r = coverage.out.results[best.station]
        const p = offset(r, best.blockM, best.bearingDeg)
        blockMark = L.marker(p, {
          interactive: false,
          icon: L.divIcon({ className: '', html: '<div class="ir-block">✕</div>', iconSize: [22, 22], iconAnchor: [11, 11] }),
        }).addTo(map)
        box.appendChild(el('div', '✕＝擋住視線的那一點', 'margin-top:4px;color:#fca5a5;font-size:11px'))
      }
      L.popup({ maxWidth: 280 }).setLatLng(e.latlng).setContent(box).openOn(map).once('remove', clearMark)
    }
    map.on('click', onClick)
    return () => {
      map.off('click', onClick)
      clearMark()
    }
  }, [show, locked, coverage, unit, map])

  return null
}

function popupForStation(s: IrStation, d: ReturnType<typeof stationDri>, km: (m: number) => string, targetLabel: string): HTMLElement {
  const box = el('div', undefined, 'line-height:1.45;max-width:16rem;font-size:12px')
  box.appendChild(el('div', `🌡️ ${s.name}`, `font-weight:700;color:${COLOR}`))
  box.appendChild(el('div', `鏡頭離地 ${s.mastM} m｜${s.panWidthDeg >= 360 ? '全周' : `朝 ${s.panCenterDeg}°、範圍 ${s.panWidthDeg}°`}｜最多往下 ${s.maxDepressionDeg}°`))
  box.appendChild(el('div', `${targetLabel}：偵測 ${km(d.eff.d)}、辨認 ${km(d.eff.r)}、識別 ${km(d.eff.i)}`))
  box.appendChild(el('div', `（規格 ${km(d.geom.d)}；天氣折減後）`, 'color:#94a3b8;font-size:11px'))
  if (s.off) box.appendChild(el('div', '目前關閉：到 🌡️ 面板打開', 'color:#94a3b8'))
  return box
}
