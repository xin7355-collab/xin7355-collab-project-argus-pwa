// 只給測試用：做假的 Terrarium 地形圖磚（PNG）。
// 用瀏覽器與 Node 都有的 CompressionStream，不用 node:zlib／Buffer
// （專案刻意不裝 @types/node，見 src/types/nodeTest.d.ts）。

function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff
  for (const b of buf) {
    crc ^= b
    for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const td = concat([new TextEncoder().encode(type), data])
  const head = new Uint8Array(4)
  new DataView(head.buffer).setUint32(0, data.length)
  const tail = new Uint8Array(4)
  new DataView(tail.buffer).setUint32(0, crc32(td))
  return concat([head, td, tail])
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(s).arrayBuffer())
}

/**
 * 做一張 w×h 的 PNG（8 位元 RGB）。filters 指定每一列用哪種濾波（0–4，用來測解碼器），
 * 預設全部 0。pixel(x, y) 回傳 [R, G, B]。
 */
export async function rgbPng(
  w: number,
  h: number,
  pixel: (x: number, y: number) => [number, number, number],
  filters?: number[],
): Promise<Uint8Array> {
  const stride = w * 3
  const img = new Uint8Array(h * stride)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b] = pixel(x, y)
      img.set([r, g, b], y * stride + x * 3)
    }
  const raw = new Uint8Array(h * (stride + 1))
  for (let y = 0; y < h; y++) {
    const f = filters?.[y] ?? 0
    raw[y * (stride + 1)] = f
    for (let x = 0; x < stride; x++) {
      const cur = img[y * stride + x]
      const a = x >= 3 ? img[y * stride + x - 3] : 0
      const b = y > 0 ? img[(y - 1) * stride + x] : 0
      const c = x >= 3 && y > 0 ? img[(y - 1) * stride + x - 3] : 0
      let pred = 0
      if (f === 1) pred = a
      else if (f === 2) pred = b
      else if (f === 3) pred = (a + b) >> 1
      else if (f === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      raw[y * (stride + 1) + 1 + x] = (cur - pred) & 255
    }
  }
  const ihdr = new Uint8Array(13)
  const dv = new DataView(ihdr.buffer)
  dv.setUint32(0, w)
  dv.setUint32(4, h)
  ihdr[8] = 8
  ihdr[9] = 2
  return concat([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', await deflate(raw)),
    chunk('IEND', new Uint8Array(0)),
  ])
}

/** 公尺 → Terrarium 的 [R, G, B]。 */
export function metersToTerrarium(m: number): [number, number, number] {
  const v = m + 32768
  const r = Math.floor(v / 256)
  const g = Math.floor(v) % 256
  const b = Math.min(255, Math.round((v - Math.floor(v)) * 256))
  return [r, g, b]
}

/** 一張 256×256 的 Terrarium 圖磚；heightAt(像素x, 像素y) 給高度（公尺）。 */
export function terrariumPng(heightAt: (px: number, py: number) => number): Promise<Uint8Array> {
  return rgbPng(256, 256, (x, y) => metersToTerrarium(heightAt(x, y)))
}
