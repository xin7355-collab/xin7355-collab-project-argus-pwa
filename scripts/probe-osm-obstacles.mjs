// 探測紅外線站台用的 OSM 遮蔽物查詢（手動觸發，見 .github/workflows/obstacle-probe.yml）。開發沙箱連不到 Overpass。
// 用 App 同一支查詢產生器與解析器（src/lib/irObstacles.ts），確認：
//   1. 查詢語法真的被 Overpass 接受、回來的 way／relation 有座標；
//   2. 台灣海邊鄉村、漁村、都市各要多久、回多大（手機上會等多久）；
//   3. 建物有幾成有標高度或樓層（決定「預設高度」有多重要）；
//   4. 「out tags geom」（不帶節點編號）是不是比「out geom」小很多、座標照樣有。
// 只用中性座標；不讀任何 Secret；紀錄只印數字。
import { obstacleQuery, obstaclesFromElements, summarizeObstacles, metersPerDeg } from '../src/lib/irObstacles.ts'

const PLACES = [
  { name: '苗栗通霄海邊（鄉村）', lat: 24.49, lng: 120.672 },
  { name: '嘉義東石一帶（漁村）', lat: 23.46, lng: 120.15 },
  { name: '高雄鼓山一帶（都市）', lat: 22.62, lng: 120.27 },
]
const RADIUS_M = 3000
const EP = 'https://overpass-api.de/api/interpreter'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function run(q) {
  const t0 = Date.now()
  try {
    const res = await fetch(EP, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'argus-pwa-probe' },
      body: 'data=' + encodeURIComponent(q),
      signal: AbortSignal.timeout(120_000),
    })
    const text = await res.text()
    return { status: res.status, ms: Date.now() - t0, bytes: text.length, text }
  } catch (e) {
    return { status: 0, ms: Date.now() - t0, bytes: 0, text: String(e?.cause?.code || e?.message || e) }
  }
}

const flags = { buildings: true, trees: true, walls: true }
for (const p of PLACES) {
  const { mLat, mLng } = metersPerDeg(p.lat)
  const b = [p.lng - RADIUS_M / mLng, p.lat - RADIUS_M / mLat, p.lng + RADIUS_M / mLng, p.lat + RADIUS_M / mLat]
  const qBody = obstacleQuery(b, flags)
  const qTags = qBody.replace(/out geom qt;$/, 'out tags geom qt;')
  for (const [label, q] of [
    ['out geom（App 現用）', qBody],
    ['out tags geom', qTags],
  ]) {
    const r = await run(q)
    let detail = ''
    if (r.status === 200) {
      try {
        const els = JSON.parse(r.text).elements ?? []
        const ways = els.filter((e) => e.type === 'way')
        const rels = els.filter((e) => e.type === 'relation')
        const waysWithGeom = ways.filter((e) => Array.isArray(e.geometry) && e.geometry.length >= 2).length
        const relsWithGeom = rels.filter((e) => (e.members ?? []).some((m) => Array.isArray(m.geometry))).length
        const s = summarizeObstacles(obstaclesFromElements(els, { buildingM: 9, treeM: 12 }, flags))
        detail = `元素 ${els.length}（way ${ways.length}，有座標 ${waysWithGeom}；relation ${rels.length}，有座標 ${relsWithGeom}）｜建物 ${s.buildings}（有高度或樓層 ${(s.buildingKnown * 100).toFixed(1)}%）、樹林 ${s.trees}、堤防圍牆 ${s.walls}`
      } catch (e) {
        detail = `回應不是 JSON：${r.text.slice(0, 120).replace(/\s+/g, ' ')}`
      }
    } else detail = r.text.slice(0, 160).replace(/\s+/g, ' ')
    console.log(`${p.name}｜${label}｜HTTP ${r.status}｜${(r.bytes / 1e6).toFixed(2)} MB｜${(r.ms / 1000).toFixed(1)} 秒｜${detail}`)
    await sleep(8000) // 對公共伺服器客氣一點
  }
}
