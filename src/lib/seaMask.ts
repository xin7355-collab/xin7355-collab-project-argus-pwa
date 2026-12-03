// ── 只畫海上：用地形圖磚分海陸，涵蓋圖在陸地上不畫 ─────────────────────────────
//
// 使用者要的是「看外海」的涵蓋：雷達、紅外線往內陸看到哪裡不重要，畫在陸地上反而干擾。
//
// 海陸怎麼分：地形高度 ≤ 0 公尺算海，跟紅外線視域（viewshed.ts 的 SEA_BIT）同一個判斷，
// 兩種站畫出來的海岸線才會一致。地形圖磚本來就在用（紅外線、雷達地形遮蔽），不用另外抓海岸線資料。
// 地形圖磚跟地圖圖磚是同一套切法（Web Mercator、每張 256 格）：第 z 層的地圖格直接對到第 z 層的地形格，
// 像素一對一，不用內插也不會對不齊。地形最細到第 12 層（約 30 公尺），再放大就拿第 12 層那張的一部分。
// 限制：高度剛好 0 的低窪地（部分魚塭、潮間帶）會被當成海；河口、港池也算海。

import { destPoint } from './windRadar.ts'

export interface SeaShape {
  /** 多邊形外框 [緯度, 經度]（圓也先轉成多邊形）。 */
  ring: [number, number][]
  /** 填色（#rrggbb）。 */
  color: string
}

/** 地圖圖磚 (z,x,y) 的第 (px,py) 像素，對到哪一張地形圖磚的哪一格（地形最多到第 zMax 層）。 */
export function demPixelFor(
  z: number,
  x: number,
  y: number,
  px: number,
  py: number,
  zMax: number,
): { zD: number; xD: number; yD: number; ix: number; iy: number } {
  const zD = Math.min(z, zMax)
  const k = 2 ** (z - zD)
  const gx = (x * 256 + px + 0.5) / k
  const gy = (y * 256 + py + 0.5) / k
  const xD = Math.floor(gx / 256)
  const yD = Math.floor(gy / 256)
  return { zD, xD, yD, ix: Math.min(255, Math.floor(gx - xD * 256)), iy: Math.min(255, Math.floor(gy - yD * 256)) }
}

/**
 * 陸地上的像素變透明（高度 > 0；讀不到高度也不畫，不在不知道的地方宣稱有涵蓋）。
 * 回傳留下來（海上）的像素數。
 */
export function maskLand(rgba: Uint8ClampedArray, w: number, h: number, heightAt: (px: number, py: number) => number): number {
  let kept = 0
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const a = (py * w + px) * 4 + 3
      if (!rgba[a]) continue
      const hh = heightAt(px, py)
      if (hh <= 0) kept++
      else rgba[a] = 0 // 陸地，或 NaN（hh <= 0 不成立）
    }
  }
  return kept
}

/** 圓（中心、半徑公尺）→ 多邊形。大半徑時麥卡托會變形，用大地線算頂點再投影才準。 */
export function circleRing(lat: number, lng: number, rM: number, n = 128): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i < n; i++) out.push(destPoint(lat, lng, (i * 360) / n, rM / 1000))
  return out
}

/** 多邊形的範圍 [南, 西, 北, 東]，給圖磚快速判斷「這張根本碰不到」。 */
export function ringBounds(ring: [number, number][]): [number, number, number, number] {
  let s = Infinity
  let w = Infinity
  let n = -Infinity
  let e = -Infinity
  for (const [la, ln] of ring) {
    s = Math.min(s, la)
    n = Math.max(n, la)
    w = Math.min(w, ln)
    e = Math.max(e, ln)
  }
  return [s, w, n, e]
}

/** #rrggbb＋透明度 → rgba()。 */
export function rgba(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m) return `rgba(245,158,11,${a})`
  return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`
}
