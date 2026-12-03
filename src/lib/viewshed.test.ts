// 視域：用假地形、假建物、假防風林，逐一確認每種盲區原因都分得對。
// 地形圖磚照真的格式做（第 12 層、256×256、Web Mercator），走的是跟 App 一樣的取樣路徑。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CLS, DemMosaic, computeViewshed, lookupAt, renderViewshed, runIrJob, sampleDistances, sensorDri, coverageOutline, displayClass, SEA_BIT, type DemTileLike, type ViewshedParams } from './viewshed.ts'
import { makeObstacleGrid, rasterizeObstacles, metersPerDeg, OBST_BUILDING, OBST_TREE, OBST_WALL, type Obstacle } from './irObstacles.ts'
import { tilesForBbox } from './dem.ts'

const LAT0 = 24.2
const LNG0 = 120.45
const { mLat, mLng } = metersPerDeg(LAT0)
/** 站台座標（公尺，x 東、y 北）→ [緯度, 經度]。 */
const LL = (x: number, y: number): [number, number] => [LAT0 + y / mLat, LNG0 + x / mLng]
const XY = (lat: number, lng: number) => [(lng - LNG0) * mLng, (lat - LAT0) * mLat]

/** 照真的圖磚格式做假地形：heightAt(x, y) 用站台座標（公尺）。 */
function tiles(radiusM: number, heightAt: (x: number, y: number) => number, z = 12): DemTileLike[] {
  const [s, w] = LL(-radiusM - 2000, -radiusM - 2000)
  const [n, e] = LL(radiusM + 2000, radiusM + 2000)
  const S = 256 * 2 ** z
  return tilesForBbox([w, s, e, n], z).map(({ x, y }) => {
    const h = new Float32Array(256 * 256)
    for (let py = 0; py < 256; py++) {
      const gy = y * 256 + py + 0.5
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / S))) * 180) / Math.PI
      for (let px = 0; px < 256; px++) {
        const lng = ((x * 256 + px + 0.5) / S) * 360 - 180
        const [xx, yy] = XY(lat, lng)
        h[py * 256 + px] = heightAt(xx, yy)
      }
    }
    return { z, x, y, heights: h }
  })
}

const base = (over: Partial<ViewshedParams> = {}): ViewshedParams => ({
  lat: LAT0,
  lng: LNG0,
  mastM: 10,
  targetM: 1.8,
  dri: { d: 3000, r: 1500, i: 700 },
  k: 4 / 3,
  panCenterDeg: 0,
  panWidthDeg: 360,
  maxDepressionDeg: 90,
  waveM: 0,
  wavePeriodS: 6,
  ...over,
})

const at = (r: ReturnType<typeof computeViewshed>, x: number, y: number) => lookupAt([r], ...LL(x, y)).best

const ring = (x: number, y: number, wM: number, hM: number): [number, number][] => [LL(x, y), LL(x + wM, y), LL(x + wM, y + hM), LL(x, y + hM), LL(x, y)]

test('取樣距離：網格內每半格一點，外面逐漸放寬、最後一點剛好在最遠處', () => {
  const ds = sampleDistances(5000, 1000, 1)
  assert.equal(ds[0], 1)
  assert.equal(ds[ds.length - 1], 5000)
  assert.ok(ds[999] <= 1000 && ds[1000] > 1000)
  for (let i = 1; i < ds.length; i++) assert.ok(ds[i] > ds[i - 1])
})

test('平地：範圍內全部看得到，依距離分識別／辨認／偵測，面積對得上', () => {
  const dem = new DemMosaic(tiles(3000, () => 5))
  const r = computeViewshed(base(), dem, null, { rays: 720 })
  assert.equal(at(r, 0, 500)!.cls, CLS.VIS_I)
  assert.equal(at(r, 1000, 0)!.cls, CLS.VIS_R)
  assert.equal(at(r, -2500, 0)!.cls, CLS.VIS_D)
  assert.equal(lookupAt([r], ...LL(0, 3100)).best, null, '偵測距離外不畫')
  const vis = r.areaM2[CLS.VIS] // 計算時看得到的都在 VIS；分三級是畫圖、查詢時照鏡頭距離分
  const total = r.areaM2.reduce((a, b) => a + b, 0)
  assert.ok(Math.abs(total / (Math.PI * 3000 ** 2) - 1) < 0.01, `總面積 ${total}`)
  assert.equal(vis, total, '平地不該有盲區')
  assert.equal(r.groundM, 5)
  assert.equal(r.camTopM, 15)
})

test('海上：目標沉到地平線下要標「地球曲率」，地平線內看得到', () => {
  const dem = new DemMosaic(tiles(30000, () => -50))
  const r = computeViewshed(base({ mastM: 30, targetM: 1, dri: { d: 30000, r: 10000, i: 5000 } }), dem, null, { rays: 360 })
  // 4.12×(√30＋√1) ≈ 26.7 公里
  const vis = at(r, 0, 20000)!
  assert.equal(vis.cls, CLS.VIS_D)
  assert.equal(vis.sea, true)
  assert.equal(at(r, 0, 28000)!.cls, CLS.B_CURVE)
  assert.equal(at(r, 0, 25500)!.cls, CLS.VIS_D)
})

test('平地上沉到地平線下：算「地球曲率」，不能算成「低窪」', () => {
  // 4.12×(√15＋√1.8) ≈ 20.7 公里（鏡頭頂 15 m：地面 5＋架高 10；平地 5 m 也一起抬高，所以用離地高算）
  const dem = new DemMosaic(tiles(24000, () => 5))
  const r = computeViewshed(base({ dri: { d: 24000, r: 5000, i: 2000 } }), dem, null, { rays: 360 })
  assert.equal(at(r, 0, 17000)!.cls, CLS.VIS_D)
  const h = at(r, 0, 22500)!
  assert.equal(h.cls, CLS.B_CURVE, `實得類別 ${h.cls}`)
})

test('山：2 公里外一道 100 m 的稜線，後面標「山／稜線」，擋點在稜線上', () => {
  const dem = new DemMosaic(tiles(4000, (_x, y) => (Math.abs(y - 2000) < 150 ? 100 : 0)))
  const r = computeViewshed(base({ dri: { d: 4000, r: 1500, i: 700 } }), dem, null, { rays: 720 })
  const h = at(r, 0, 3000)!
  assert.equal(h.cls, CLS.B_TERRAIN)
  assert.ok(Math.abs(h.blockM - 2000) < 200, `擋點 ${h.blockM}`)
  assert.equal(at(r, 0, -3000)!.cls, CLS.VIS_D, '背面那一側沒擋')
})

test('低窪：1 公里外 8 m 的小土丘，後面標「低窪／起伏」不是「山」', () => {
  const dem = new DemMosaic(tiles(3000, (x) => (Math.abs(x - 1000) < 60 ? 8 : 0)))
  const r = computeViewshed(base({ mastM: 3 }), dem, null, { rays: 720 })
  assert.equal(at(r, 1300, 0)!.cls, CLS.B_RELIEF)
})

test('建物：300 m 外 20 m 高的樓，後面標「建物」、樓本身標「建物本身」', () => {
  const dem = new DemMosaic(tiles(3000, () => 5))
  const grid = makeObstacleGrid(LAT0, LNG0, 1000)
  const b: Obstacle = { kind: OBST_BUILDING, heightM: 20, rings: [ring(-30, 285, 60, 30)], src: 'tag' }
  rasterizeObstacles(grid, [b])
  const r = computeViewshed(base(), dem, grid, { rays: 1440 })
  const behind = at(r, 0, 500)!
  assert.equal(behind.cls, CLS.B_BUILDING)
  assert.ok(Math.abs(behind.blockM - 300) < 20, `擋點 ${behind.blockM}`)
  assert.equal(at(r, 0, 300)!.cls, CLS.OBST_SELF)
  assert.equal(at(r, 0, -500)!.cls, CLS.VIS_I)
  // 陰影長度：鏡頭 15 m、樓頂 25 m 比鏡頭高 → 後面一路擋到底
  assert.equal(at(r, 0, 2500)!.cls, CLS.B_BUILDING)
})

test('防風林：林子後面、林子裡面都標「防風林／樹林」', () => {
  const dem = new DemMosaic(tiles(3000, () => 2))
  const grid = makeObstacleGrid(LAT0, LNG0, 1500)
  const strip: Obstacle = { kind: OBST_TREE, heightM: 12, line: [LL(400, -2000), LL(400, 2000)], widthM: 30, src: 'default' }
  rasterizeObstacles(grid, [strip])
  const r = computeViewshed(base(), dem, grid, { rays: 1440 })
  assert.equal(at(r, 400, 0)!.cls, CLS.B_TREE, '林內')
  assert.equal(at(r, 600, 0)!.cls, CLS.B_TREE, '林後')
  assert.equal(at(r, 200, 0)!.cls, CLS.VIS_I, '林前')
})

test('地表模型已經含樹冠：林子處地形已抬高 6 m，不能再整棵 12 m 疊上去（重複算會把遠處全擋掉）', () => {
  // 鏡頭 20 m；林頂正確是 0＋12＝12 m → 1.8 m 的人在約 1.16 公里外重新看得到
  // 重複算成 6＋12＝18 m → 要到 4.6 公里外才看得到
  const dem = new DemMosaic(tiles(3000, (x) => (x > 470 && x < 550 ? 6 : 0)))
  const grid = makeObstacleGrid(LAT0, LNG0, 2000)
  rasterizeObstacles(grid, [{ kind: OBST_TREE, heightM: 12, line: [LL(510, -1500), LL(510, 1500)], widthM: 20, src: 'default' }])
  const r = computeViewshed(base({ mastM: 20 }), dem, grid, { rays: 1440 })
  assert.equal(at(r, 800, 0)!.cls, CLS.B_TREE)
  const far = at(r, 1500, 0)!
  assert.ok(far.cls === CLS.VIS_R || far.cls === CLS.VIS_D, `1.5 公里外應該看得到，實得類別 ${far.cls}`)
})

test('海堤：堤後的沙灘標「堤防／圍牆」', () => {
  const dem = new DemMosaic(tiles(3000, () => 1))
  const grid = makeObstacleGrid(LAT0, LNG0, 1000)
  rasterizeObstacles(grid, [{ kind: OBST_WALL, heightM: 4, line: [LL(-200, -800), LL(-200, 800)], widthM: 10, src: 'default' }])
  const r = computeViewshed(base({ mastM: 5 }), dem, grid, { rays: 1440 })
  assert.equal(at(r, -260, 0)!.cls, CLS.B_WALL)
  assert.equal(at(r, -200, 0)!.cls, CLS.OBST_SELF)
})

test('俯角近處：30 m 高、最多俯 15°，腳下約 105 m 內看不到', () => {
  const dem = new DemMosaic(tiles(3000, () => 0))
  const r = computeViewshed(base({ mastM: 30, maxDepressionDeg: 15 }), dem, null, { rays: 720 })
  assert.equal(at(r, 50, 0)!.cls, CLS.B_NEAR)
  assert.equal(at(r, 0, 95)!.cls, CLS.B_NEAR)
  assert.equal(at(r, 0, 120)!.cls, CLS.VIS_I)
})

test('扇區：鏡頭朝東 90°，西邊標「扇區外」', () => {
  const dem = new DemMosaic(tiles(3000, () => 0))
  const r = computeViewshed(base({ panCenterDeg: 90, panWidthDeg: 90 }), dem, null, { rays: 720 })
  assert.equal(at(r, -1000, 0)!.cls, CLS.B_SECTOR)
  assert.equal(at(r, 1000, 0)!.cls, CLS.VIS_R)
  const sector = r.areaM2[CLS.B_SECTOR] / (Math.PI * 3000 ** 2)
  assert.ok(Math.abs(sector - 0.75) < 0.01, `扇區外占 ${sector}`)
})

test('浪遮：1 m 小艇、浪 2 m（一般的浪約 1.25 m），鏡頭 20 m → 約 450 m 外開始間歇躲在浪谷', () => {
  const dem = new DemMosaic(tiles(3000, () => -20))
  const r = computeViewshed(base({ mastM: 20, targetM: 1, waveM: 2, wavePeriodS: 6 }), dem, null, { rays: 720 })
  assert.equal(at(r, 0, 200)!.cls, CLS.VIS_I)
  assert.equal(at(r, 0, 400)!.cls, CLS.VIS_I)
  assert.equal(at(r, 0, 1000)!.cls, CLS.WAVE)
  const calm = computeViewshed(base({ mastM: 20, targetM: 1, waveM: 1.3, wavePeriodS: 6 }), dem, null, { rays: 720 })
  assert.equal(at(calm, 0, 1000)!.cls, CLS.VIS_R, '浪 1.3 m 時一般的浪比小艇矮，不算浪遮')
  const noWave = computeViewshed(base({ mastM: 20, targetM: 2, waveM: 1.5 }), dem, null, { rays: 720 })
  assert.equal(at(noWave, 0, 1000)!.cls, CLS.VIS_R, '目標比浪高就不算浪遮')
})

test('鏡頭架在比自己還高的建物裡：忽略那棟，不會整圈被自己擋住', () => {
  const dem = new DemMosaic(tiles(3000, () => 0))
  const grid = makeObstacleGrid(LAT0, LNG0, 1000)
  rasterizeObstacles(grid, [{ kind: OBST_BUILDING, heightM: 30, rings: [ring(-15, -15, 30, 30)], src: 'tag' }])
  const r = computeViewshed(base({ mastM: 12 }), dem, grid, { rays: 720 })
  assert.equal(r.ownStructureIgnored, true)
  assert.equal(at(r, 0, 500)!.cls, CLS.VIS_I)
})

test('多站聯防：A 站被樓擋住的地方，B 站看得到 → 合併算看得到；兩站都擋 → 取近的那站的原因', () => {
  const dem = new DemMosaic(tiles(4000, () => 5))
  const grid = makeObstacleGrid(LAT0, LNG0, 1000)
  rasterizeObstacles(grid, [{ kind: OBST_BUILDING, heightM: 30, rings: [ring(-30, 285, 60, 30)], src: 'tag' }])
  const a = computeViewshed(base(), dem, grid, { rays: 1440 })
  const [bLat, bLng] = LL(1500, 600)
  const b = computeViewshed(base({ lat: bLat, lng: bLng }), dem, null, { rays: 1440 })
  const hit = lookupAt([a, b], ...LL(0, 600))
  assert.equal(hit.all.length, 2)
  assert.equal(hit.all[0].cls, CLS.B_BUILDING)
  assert.ok(hit.best!.cls === CLS.VIS_R || hit.best!.cls === CLS.VIS_D)
  assert.equal(hit.best!.station, 1)
})

test('畫圖：大小、範圍、顏色、各類像素數加起來等於圓面積', () => {
  const dem = new DemMosaic(tiles(3000, (x) => (x > 1000 && x < 1100 ? 80 : 0)))
  const r = computeViewshed(base(), dem, null, { rays: 720 })
  const img = renderViewshed([r], { maxPx: 400 })
  assert.ok(img.w > 300 && img.w <= 400 && img.h > 300 && img.h <= 400, `${img.w}×${img.h}`)
  assert.ok(img.bounds[0][0] < LAT0 && img.bounds[1][0] > LAT0)
  const center = (Math.floor(img.h / 2) * img.w + Math.floor(img.w / 2)) * 4
  assert.equal(img.rgba[center + 3] > 0, true, '站台附近要有顏色')
  const px = img.counts.reduce((a, b) => a + b, 0)
  const area = px * img.pxAreaM2
  assert.ok(Math.abs(area / (Math.PI * 3000 ** 2) - 1) < 0.03, `像素面積 ${area}`)
  assert.ok(img.counts[CLS.B_TERRAIN] > 0, '山後面的盲區要畫出來')
})

test('一次跑完（Worker 用的同一支）：回報進度，結果與圖都有', () => {
  const t = tiles(2000, () => 3)
  const steps: string[] = []
  const out = runIrJob(
    {
      stations: [{ params: base({ dri: { d: 2000, r: 1000, i: 500 } }), z: 12, obstacleM: 800 }],
      tiles: t,
      obstacles: [{ kind: OBST_BUILDING, heightM: 15, rings: [ring(100, 100, 20, 20)], src: 'tag' }],
      maxPx: 300,
    },
    (text) => steps.push(text),
  )
  assert.equal(out.results.length, 1)
  assert.ok(out.image.w > 0)
  assert.ok(steps.some((s) => s.includes('建物')))
  assert.ok(steps.some((s) => s.includes('100%')))
  assert.ok(out.results[0].areaM2[CLS.B_BUILDING] > 0)
})

// ── 兩個鏡頭、缺角、手動盲區 ────────────────────────────────────

test('熱像 2 公里、可見光 3 公里：同一次計算，換鏡頭看到的範圍不同', () => {
  const dem = new DemMosaic(tiles(3200, () => 5))
  const r = computeViewshed(base({ dri: { d: 2000, r: 500, i: 250 }, visDri: { d: 3000, r: 1500, i: 800 } }), dem, null, { rays: 720 })
  assert.equal(r.maxM, 3000, '算到兩個鏡頭裡較遠的')
  const p = LL(0, 2500)
  assert.equal(lookupAt([r], ...p, { sensor: 'thermal', mode: 'cause' }).best, null, '熱像看不到 2.5 公里')
  assert.equal(lookupAt([r], ...p, { sensor: 'visible', mode: 'cause' }).best!.cls, CLS.VIS_D)
  assert.equal(lookupAt([r], ...LL(0, 1000), { sensor: 'thermal', mode: 'cause' }).best!.cls, CLS.VIS_D)
  assert.equal(lookupAt([r], ...LL(0, 1000), { sensor: 'visible', mode: 'cause' }).best!.cls, CLS.VIS_R)
  assert.deepEqual(sensorDri(r, 'both'), { d: 3000, r: 1500, i: 800 }, '合併：每個等級取看得遠的')
  const noVis = computeViewshed(base(), dem, null, { rays: 360 })
  assert.equal(sensorDri(noVis, 'visible'), null, '沒有可見光鏡頭的站，選可見光時不算')
  assert.equal(lookupAt([noVis], ...LL(0, 500), { sensor: 'visible', mode: 'cause' }).best, null)
})

test('手動遮蔽方位：80°～100° 整個看不到；另一組從 1.5 公里起才看不到', () => {
  const dem = new DemMosaic(tiles(3000, () => 5))
  const r = computeViewshed(
    base({
      blindSectors: [
        { fromDeg: 80, toDeg: 100, fromM: 0 },
        { fromDeg: 350, toDeg: 10, fromM: 1500 },
      ],
    }),
    dem,
    null,
    { rays: 720 },
  )
  assert.equal(at(r, 1000, 0)!.cls, CLS.B_MANUAL, '正東')
  assert.equal(at(r, 1000, 300)!.cls, CLS.VIS_R, '73° 不在遮蔽方位裡')
  assert.equal(at(r, 0, 1000)!.cls, CLS.VIS_R, '正北 1 公里還看得到')
  assert.equal(at(r, 0, 2000)!.cls, CLS.B_MANUAL, '正北 2 公里被遮（跨過正北的那一組）')
})

test('手畫盲區：那一塊算看不到，但不擋後面的視線（不是實體）', () => {
  const t = tiles(2500, () => 3)
  const out = runIrJob({
    stations: [{ params: base({ dri: { d: 2000, r: 1000, i: 500 } }), z: 12, obstacleM: 0 }],
    tiles: t,
    obstacles: [],
    manualBlind: [ring(500, 500, 200, 200)],
  })
  const [r] = out.results
  assert.equal(at(r, 600, 600)!.cls, CLS.B_MANUAL)
  assert.equal(at(r, 800, 800)!.cls, CLS.VIS_D, '盲區後面照樣看得到（1.13 公里，可偵測）')
  assert.equal(at(r, -600, -600)!.cls, CLS.VIS_R)
})

test('手畫障礙物：沒有 OSM 也算影子；OSM 網格外的遠處障礙物也算', () => {
  const t = tiles(3200, () => 3)
  const wall: Obstacle = { kind: OBST_WALL, heightM: 20, line: [LL(-300, 1000), LL(300, 1000)], widthM: 1, src: 'tag' }
  const near = runIrJob({ stations: [{ params: base(), z: 12, obstacleM: 0 }], tiles: t, obstacles: [], manualObstacles: [wall] })
  assert.equal(at(near.results[0], 0, 1100)!.cls, CLS.B_WALL, '沒有 OSM 網格：靠粗網格擋')
  assert.equal(at(near.results[0], 0, 900)!.cls, CLS.VIS_R)
  const farB: Obstacle = { kind: OBST_BUILDING, heightM: 30, rings: [ring(-60, 2400, 120, 60)], src: 'tag' }
  const mixed = runIrJob({ stations: [{ params: base(), z: 12, obstacleM: 800 }], tiles: t, obstacles: [], manualObstacles: [farB] })
  assert.equal(at(mixed.results[0], 0, 2800)!.cls, CLS.B_BUILDING, 'OSM 網格只到 800 m，2.4 公里外手畫的樓照樣擋')
})

test('缺角畫法：看不到的地方不上色（留空），統計照樣算；原因畫法會上色', () => {
  const dem = new DemMosaic(tiles(3000, () => 5))
  const r = computeViewshed(base({ panCenterDeg: 0, panWidthDeg: 180 }), dem, null, { rays: 720 })
  const alphaAt = (img: ReturnType<typeof renderViewshed>, x: number, y: number) => {
    const [lat, lng] = LL(x, y)
    const px = Math.floor(((lng - img.bounds[0][1]) / (img.bounds[1][1] - img.bounds[0][1])) * img.w)
    const merc = (a: number) => Math.log(Math.tan(Math.PI / 4 + (a * Math.PI) / 360))
    const py = Math.floor(((merc(img.bounds[1][0]) - merc(lat)) / (merc(img.bounds[1][0]) - merc(img.bounds[0][0]))) * img.h)
    return img.rgba[(py * img.w + px) * 4 + 3]
  }
  const notch = renderViewshed([r], { maxPx: 300, display: { sensor: 'thermal', mode: 'notch' } })
  const cause = renderViewshed([r], { maxPx: 300, display: { sensor: 'thermal', mode: 'cause' } })
  assert.equal(alphaAt(notch, 0, -1500), 0, '扇區外（南邊）留空＝缺角')
  assert.ok(alphaAt(notch, 0, 1500) > 0, '北邊看得到的有上色')
  assert.ok(alphaAt(cause, 0, -1500) > 0, '原因畫法：扇區外也上色')
  assert.ok(notch.counts[CLS.B_SECTOR] > 0 && Math.abs(notch.counts[CLS.B_SECTOR] - cause.counts[CLS.B_SECTOR]) < 1, '兩種畫法統計一樣')
})

test('缺角外框：扇區外的方位落回站台（缺角），樓後的方位縮到樓那裡', () => {
  const dem = new DemMosaic(tiles(3000, () => 5))
  const grid = makeObstacleGrid(LAT0, LNG0, 1000)
  rasterizeObstacles(grid, [{ kind: OBST_BUILDING, heightM: 40, rings: [ring(250, -40, 40, 80)], src: 'tag' }])
  const r = computeViewshed(base({ panCenterDeg: 90, panWidthDeg: 180 }), dem, grid, { rays: 1440 })
  const out = coverageOutline(r, r.dri, 360)
  assert.equal(out.length, 360)
  const dist = (p: [number, number]) => Math.hypot(...XY(...p))
  const atBrg = (deg: number) => out[Math.round((deg / 360) * out.length) % out.length]
  assert.ok(dist(atBrg(270)) < 1, '正西（扇區外）落在站台上')
  assert.ok(Math.abs(dist(atBrg(30)) - 3000) < 20, `東北看到 3 公里：${dist(atBrg(30))}`)
  assert.ok(dist(atBrg(90)) < 300, `正東被樓擋，外框縮到樓：${dist(atBrg(90))}`)
  assert.deepEqual(coverageOutline(r, null), [])
})

test('畫出來的類別：看得到的照距離分三級；超過鏡頭距離＝範圍外；海面旗標不影響', () => {
  const dri = { d: 2000, r: 800, i: 300 }
  assert.equal(displayClass(CLS.VIS, 200, dri), CLS.VIS_I)
  assert.equal(displayClass(CLS.VIS | SEA_BIT, 500, dri), CLS.VIS_R)
  assert.equal(displayClass(CLS.VIS, 1500, dri), CLS.VIS_D)
  assert.equal(displayClass(CLS.VIS, 2500, dri), CLS.NONE)
  assert.equal(displayClass(CLS.B_TERRAIN, 2500, dri), CLS.NONE, '盲區超過鏡頭距離也不畫')
  assert.equal(displayClass(CLS.B_TERRAIN, 1000, dri), CLS.B_TERRAIN)
  assert.equal(displayClass(CLS.VIS, 100, null), CLS.NONE, '這站沒有這個鏡頭')
})

test('只畫海上：陸地那半（地形 > 0）不上色、海那半照畫；統計照算，海面另外記', () => {
  // 西半邊是海（-5 m），東半邊是陸地（+2 m，平的，視線不受影響）
  const dem = new DemMosaic(tiles(3000, (x) => (x < 0 ? -5 : 2)))
  const r = computeViewshed(base(), dem, null, { rays: 720 })
  const alphaAt = (img: ReturnType<typeof renderViewshed>, x: number, y: number) => {
    const [lat, lng] = LL(x, y)
    const px = Math.floor(((lng - img.bounds[0][1]) / (img.bounds[1][1] - img.bounds[0][1])) * img.w)
    const merc = (a: number) => Math.log(Math.tan(Math.PI / 4 + (a * Math.PI) / 360))
    const py = Math.floor(((merc(img.bounds[1][0]) - merc(lat)) / (merc(img.bounds[1][0]) - merc(img.bounds[0][0]))) * img.h)
    return img.rgba[(py * img.w + px) * 4 + 3]
  }
  const sea = renderViewshed([r], { maxPx: 300, display: { sensor: 'thermal', mode: 'notch', seaOnly: true } })
  const all = renderViewshed([r], { maxPx: 300, display: { sensor: 'thermal', mode: 'notch', seaOnly: false } })
  assert.ok(alphaAt(sea, -1500, 0) > 0, '海上看得到的照畫')
  assert.equal(alphaAt(sea, 1500, 0), 0, '陸地上不畫')
  assert.ok(alphaAt(all, 1500, 0) > 0, '海陸都畫時陸地也有')
  const sum = (a: Float64Array) => a.reduce((s, v) => s + v, 0)
  assert.ok(Math.abs(sum(sea.counts) - sum(all.counts)) < 1, '只畫海上不影響統計')
  assert.ok(sum(sea.seaCounts) > 0 && sum(sea.seaCounts) < sum(sea.counts) * 0.6, '海面約一半')
})
