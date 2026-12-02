// ── OSM 查詢結果存在手機裡（Cache Storage，30 天）──────────────────────
//
// 實測（scripts/probe-osm-obstacles.mjs，GitHub Actions）：紅外線站台周圍 3 公里的建物、樹林、堤防，
// 公共 Overpass 伺服器要 41～55 秒才回（回應只有 0.4～1.3 MB，慢在伺服器端），而且會遇到滿載回 502。
// 站台不會常搬家、建物樹林也不會天天變：抓過一次就存起來，同一個地方之後不用再等，沒訊號也能算。
//
// 用 Cache Storage 而不是 localStorage：一站可能 1 MB 以上，localStorage 只有約 5 MB 還是同步的會卡畫面。
// 瀏覽器沒有 Cache Storage（舊瀏覽器、Node 測試）就當沒快取，照常向伺服器要。

export const OSM_CACHE_NAME = 'ir-osm-v1'
export const OSM_CACHE_DAYS = 30

interface CacheLike {
  match(key: string): Promise<Response | undefined>
  put(key: string, res: Response): Promise<void>
}
export interface CacheStorageLike {
  open(name: string): Promise<CacheLike>
}

/** 快取鍵：做成一個不會真的被連線的網址（.invalid 是保留網域）。 */
export function osmCacheKey(key: string): string {
  return `https://argus-cache.invalid/osm/${encodeURIComponent(key)}`
}

function storage(s?: CacheStorageLike | null): CacheStorageLike | null {
  if (s !== undefined) return s
  return typeof caches === 'undefined' ? null : (caches as unknown as CacheStorageLike)
}

/** 讀快取；沒有、過期、壞掉都回 null（不丟錯，照常向伺服器要）。 */
export async function getCachedOsm<T>(key: string, now = Date.now(), s?: CacheStorageLike | null): Promise<T | null> {
  const cs = storage(s)
  if (!cs) return null
  try {
    const c = await cs.open(OSM_CACHE_NAME)
    const res = await c.match(osmCacheKey(key))
    if (!res) return null
    const at = Number(res.headers.get('x-saved-at'))
    if (!Number.isFinite(at) || now - at > OSM_CACHE_DAYS * 86400_000) return null
    return (await res.json()) as T
  } catch {
    return null
  }
}

/** 寫快取；空間不夠之類的失敗就算了（下次再抓）。 */
export async function putCachedOsm(key: string, data: unknown, now = Date.now(), s?: CacheStorageLike | null): Promise<boolean> {
  const cs = storage(s)
  if (!cs) return false
  try {
    const c = await cs.open(OSM_CACHE_NAME)
    await c.put(osmCacheKey(key), new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json', 'x-saved-at': String(now) } }))
    return true
  } catch {
    return false
  }
}
