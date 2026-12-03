import { test } from 'node:test'
import assert from 'node:assert/strict'
import { demPixelFor, maskLand, circleRing, ringBounds, rgba } from './seaMask.ts'
import { distanceKm } from './windRadar.ts'

test('陸地（高度 > 0）透明、海（≤ 0）留著；讀不到高度也不畫；本來就透明的不算', () => {
  // 2×2：左上海、右上陸、左下讀不到、右下本來就透明
  const px = new Uint8ClampedArray([9, 9, 9, 200, 9, 9, 9, 200, 9, 9, 9, 200, 9, 9, 9, 0])
  const h = [-3, 12, Number.NaN, -1]
  const kept = maskLand(px, 2, 2, (x, y) => h[y * 2 + x])
  assert.equal(kept, 1)
  assert.deepEqual([px[3], px[7], px[11], px[15]], [200, 0, 0, 0])
  // 剛好 0 公尺算海（跟紅外線視域的 SEA_BIT 同一個判斷）
  const one = new Uint8ClampedArray([1, 1, 1, 255])
  assert.equal(maskLand(one, 1, 1, () => 0), 1)
})

test('地圖圖磚的像素對到地形圖磚：第 12 層以內一對一，放大後拿第 12 層那張的一部分', () => {
  assert.deepEqual(demPixelFor(10, 853, 445, 17, 200, 12), { zD: 10, xD: 853, yD: 445, ix: 17, iy: 200 })
  // 第 14 層 (x,y)=(13650,7123) 在第 12 層是 (3412,1780) 的右下那一塊：x%4=2、y%4=3
  const q = demPixelFor(14, 13650, 7123, 0, 255, 12)
  assert.deepEqual([q.zD, q.xD, q.yD], [12, 3412, 1780])
  assert.deepEqual([q.ix, q.iy], [128, 255])
  // 同一張地圖圖磚的每個像素都落在同一張地形圖磚
  const a = demPixelFor(14, 13650, 7123, 0, 0, 12)
  const b = demPixelFor(14, 13650, 7123, 255, 255, 12)
  assert.deepEqual([a.xD, a.yD], [b.xD, b.yD])
})

test('圓轉多邊形：每個頂點離圓心都是半徑；範圍包得住', () => {
  const ring = circleRing(24.5, 120.6, 44448, 64)
  assert.equal(ring.length, 64)
  for (const [la, ln] of ring) assert.ok(Math.abs(distanceKm(24.5, 120.6, la, ln) - 44.448) < 0.05)
  const [s, w, n, e] = ringBounds(ring)
  assert.ok(s < 24.2 && n > 24.8 && w < 120.2 && e > 121.0)
})

test('顏色加透明度', () => {
  assert.equal(rgba('#22d3ee', 0.2), 'rgba(34,211,238,0.2)')
  assert.equal(rgba('壞掉', 0.5), 'rgba(245,158,11,0.5)')
})
