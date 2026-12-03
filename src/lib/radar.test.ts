import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeRadarSite, withMaxRangeAll, shorterThanSpec, radarCoverage } from './radar.ts'

// 假站：座標隨便放在海峽中間，不代表任何真實雷達
const low = normalizeRadarSite({ id: 'a', name: '低天線', lat: 24, lng: 120, antennaM: 10, siteElevM: 0, targetM: 2 })
const high = normalizeRadarSite({ id: 'b', name: '山頂', lat: 24.1, lng: 120.1, antennaM: 30, siteElevM: 400, targetM: 2 })
const off = normalizeRadarSite({ id: 'c', name: '關掉的', lat: 24.2, lng: 120.2, antennaM: 5, siteElevM: 0, off: true })

test('一次改全部雷達站的量程：每站都改、其他欄位不動', () => {
  const next = withMaxRangeAll([low, high, off], 44.448)
  assert.deepEqual(next.map((s) => s.maxRangeKm), [44.448, 44.448, 44.448])
  assert.deepEqual(next.map((s) => s.id), ['a', 'b', 'c'])
  assert.equal(next[0].antennaM, 10)
  assert.equal(low.maxRangeKm !== 44.448, true, '原本的清單不能被改到')
})

test('套用後實際涵蓋比量程短的站要點名（天線低被地平線卡住）；關掉的站不算', () => {
  const next = withMaxRangeAll([low, high, off], 44.448)
  const short = shorterThanSpec(next)
  assert.deepEqual(short.map((x) => [x.site.name, x.limit]), [['低天線', 'horizon']])
  assert.ok(short[0].km < 44.448 && Math.abs(short[0].km - radarCoverage(next[0]).km) < 1e-9)
  // 山頂站地平線遠超過 24 浬，照量程畫
  assert.equal(radarCoverage(next[1]).limit, 'spec')
})
