import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  bboxOfPoints,
  chooseZoom,
  decodePng,
  DemError,
  DemSource,
  sampleTile,
  terrariumToMeters,
  tilesForBbox,
  tileXY,
  type DemTile,
} from './dem.ts'
import { metersToTerrarium, rgbPng, terrariumPng } from './pngFixture.ts'

test('Terrarium 公式：R×256＋G＋B÷256−32768；海底是負的', () => {
  assert.equal(terrariumToMeters(128, 0, 0), 0)
  assert.equal(terrariumToMeters(...metersToTerrarium(3926)), 3926)
  assert.equal(terrariumToMeters(...metersToTerrarium(-548.5)), -548.5)
  assert.equal(terrariumToMeters(...metersToTerrarium(28.25)), 28.25)
})

test('PNG 解碼：五種濾波（None／Sub／Up／Average／Paeth）都還原得回來', async () => {
  const px = (x: number, y: number): [number, number, number] => [
    (x * 37 + y * 11) & 255,
    (x * 5 + y * 91) & 255,
    (x * y * 7) & 255,
  ]
  const png = await rgbPng(7, 5, px, [0, 1, 2, 3, 4])
  const d = await decodePng(png)
  assert.equal(d.w, 7)
  assert.equal(d.h, 5)
  assert.equal(d.ch, 3)
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 7; x++)
      assert.deepEqual([...d.data.subarray((y * 7 + x) * 3, (y * 7 + x) * 3 + 3)], px(x, y), `(${x},${y})`)
  await assert.rejects(decodePng(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9])), (e: unknown) => e instanceof DemError)
})

test('圖磚編號：桃園機場在 z12 的 3427／1753；第 0 層只有一張', () => {
  const t = tileXY(25.0777, 121.2328, 12)
  assert.deepEqual([t.x, t.y], [3427, 1753])
  assert.ok(t.px >= 0 && t.px < 256 && t.py >= 0 && t.py < 256)
  assert.deepEqual([tileXY(25, 121, 0).x, tileXY(25, 121, 0).y], [0, 0])
})

test('自動挑層級：圖磚數不超過 30，再細一層就超過', () => {
  const b = bboxOfPoints([
    [24.25 - 0.36, 120.52 - 0.4],
    [24.25 + 0.36, 120.52 + 0.4],
  ]) // 約 80 公里見方
  const z = chooseZoom(b)
  assert.ok(tilesForBbox(b, z).length <= 30)
  assert.ok(tilesForBbox(b, z + 1).length > 30)
  assert.equal(chooseZoom(bboxOfPoints([[25, 121]])), 12, '只有一點就用最細的 z12')
})

test('雙線性內插：像素中心對齊；斜坡中間取得到中間值', () => {
  const heights = new Float32Array(256 * 256)
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) heights[y * 256 + x] = x * 10
  const t: DemTile = { z: 12, x: 0, y: 0, heights }
  assert.equal(sampleTile(t, 100.5, 50.5), 1000)
  assert.equal(sampleTile(t, 100.75, 50.5), 1002.5)
  assert.equal(sampleTile(t, -5, 0), 0, '超出邊緣就夾住')
})

function fakeTiles(heightAt: (px: number, py: number) => number) {
  const calls: string[] = []
  let png: Uint8Array | null = null
  const fetchImpl = async (url: string) => {
    calls.push(url)
    png ??= await terrariumPng(heightAt)
    return new Response(png as Uint8Array<ArrayBuffer>, { status: 200 })
  }
  return { fetchImpl, calls }
}

test('同一張圖磚只抓一次（同時要也一樣）；記憶體上限會淘汰最久沒用的', async () => {
  const f = fakeTiles(() => 50)
  const d = new DemSource({ fetchImpl: f.fetchImpl, retryDelayMs: 1 })
  const pts: [number, number][] = [
    [25.0777, 121.2328],
    [25.078, 121.233],
  ]
  const [a, b] = await Promise.all([d.heights(pts, { zoom: 12 }), d.heights(pts, { zoom: 12 })])
  assert.deepEqual(a, [50, 50])
  assert.deepEqual(b, [50, 50])
  assert.equal(f.calls.length, 1)
  assert.match(f.calls[0], /terrarium\/12\/3427\/1753\.png$/)
  await d.heights(pts, { zoom: 12 })
  assert.equal(f.calls.length, 1, '記住了，不重抓')
  const small = new DemSource({ fetchImpl: f.fetchImpl, maxCached: 1, retryDelayMs: 1 })
  await small.heights([[25.0777, 121.2328]], { zoom: 12 })
  await small.heights([[23.4699, 120.9575]], { zoom: 12 })
  await small.heights([[25.0777, 121.2328]], { zoom: 12 })
  assert.equal(f.calls.length, 4, '只留一張：換來換去要重抓')
})

test('海底當海面 0（算視線看的是海面）；要原始值可以關掉', async () => {
  const f = fakeTiles(() => -120)
  const d = new DemSource({ fetchImpl: f.fetchImpl, retryDelayMs: 1 })
  assert.deepEqual(await d.heights([[24.5, 122.3]]), [0])
  assert.deepEqual(await d.heights([[24.5, 122.3]], { seaLevel: false }), [-120])
})

test('抓不到：重試 3 次後丟 DemError，說要連網——不會把抓不到的地方當 0 公尺算下去', async () => {
  let n = 0
  const d = new DemSource({
    fetchImpl: async () => {
      n++
      return new Response('nope', { status: 503 })
    },
    retryDelayMs: 1,
  })
  await assert.rejects(d.heights([[25, 121]]), (e: unknown) => e instanceof DemError && /需要連網/.test(e.message) && /回 503/.test(e.message))
  assert.equal(n, 3)
})

test('網路斷掉：訊息講「連不上」，不夾瀏覽器的英文（Failed to fetch／Load failed）', async () => {
  const d = new DemSource({
    fetchImpl: async () => {
      throw new TypeError('Load failed')
    },
    retryDelayMs: 1,
  })
  await assert.rejects(d.heights([[25, 121]]), (e: unknown) => e instanceof DemError && /連不上/.test(e.message) && !/Load failed/.test(e.message))
})
