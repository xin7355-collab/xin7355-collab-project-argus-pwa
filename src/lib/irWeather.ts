// ── 紅外線站台用的「目前天氣、海況」（Open-Meteo，免金鑰，一次一個座標）────────
//
// 天候折減要能見度、濕度、氣溫、雨量；浪遮要浪高與週期。各抓一次就好（不是一直更新），
// 抓不到就丟錯，訊息講清楚「先用預設」——不默默拿假資料算。
// 能見度在 Open-Meteo 只有逐時（不在 current），跟 visibility.ts 一樣取「現在這一小時」。

import type { IrWeather } from './irStation.ts'

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

const WEATHER = 'https://api.open-meteo.com/v1/forecast'
const MARINE = 'https://marine-api.open-meteo.com/v1/marine'

async function getJson(url: string, fetchImpl: FetchLike, what: string): Promise<Record<string, unknown>> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 10_000)
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal })
    if (res.status === 429) throw new Error(`${what}：天氣服務暫時限流，過一分鐘再按`)
    if (!res.ok) throw new Error(`${what}：天氣服務回 ${res.status}，先用下拉選單的天氣`)
    return (await res.json()) as Record<string, unknown>
  } catch (e) {
    if (e instanceof Error && e.message.startsWith(what)) throw e
    throw new Error(`${what}：連不到天氣服務（需要連網），先用下拉選單的天氣`)
  } finally {
    clearTimeout(timer)
  }
}

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** 目前天氣（能見度 km、濕度 %、氣溫 °C、雨量 mm/h）。 */
export async function fetchIrWeatherNow(lat: number, lng: number, fetchImpl: FetchLike = (u, i) => fetch(u, i), now = Date.now()): Promise<IrWeather & { at: number }> {
  const url =
    `${WEATHER}?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}` +
    `&current=temperature_2m,relative_humidity_2m,precipitation&hourly=visibility&forecast_days=1&timezone=UTC`
  const j = await getJson(url, fetchImpl, '抓目前天氣')
  const cur = (j.current ?? {}) as Record<string, unknown>
  const hourly = (j.hourly ?? {}) as { time?: unknown[]; visibility?: unknown[] }
  const hour = new Date(now).toISOString().slice(0, 13)
  const times = Array.isArray(hourly.time) ? hourly.time : []
  let idx = times.findIndex((t) => typeof t === 'string' && t.slice(0, 13) === hour)
  if (idx < 0) idx = 0
  const vis = Array.isArray(hourly.visibility) ? hourly.visibility[idx] : undefined
  if (!fin(cur.temperature_2m) || !fin(cur.relative_humidity_2m) || !fin(vis)) {
    throw new Error('抓目前天氣：回來的資料缺欄位，先用下拉選單的天氣')
  }
  const rain = fin(cur.precipitation) ? cur.precipitation : 0
  const visKm = Math.max(0.05, vis / 1000)
  return {
    id: 'live',
    label: `目前天氣（能見度 ${visKm >= 10 ? Math.round(visKm) : visKm.toFixed(1)} 公里、濕度 ${Math.round(cur.relative_humidity_2m)}%）`,
    visKm,
    rh: cur.relative_humidity_2m,
    tempC: cur.temperature_2m,
    rainMmH: rain,
    at: now,
  }
}

/** 目前海況（浪高 m、週期 s）。這個位置不是海（陸地太內側）回 null。 */
export async function fetchSeaNow(lat: number, lng: number, fetchImpl: FetchLike = (u, i) => fetch(u, i)): Promise<{ waveM: number; periodS: number } | null> {
  const url = `${MARINE}?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&current=wave_height,wave_period`
  const j = await getJson(url, fetchImpl, '抓目前海況')
  const cur = (j.current ?? {}) as Record<string, unknown>
  if (!fin(cur.wave_height)) return null
  return { waveM: Math.max(0, cur.wave_height), periodS: fin(cur.wave_period) && cur.wave_period > 0 ? cur.wave_period : 6 }
}
