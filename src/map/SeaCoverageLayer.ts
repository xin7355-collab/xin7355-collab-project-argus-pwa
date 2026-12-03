import L from 'leaflet'
import { dem, DEM_MAX_ZOOM, type DemTile } from '../lib/dem'
import { demPixelFor, maskLand, ringBounds, rgba, type SeaShape } from '../lib/seaMask'

/**
 * 只畫海上的涵蓋圖層：一格一格畫（跟地圖圖磚一樣），每格先畫涵蓋範圍，再用同一格的地形圖磚把陸地擦掉。
 * 一格一格畫的好處：只算看得到的地方；放大時海岸線跟著變細（第 12 層約 30 公尺）；跟地圖對得剛好。
 *
 * 地形圖磚抓不到（沒網路）的那幾格：海陸都畫、呼叫 onDemFail 讓畫面講一聲，
 * 不畫成一片空白（那樣看起來像「沒有涵蓋」）。
 */
export function createSeaCoverageLayer(shapes: SeaShape[], opts: { fill: number; onDemFail: () => void; className?: string }): L.GridLayer {
  const boxes = shapes.map((s) => ringBounds(s.ring))
  const all = boxes.reduce(
    (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] as [number, number, number, number],
    [Infinity, Infinity, -Infinity, -Infinity] as [number, number, number, number],
  )
  const Layer = L.GridLayer.extend({
    createTile(this: L.GridLayer & { _map: L.Map }, coords: L.Coords, done: L.DoneCallback) {
      const tile = document.createElement('canvas')
      tile.width = 256
      tile.height = 256
      const map = this._map
      const z = coords.z
      const ox = coords.x * 256
      const oy = coords.y * 256
      const nw = map.unproject([ox, oy], z)
      const se = map.unproject([ox + 256, oy + 256], z)
      const hit = shapes.filter((_, i) => {
        const [s, w, n, e] = boxes[i]
        return n >= se.lat && s <= nw.lat && e >= nw.lng && w <= se.lng
      })
      if (!hit.length) {
        queueMicrotask(() => done(undefined, tile))
        return tile
      }
      const ctx = tile.getContext('2d', { willReadFrequently: true })
      if (!ctx) {
        queueMicrotask(() => done(undefined, tile))
        return tile
      }
      for (const s of hit) {
        ctx.beginPath()
        s.ring.forEach(([la, ln], i) => {
          const p = map.project([la, ln], z)
          if (i) ctx.lineTo(p.x - ox, p.y - oy)
          else ctx.moveTo(p.x - ox, p.y - oy)
        })
        ctx.closePath()
        ctx.fillStyle = rgba(s.color, opts.fill)
        ctx.fill()
        ctx.strokeStyle = rgba(s.color, 0.9)
        ctx.lineWidth = 2
        ctx.stroke()
      }
      const q = demPixelFor(z, coords.x, coords.y, 0, 0, DEM_MAX_ZOOM)
      dem
        .tile(q.zD, q.xD, q.yD)
        .then((t: DemTile) => {
          const img = ctx.getImageData(0, 0, 256, 256)
          const h = t.heights
          maskLand(
            img.data,
            256,
            256,
            z <= DEM_MAX_ZOOM
              ? (px, py) => h[py * 256 + px]
              : (px, py) => {
                  const d = demPixelFor(z, coords.x, coords.y, px, py, DEM_MAX_ZOOM)
                  return h[d.iy * 256 + d.ix]
                },
          )
          ctx.putImageData(img, 0, 0)
          done(undefined, tile)
        })
        .catch(() => {
          opts.onDemFail()
          done(undefined, tile)
        })
      return tile
    },
  })
  // Leaflet 的型別宣告把 extend 出來的類別建構子寫成不收參數，實際上收 options
  const Ctor = Layer as unknown as new (o: L.GridLayerOptions) => L.GridLayer
  return new Ctor({
    pane: 'overlayPane',
    tileSize: 256,
    updateWhenZooming: false,
    keepBuffer: 1,
    className: opts.className ?? '',
    bounds: L.latLngBounds([all[0], all[1]], [all[2], all[3]]),
  })
}
