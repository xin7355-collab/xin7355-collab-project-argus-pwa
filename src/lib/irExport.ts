// ── 紅外線涵蓋匯出成 KML（Google Earth、Google 我的地圖都開得了）──────────────
//
// 給同事、寫報告用：每站的位置、涵蓋外框（缺角形狀，見 viewshed.ts coverageOutline）、
// 手畫的障礙物與盲區。檔案只在手機上產生、用分享選單存或傳，不上傳到任何地方。
// 外框只有「每個方位最遠看得到」那一圈；中間零星的小洞（低窪、樹後）KML 裡沒有，以 App 圖上為準。

import type { ManualShape } from './irManual.ts'

export interface KmlStation {
  name: string
  lat: number
  lng: number
  /** 涵蓋外框（[緯度, 經度]）；空的＝這個鏡頭這站沒有。 */
  outline: [number, number][]
  note: string
}

const esc = (t: string) => t.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!)

/** KML 座標是「經度,緯度」，而且環要封口。 */
function coords(pts: [number, number][], close: boolean): string {
  const list = close && pts.length && (pts[0][0] !== pts[pts.length - 1][0] || pts[0][1] !== pts[pts.length - 1][1]) ? [...pts, pts[0]] : pts
  return list.map(([la, ln]) => `${ln.toFixed(6)},${la.toFixed(6)},0`).join(' ')
}

const KIND_STYLE: Record<ManualShape['kind'], string> = { building: 'mBuilding', tree: 'mTree', wall: 'mWall', blind: 'mBlind' }
const KIND_LABEL: Record<ManualShape['kind'], string> = { building: '建物', tree: '樹林／樹排', wall: '牆／堤防', blind: '手畫盲區' }

export function coverageKml(title: string, stations: KmlStation[], manual: ManualShape[]): string {
  const parts: string[] = []
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>`)
  parts.push(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${esc(title)}</name>`)
  // KML 顏色是 aabbggrr
  parts.push(`<Style id="cov"><LineStyle><color>ff3c9ffb</color><width>2</width></LineStyle><PolyStyle><color>553c9ffb</color></PolyStyle></Style>`)
  parts.push(`<Style id="mBuilding"><LineStyle><color>ff2626dc</color><width>2</width></LineStyle><PolyStyle><color>662626dc</color></PolyStyle></Style>`)
  parts.push(`<Style id="mTree"><LineStyle><color>ffed3a7c</color><width>2</width></LineStyle><PolyStyle><color>66ed3a7c</color></PolyStyle></Style>`)
  parts.push(`<Style id="mWall"><LineStyle><color>ffb672f4</color><width>3</width></LineStyle><PolyStyle><color>66b672f4</color></PolyStyle></Style>`)
  parts.push(`<Style id="mBlind"><LineStyle><color>ff000000</color><width>2</width></LineStyle><PolyStyle><color>88000000</color></PolyStyle></Style>`)
  for (const s of stations) {
    parts.push(`<Placemark><name>${esc(s.name)}</name><description>${esc(s.note)}</description><Point><coordinates>${s.lng.toFixed(6)},${s.lat.toFixed(6)},0</coordinates></Point></Placemark>`)
    if (s.outline.length >= 3)
      parts.push(
        `<Placemark><name>${esc(`${s.name} 涵蓋範圍`)}</name><styleUrl>#cov</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>${coords(s.outline, true)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`,
      )
  }
  for (const m of manual) {
    const name = `${KIND_LABEL[m.kind]}：${m.name}${m.kind === 'blind' ? '' : `（${m.heightM} m）`}`
    const geom = m.closed
      ? `<Polygon><outerBoundaryIs><LinearRing><coordinates>${coords(m.pts, true)}</coordinates></LinearRing></outerBoundaryIs></Polygon>`
      : `<LineString><coordinates>${coords(m.pts, false)}</coordinates></LineString>`
    parts.push(`<Placemark><name>${esc(name)}</name><styleUrl>#${KIND_STYLE[m.kind]}</styleUrl>${geom}</Placemark>`)
  }
  parts.push(`</Document></kml>`)
  return parts.join('\n')
}
