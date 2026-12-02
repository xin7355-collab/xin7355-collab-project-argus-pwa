import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getCachedOsm, putCachedOsm, osmCacheKey, OSM_CACHE_DAYS, type CacheStorageLike } from './osmCache.ts'

/** 記憶體裡的假 Cache Storage（跟瀏覽器一樣存 Response）。 */
function fakeCaches(): CacheStorageLike & { store: Map<string, Response> } {
  const store = new Map<string, Response>()
  return {
    store,
    async open() {
      return {
        async match(k: string) {
          return store.get(k)?.clone()
        },
        async put(k: string, r: Response) {
          store.set(k, r)
        },
      }
    },
  }
}

test('存了讀得回來；鍵做成不會被真的連線的網址', async () => {
  const cs = fakeCaches()
  const els = [{ type: 'way', tags: { building: 'yes' } }]
  assert.equal(await putCachedOsm('24.49,120.67|111', els, 1000, cs), true)
  assert.deepEqual(await getCachedOsm('24.49,120.67|111', 2000, cs), els)
  assert.match(osmCacheKey('a b'), /^https:\/\/argus-cache\.invalid\/osm\/a%20b$/)
})

test('超過 30 天當沒有（建物、樹林會變，要重抓）', async () => {
  const cs = fakeCaches()
  await putCachedOsm('k', [1], 0, cs)
  assert.deepEqual(await getCachedOsm('k', OSM_CACHE_DAYS * 86400_000 - 1, cs), [1])
  assert.equal(await getCachedOsm('k', OSM_CACHE_DAYS * 86400_000 + 1, cs), null)
})

test('沒有 Cache Storage、壞掉的內容、寫入失敗：都不丟錯', async () => {
  assert.equal(await getCachedOsm('k', 0, null), null)
  assert.equal(await putCachedOsm('k', [1], 0, null), false)
  const cs = fakeCaches()
  cs.store.set(osmCacheKey('bad'), new Response('不是 JSON', { headers: { 'x-saved-at': '0' } }))
  assert.equal(await getCachedOsm('bad', 1, cs), null)
  const broken: CacheStorageLike = {
    async open() {
      throw new Error('QuotaExceededError')
    },
  }
  assert.equal(await putCachedOsm('k', [1], 0, broken), false)
  assert.equal(await getCachedOsm('k', 0, broken), null)
})
