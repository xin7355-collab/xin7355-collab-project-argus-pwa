import { useEffect } from 'react'
import L from 'leaflet'
import { useTacticalStore } from '../store/tacticalStore'
import { stationRanges, irTarget, irWeather, irContrast, type IrStation } from '../lib/irStation'
import { lookupAt, coverageOutline, sensorDri, CLASS_INFO, CLS } from '../lib/viewshed'
import { metersPerDeg } from '../lib/irObstacles'
import { manualKind } from '../lib/irManual'
import { displayOf } from '../lib/irCompute'
import { formatDist } from '../lib/units'

const ATTRIBUTION = '紅外線涵蓋：地形 AWS Terrain Tiles；建物樹林 © OpenStreetMap 貢獻者'
const COLOR = '#fb923c'
const VIS_COLOR = '#38bdf8'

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
 * 🌡️ 紅外線站台圖層：站台記號、轉動範圍的扇形邊線、涵蓋圖（缺角或照原因上色）、
 * 缺角外框（每個方位最遠看得到的地方）、手畫的障礙物與盲區；
 * 點地圖任一點跳出「看不看得到、被什麼擋」，擋點用 ✕ 標出。畫手動障礙物時，點地圖改成加點。
 */
export function IrStationLayer({ map }: { map: L.Map }) {
  const show = useTacticalStore((s) => s.showIr)
  const stations = useTacticalStore((s) => s.irStations)
  const settings = useTacticalStore((s) => s.irSettings)
  const coverage = useTacticalStore((s) => s.irCoverage)
  const manual = useTacticalStore((s) => s.irManual)
  const draw = useTacticalStore((s) => s.irDraw)
  const unit = useTacticalStore((s) => s.distUnit)
  const opacity = settings.overlayOpacity
  const visible = show || draw !== null
  const drawing = draw !== null

  // 站台記號＋扇形；還沒算過的站畫虛線圓（偵測距離）
  useEffect(() => {
    if (!visible) return
    const g = L.layerGroup().addTo(map)
    const target = irTarget(settings.targetId)
    const weather = irWeather(settings)
    const contrast = irContrast(settings.contrastId)
    const computed = new Set(coverage?.runs.map((r) => r.station.id) ?? [])
    const km = (m: number) => formatDist(m / 1000, unit, m < 1852 ? 2 : 1)
    for (const s of stations) {
      const c = s.off ? '#64748b' : COLOR
      const rg = stationRanges(s, target, weather, contrast)
      const vis = settings.sensor !== 'thermal' && rg.visible
      const R = Math.min(settings.sensor === 'visible' && rg.visible ? rg.visible.d : vis ? Math.max(rg.thermal.d, rg.visible!.d) : rg.thermal.d, 40_000)
      if (!s.off && !computed.has(s.id) && s.panWidthDeg >= 360) {
        L.circle([s.lat, s.lng], { radius: R, color: c, weight: 1.5, dashArray: '5 5', fill: false, interactive: false }).addTo(g)
      }
      if (!s.off && s.panWidthDeg < 360) {
        const pts: [number, number][] = [[s.lat, s.lng]]
        const a0 = s.panCenterDeg - s.panWidthDeg / 2
        for (let k = 0; k <= 24; k++) pts.push(offset(s, R, a0 + (s.panWidthDeg * k) / 24))
        pts.push([s.lat, s.lng])
        L.polyline(pts, { color: c, weight: 1.5, dashArray: '5 5', opacity: computed.has(s.id) ? 0.5 : 0.9, interactive: false }).addTo(g)
      }
      const m = L.marker([s.lat, s.lng], {
        icon: L.divIcon({
          className: '',
          html: `<div class="ir-marker" style="border-color:${c}">🌡️<div class="ir-label" style="color:${c}">${esc(s.name)}<br/>${s.off ? '（關閉）' : km(R)}</div></div>`,
          iconSize: [30, 30],
          iconAnchor: [15, 15],
        }),
      })
      m.bindPopup(() => popupForStation(s, rg, km, target.label))
      m.addTo(g)
    }
    return () => {
      g.remove()
    }
  }, [visible, stations, settings, coverage, unit, map])

  // 涵蓋圖＋缺角外框
  useEffect(() => {
    if (!show || !coverage) return
    const g = L.layerGroup().addTo(map)
    L.imageOverlay(coverage.imageUrl, coverage.out.image.bounds, { opacity, interactive: false, className: 'ir-overlay' }).addTo(g)
    // 只畫海上時不畫外框：外框是「每個方位最遠看得到的地方」，會一路畫進內陸
    if (!settings.seaOnly) coverage.out.results.forEach((r) => {
      const dri = sensorDri(r, settings.sensor)
      const out = coverageOutline(r, dri, 1440)
      if (out.length < 3) return
      L.polygon(out, { color: settings.sensor === 'visible' ? VIS_COLOR : COLOR, weight: 2, fill: false, opacity: 0.95, interactive: false, className: 'ir-outline' }).addTo(g)
    })
    map.attributionControl.addAttribution(ATTRIBUTION)
    return () => {
      g.remove()
      map.attributionControl.removeAttribution(ATTRIBUTION)
    }
  }, [show, coverage, opacity, settings.sensor, settings.seaOnly, map])

  // 手畫的障礙物與盲區
  useEffect(() => {
    if (!visible || !manual.length) return
    const g = L.layerGroup().addTo(map)
    for (const m of manual) {
      const info = manualKind(m.kind)
      const blind = m.kind === 'blind'
      const style: L.PolylineOptions = {
        color: blind ? '#e2e8f0' : info.color,
        weight: m.closed ? 2 : 4,
        dashArray: blind ? '6 4' : undefined,
        fillColor: info.color,
        fillOpacity: blind ? 0.45 : 0.3,
        className: 'ir-manual',
        // 畫圖時不能吃掉點擊（不然點在舊的形狀上加不了點）；平常點它只開它自己的說明，不再跳涵蓋說明
        interactive: !drawing,
        bubblingMouseEvents: false,
      }
      const shape = m.closed ? L.polygon(m.pts, style) : L.polyline(m.pts, style)
      shape.bindPopup(() => {
        const box = el('div', undefined, 'line-height:1.45;font-size:12px')
        box.appendChild(el('div', `${info.icon} ${m.name}`, 'font-weight:700'))
        box.appendChild(el('div', `手畫的${info.label}${blind ? '：所有站都算看不到' : `：高 ${m.heightM} m，照實際算影子`}`))
        box.appendChild(el('div', '要刪掉：🌡️ 紅外線站台 →「✏️手動」', 'color:#94a3b8;font-size:11px'))
        return box
      })
      shape.addTo(g)
    }
    return () => {
      g.remove()
    }
  }, [visible, manual, drawing, map])

  // 正在畫：點過的點、連線、（面）回到起點的虛線
  useEffect(() => {
    if (!draw) return
    const g = L.layerGroup().addTo(map)
    const color = manualKind(draw.kind).color
    if (draw.pts.length >= 2) L.polyline(draw.pts, { color: draw.kind === 'blind' ? '#e2e8f0' : color, weight: 3, interactive: false }).addTo(g)
    if (draw.closed && draw.pts.length >= 3) L.polyline([draw.pts[draw.pts.length - 1], draw.pts[0]], { color: '#e2e8f0', weight: 2, dashArray: '4 4', interactive: false }).addTo(g)
    draw.pts.forEach((p, i) =>
      L.circleMarker(p, { radius: i === 0 ? 6 : 4, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1, interactive: false, className: 'ir-draw-pt' }).addTo(g),
    )
    const el0 = map.getContainer()
    el0.style.cursor = 'crosshair'
    return () => {
      g.remove()
      el0.style.cursor = ''
    }
  }, [draw, map])

  // 點地圖：畫圖時加點；不然說明這裡看不看得到、被什麼擋（量距離、其他工具開著時讓它們優先）
  useEffect(() => {
    if (!visible) return
    let blockMark: L.Layer | null = null
    const clearMark = () => {
      blockMark?.remove()
      blockMark = null
    }
    const km = (m: number) => formatDist(m / 1000, unit, m < 1852 ? 2 : 1)
    const onClick = (e: L.LeafletMouseEvent) => {
      const st = useTacticalStore.getState()
      if (st.measuring || st.openTool === 'pickcoord') return
      if (st.irDraw) {
        st.addIrDrawPoint([e.latlng.lat, e.latlng.lng])
        return
      }
      const cov = st.irCoverage
      if (!st.showIr || !cov || st.openTool || st.mode === 'rescue') return
      const display = displayOf(st.irSettings)
      const hit = lookupAt(cov.out.results, e.latlng.lat, e.latlng.lng, display)
      if (!hit.best) return
      clearMark()
      const best = hit.best
      const info = CLASS_INFO[best.cls]
      const box = el('div', undefined, 'line-height:1.45;max-width:16rem;font-size:12px')
      const vis = best.cls === CLS.VIS_I || best.cls === CLS.VIS_R || best.cls === CLS.VIS_D
      const tLabel = irTarget(st.irSettings.targetId).label
      const sensor = display.sensor === 'visible' ? '可見光' : display.sensor === 'both' ? '熱像＋可見光' : '熱像'
      box.appendChild(el('div', `${info.emoji} ${vis ? `${info.label}（${tLabel}・${sensor}）` : info.label}${best.sea ? '・海面' : ''}`, 'font-weight:700;margin-bottom:2px'))
      if (info.hint) box.appendChild(el('div', info.hint, 'color:#94a3b8;font-size:11px'))
      // 點到陸地、又開著「只畫海上」：地圖上那裡是空的，要講為什麼，不然會以為沒算到
      if (!best.sea && st.irSettings.seaOnly) box.appendChild(el('div', '🏝 這裡是陸地：開著「只畫海上」，地圖上不上色', 'color:#fde68a;font-size:11px'))
      for (const h of hit.all) {
        const run = cov.runs[h.station]
        const hi = CLASS_INFO[h.cls]
        const showBlock = h.blockM > 0 && h.cls !== CLS.B_TREE && h.cls !== CLS.B_MANUAL
        const line = `${run.station.name}：距 ${km(h.dM)}、方位 ${Math.round(h.bearingDeg)}°｜${hi.emoji} ${hi.label}${showBlock ? `（擋點在 ${km(h.blockM)} 處）` : ''}`
        box.appendChild(el('div', line, 'margin-top:4px;padding-top:4px;border-top:1px solid #334155'))
      }
      // 盲區：把擋點標出來。這是最有用的資訊：是哪一棟、哪一段林子、哪道稜線
      if (best.blockM > 0 && CLASS_INFO[best.cls].blind && best.cls !== CLS.B_NEAR && best.cls !== CLS.B_SECTOR && best.cls !== CLS.B_MANUAL) {
        const r = cov.out.results[best.station]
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
  }, [visible, unit, map])

  return null
}

function popupForStation(s: IrStation, rg: ReturnType<typeof stationRanges>, km: (m: number) => string, targetLabel: string): HTMLElement {
  const box = el('div', undefined, 'line-height:1.45;max-width:16rem;font-size:12px')
  box.appendChild(el('div', `🌡️ ${s.name}`, `font-weight:700;color:${COLOR}`))
  box.appendChild(el('div', `鏡頭離地 ${s.mastM} m｜${s.panWidthDeg >= 360 ? '全周' : `朝 ${s.panCenterDeg}°、範圍 ${s.panWidthDeg}°`}｜最多往下 ${s.maxDepressionDeg}°`))
  box.appendChild(el('div', `🌡️ 熱像（${targetLabel}）：偵測 ${km(rg.thermal.d)}、辨認 ${km(rg.thermal.r)}、識別 ${km(rg.thermal.i)}`))
  box.appendChild(el('div', rg.spec ? `（規格 ${km(rg.spec.geom.d)}；天氣折減後）` : '（自己填的距離）', 'color:#94a3b8;font-size:11px'))
  if (rg.visible) box.appendChild(el('div', `📷 可見光：偵測 ${km(rg.visible.d)}、辨認 ${km(rg.visible.r)}、識別 ${km(rg.visible.i)}`))
  if (s.blindSectors?.length) box.appendChild(el('div', `🚫 遮蔽方位 ${s.blindSectors.map((b) => `${Math.round(b.fromDeg)}°～${Math.round(b.toDeg)}°`).join('、')}`))
  if (s.off) box.appendChild(el('div', '目前關閉：到 🌡️ 面板打開', 'color:#94a3b8'))
  return box
}
