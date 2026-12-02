// 紅綠證明：使用者回報「地形高程取得失敗，可能是網路或高程服務暫時限流」。
//
// 實測（scripts/probe-dem.mjs，GitHub Actions）：Open-Meteo 一次 100 個座標連續送，
// 第 7 次（累計 700 點）起回 429「Minutely API request limit exceeded」——免費額度每分鐘 600，照座標數計。
// 地形遮蔽一次約 1,000 點，所以一按就一定撞到。
//
// 這支測試把假伺服器做成跟實測一樣：Open-Meteo 每分鐘 600 個座標；AWS 地形圖磚照常回。
// 舊程式（全部向 Open-Meteo 要）在這裡會失敗；改用地形圖磚後要成功。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { terrainCoverage } from './terrain.ts'
import { terrariumPng } from './pngFixture.ts'

test('地形遮蔽：Open-Meteo 照實測限流（每分鐘 600 個座標）時，照樣算得出來', async () => {
  const flat = await terrariumPng(() => 12) // 全部 12 公尺的平地
  let omLocations = 0
  let omRejected = 0
  let tileHits = 0
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('api.open-meteo.com')) {
      const n = (new URL(url).searchParams.get('latitude') ?? '').split(',').filter(Boolean).length
      omLocations += n
      if (omLocations > 600) {
        omRejected++
        return new Response(
          JSON.stringify({ reason: 'Minutely API request limit exceeded. Please try again in one minute.', error: true }),
          {
            status: 429,
          },
        )
      }
      const arr = Array.from({ length: n }, () => ({ elevation: 12 }))
      return new Response(JSON.stringify(n === 1 ? arr[0] : arr), { status: 200 })
    }
    if (url.includes('elevation-tiles-prod/terrarium/')) {
      tileHits++
      return new Response(flat as Uint8Array<ArrayBuffer>, { status: 200, headers: { 'content-type': 'image/png' } })
    }
    throw new TypeError(`測試沒有準備這個網址：${url}`)
  }) as typeof fetch
  try {
    const poly = await terrainCoverage({ lat: 24.25, lng: 120.52, antennaM: 30, targetM: 1.5, maxKm: 40 })
    assert.ok(poly.length >= 36, `每個方位都要有點，實得 ${poly.length}`)
    assert.equal(omRejected, 0, '不該再被 Open-Meteo 限流擋下')
    assert.ok(tileHits > 0, '應該改讀地形圖磚')
  } finally {
    globalThis.fetch = realFetch
  }
})
