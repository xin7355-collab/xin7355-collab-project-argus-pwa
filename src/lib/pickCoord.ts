// ── 點地圖看座標：點的那一點要顯示的幾行字（純函式，畫面和測試共用）─────────────
//
// 十進位給貼到別的 App、度分給對講機報位置（海上習慣）、度分秒給公文。
// 有 GPS 才顯示「距我多遠、什麼方位」；沒有就不顯示，不拿畫面中心假裝是「我」。

import { fmtDDM, fmtDMS } from './coordParse.ts'
import { distanceKm, bearingDeg } from './windRadar.ts'
import { formatDist, type DistUnit } from './units.ts'
import { bearingToText } from './drift.ts'

export interface PickLines {
  decimal: string
  ddm: string
  dms: string
  /** 距我多遠、方位；沒有 GPS 是 null。 */
  fromMe: string | null
  /** 按「複製」時放進剪貼簿的文字。 */
  copyText: string
}

export function pickCoordLines(lat: number, lng: number, own: { lat: number; lng: number } | null, unit: DistUnit): PickLines {
  const decimal = `${lat.toFixed(5)}, ${lng.toFixed(5)}`
  let fromMe: string | null = null
  if (own) {
    const km = distanceKm(own.lat, own.lng, lat, lng)
    const brg = ((bearingDeg(own.lat, own.lng, lat, lng) % 360) + 360) % 360
    const deg = Math.round(brg) % 360
    fromMe = `距我 ${formatDist(km, unit, km < 1.852 ? 2 : 1)}、方位 ${String(deg).padStart(3, '0')}°（${bearingToText(brg)}）`
  }
  return { decimal, ddm: fmtDDM(lat, lng), dms: fmtDMS(lat, lng), fromMe, copyText: decimal }
}
