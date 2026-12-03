import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickCoordLines } from './pickCoord.ts'

test('點地圖看座標：十進位、度分、度分秒', () => {
  const r = pickCoordLines(24.5, 120.6, null, 'nm')
  assert.equal(r.decimal, '24.50000, 120.60000')
  assert.equal(r.copyText, r.decimal)
  assert.match(r.ddm, /24°30\.000'N/)
  assert.match(r.ddm, /120°36\.000'E/)
  assert.match(r.dms, /24°30'00(\.0)?"N/)
  assert.equal(r.fromMe, null, '沒有 GPS 就不顯示距離方位')
})

test('有 GPS：距我多遠、方位（三位數、加中文方向）', () => {
  // 正東約 10.1 公里＝5.5 浬
  const e = pickCoordLines(24.5, 120.6, { lat: 24.5, lng: 120.5 }, 'nm')
  assert.match(e.fromMe ?? '', /^距我 5\.5 浬、方位 090°（東）$/)
  // 正南很近：1 浬內顯示到小數兩位
  const s = pickCoordLines(24.495, 120.5, { lat: 24.5, lng: 120.5 }, 'nm')
  assert.match(s.fromMe ?? '', /^距我 0\.30 浬、方位 180°（南）$/)
  // 單位跟設定走
  assert.match(pickCoordLines(24.5, 120.6, { lat: 24.5, lng: 120.5 }, 'km').fromMe ?? '', /10\.1 km/)
})
