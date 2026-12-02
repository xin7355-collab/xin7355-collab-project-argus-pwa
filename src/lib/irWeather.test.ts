import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fetchIrWeatherNow, fetchSeaNow } from './irWeather.ts'

const json = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status })

test('目前天氣：取現在這一小時的能見度，換成公里', async () => {
  const now = Date.parse('2026-12-02T05:20:00Z')
  const w = await fetchIrWeatherNow(
    24.2,
    120.45,
    json({
      current: { temperature_2m: 21.5, relative_humidity_2m: 88, precipitation: 0.4 },
      hourly: { time: ['2026-12-02T04:00', '2026-12-02T05:00', '2026-12-02T06:00'], visibility: [24000, 3200, 9000] },
    }),
    now,
  )
  assert.equal(w.visKm, 3.2)
  assert.equal(w.rh, 88)
  assert.equal(w.tempC, 21.5)
  assert.equal(w.rainMmH, 0.4)
  assert.equal(w.id, 'live')
  assert.match(w.label, /能見度 3\.2 公里/)
})

test('目前天氣：缺欄位、限流、連不到都要丟「先用下拉選單」的錯，不拿假資料算', async () => {
  await assert.rejects(fetchIrWeatherNow(24, 120, json({ current: {} })), /缺欄位.*下拉選單/)
  await assert.rejects(fetchIrWeatherNow(24, 120, json({ reason: 'limit' }, 429)), /限流/)
  await assert.rejects(
    fetchIrWeatherNow(24, 120, async () => {
      throw new TypeError('Failed to fetch')
    }),
    /連不到天氣服務.*下拉選單/,
  )
})

test('目前海況：有浪高就回；陸地（沒浪高）回 null；沒週期用 6 秒', async () => {
  assert.deepEqual(await fetchSeaNow(24, 120, json({ current: { wave_height: 1.4, wave_period: 7.5 } })), { waveM: 1.4, periodS: 7.5 })
  assert.deepEqual(await fetchSeaNow(24, 120, json({ current: { wave_height: 0.8 } })), { waveM: 0.8, periodS: 6 })
  assert.equal(await fetchSeaNow(24, 120, json({ current: { wave_height: null } })), null)
})
