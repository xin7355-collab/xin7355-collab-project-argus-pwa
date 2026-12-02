import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseHeightM,
  buildingHeight,
  obstacleFromElement,
  obstacleQuery,
  summarizeObstacles,
  makeObstacleGrid,
  rasterizeObstacles,
  gridIndex,
  metersPerDeg,
  OBST_BUILDING,
  OBST_TREE,
  OBST_WALL,
  type Obstacle,
} from './irObstacles.ts'
import type { OsmElement } from './overpassClient.ts'

const DEF = { buildingM: 9, treeM: 12 }
const ALL = { buildings: true, trees: true, walls: true }
const LAT0 = 24.2
const LNG0 = 120.45
const { mLat, mLng } = metersPerDeg(LAT0)
/** 站台座標（公尺）→ OSM geometry。 */
const P = (x: number, y: number) => ({ lat: LAT0 + y / mLat, lon: LNG0 + x / mLng })
const square = (x: number, y: number, size: number) => [P(x, y), P(x + size, y), P(x + size, y + size), P(x, y + size), P(x, y)]

test('高度字串：常見寫法都認得', () => {
  assert.equal(parseHeightM('12'), 12)
  assert.equal(parseHeightM('12.5 m'), 12.5)
  assert.equal(parseHeightM('12m'), 12)
  assert.equal(parseHeightM('12,5'), 12.5)
  assert.ok(Math.abs(parseHeightM('40 ft')! - 12.192) < 1e-9)
  assert.ok(Math.abs(parseHeightM("40'")! - 12.192) < 1e-9)
  assert.equal(parseHeightM('10;15'), 15)
  assert.equal(parseHeightM('tall'), null)
  assert.equal(parseHeightM('0'), null)
  assert.equal(parseHeightM(undefined), null)
})

test('建物高度：有標用標的、樓層 ×3.2、沒有就依種類', () => {
  assert.deepEqual(buildingHeight({ building: 'yes', height: '30', 'building:levels': '3' }, 9), { h: 30, src: 'tag' })
  assert.deepEqual(buildingHeight({ building: 'yes', 'building:levels': '5' }, 9), { h: 16, src: 'levels' })
  assert.ok(Math.abs(buildingHeight({ building: 'yes', 'building:levels': '2', 'roof:levels': '1' }, 9).h - 8) < 1e-9)
  assert.equal(buildingHeight({ building: 'shed' }, 9).h, 3)
  assert.equal(buildingHeight({ building: 'greenhouse' }, 9).h, 4)
  assert.equal(buildingHeight({ building: 'warehouse' }, 9).h, 10)
  assert.deepEqual(buildingHeight({ building: 'residential' }, 9), { h: 9, src: 'default' })
})

test('OSM 元素 → 遮蔽物：建物、樹籬、海堤、防波堤、樹林（多邊形關聯）', () => {
  const b = obstacleFromElement({ type: 'way', tags: { building: 'yes' }, geometry: square(0, 0, 20) }, DEF, ALL)!
  assert.equal(b.kind, OBST_BUILDING)
  assert.equal(b.rings!.length, 1)
  const row = obstacleFromElement({ type: 'way', tags: { natural: 'tree_row' }, geometry: [P(0, 0), P(100, 0)] }, DEF, ALL)!
  assert.deepEqual([row.kind, row.heightM, row.widthM], [OBST_TREE, 12, 8])
  const dyke = obstacleFromElement({ type: 'way', tags: { man_made: 'dyke' }, geometry: [P(0, 0), P(0, 500)] }, DEF, ALL)!
  assert.deepEqual([dyke.kind, dyke.heightM, dyke.widthM], [OBST_WALL, 4, 10])
  const bw = obstacleFromElement({ type: 'way', tags: { man_made: 'breakwater' }, geometry: square(0, 0, 30) }, DEF, ALL)!
  assert.ok(bw.rings && !bw.line, '封口的防波堤當成面')
  const rel: OsmElement = {
    type: 'relation',
    tags: { landuse: 'forest', type: 'multipolygon' },
    members: [
      { role: 'outer', geometry: square(0, 0, 200) },
      { role: 'inner', geometry: square(50, 50, 20) },
    ],
  }
  const f = obstacleFromElement(rel, DEF, ALL)!
  assert.equal(f.kind, OBST_TREE)
  assert.equal(f.rings!.length, 1, '內環（林間空地）不算，寧可多擋')
  assert.equal(obstacleFromElement({ type: 'way', tags: { building: 'no' }, geometry: square(0, 0, 20) }, DEF, ALL), null)
  assert.equal(obstacleFromElement({ type: 'way', tags: { building: 'yes' }, geometry: square(0, 0, 20) }, DEF, { ...ALL, buildings: false }), null)
  assert.equal(obstacleFromElement({ type: 'way', tags: { highway: 'primary' }, geometry: [P(0, 0), P(9, 9)] }, DEF, ALL), null)
})

test('Overpass 查詢：只查勾選的類別，範圍是（南,西,北,東）', () => {
  const q = obstacleQuery([120.4, 24.1, 120.5, 24.3], { buildings: true, trees: false, walls: true })
  assert.match(q, /way\["building"\]\["building"!="no"\]\(24\.10000,120\.40000,24\.30000,120\.50000\)/)
  assert.doesNotMatch(q, /forest/)
  assert.match(q, /dyke\|breakwater/)
  assert.match(q, /out geom qt;$/)
})

test('統計：建物有幾成有高度資料', () => {
  const list: Obstacle[] = [
    { kind: OBST_BUILDING, heightM: 9, src: 'default' },
    { kind: OBST_BUILDING, heightM: 12, src: 'tag' },
    { kind: OBST_TREE, heightM: 12, src: 'default' },
    { kind: OBST_WALL, heightM: 4, src: 'default' },
  ]
  assert.deepEqual(summarizeObstacles(list), { buildings: 2, trees: 1, walls: 1, buildingKnown: 0.5 })
})

test('網格：方形建物畫在對的位置，外面不畫', () => {
  const g = makeObstacleGrid(LAT0, LNG0, 1000)
  const b = obstacleFromElement({ type: 'way', tags: { building: 'yes', height: '20' }, geometry: square(100, 100, 20) }, DEF, ALL)!
  rasterizeObstacles(g, [b])
  const at = (x: number, y: number) => g.heightDm[gridIndex(g, x, y)]
  assert.equal(at(110, 110), 200)
  assert.equal(at(102, 118), 200)
  assert.equal(at(130, 110), 0)
  assert.equal(at(110, 90), 0)
  assert.equal(g.kind[gridIndex(g, 110, 110)], OBST_BUILDING)
})

test('網格：比一格還小的小屋至少畫一格；重疊取較高的', () => {
  const g = makeObstacleGrid(LAT0, LNG0, 3000) // 一格約 2.9 公尺
  const hut = obstacleFromElement({ type: 'way', tags: { building: 'hut' }, geometry: square(500, 500, 1) }, DEF, ALL)!
  assert.ok(rasterizeObstacles(g, [hut]) >= 1)
  const tall: Obstacle = { kind: OBST_TREE, heightM: 15, rings: [square(490, 490, 30).map((p) => [p.lat, p.lon] as [number, number])], src: 'default' }
  rasterizeObstacles(g, [tall])
  const idx = gridIndex(g, 500.5, 500.5)
  assert.equal(g.heightDm[idx], 150)
  assert.equal(g.kind[idx], OBST_TREE)
})

test('網格：斜的圍牆是 4 連通，視線每半格取一點不會從縫裡鑽過去', () => {
  for (const radius of [1000, 3000]) {
    const grid = makeObstacleGrid(LAT0, LNG0, radius) // 一格 2 公尺、約 2.9 公尺
    const wall = obstacleFromElement({ type: 'way', tags: { barrier: 'wall' }, geometry: [P(-300, -300), P(300, 300)] }, DEF, ALL)!
    rasterizeObstacles(grid, [wall])
    const step = grid.cellM / 2
    let tried = 0
    // 從牆上 40 個位置、5 個穿越角度、4 種取樣相位穿過去：每半格取一點，一定要踩到至少一格牆
    for (let k = 0; k < 40; k++) {
      const c = -200 + k * 10.3
      for (const deg of [0, 20, 45, 70, 85]) {
        const a = Math.PI * (-0.25 + deg / 180) // 0° ＝ 垂直穿過牆
        const dir = [Math.cos(a), Math.sin(a)]
        for (const phase of [0, 0.13, 0.29, 0.41]) {
          let hit = false
          for (let t = -20 + phase * step; t <= 20; t += step) {
            const i = gridIndex(grid, c + t * dir[0], c + t * dir[1])
            if (i >= 0 && grid.heightDm[i] > 0) {
              hit = true
              break
            }
          }
          tried++
          assert.ok(hit, `位置 ${k}、角度 ${deg}°、相位 ${phase}：穿過去沒踩到牆（格子 ${grid.cellM.toFixed(2)} m）`)
        }
      }
    }
    assert.equal(tried, 800)
  }
})
