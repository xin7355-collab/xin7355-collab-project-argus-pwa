// 探測地形高程來源（手動觸發，見 .github/workflows/dem-probe.yml）。開發沙箱連不到這些主機。
// 1. AWS Terrain Tiles（Terrarium PNG）：連不連得到、瀏覽器能不能直接讀（CORS）、快取標頭，
//    並自己解 PNG 讀出幾個公開地標的高度（玉山主峰、桃園國際機場、外海），確認公式與解析度。
// 2. Open-Meteo 限流實驗：連續送 100 個座標一次的查詢，看第幾次開始被擋——證明「照座標數計費」，
//    也就是 App 地形遮蔽（一次約 1,000 點）為什麼會「高程服務暫時限流」。
// 只用公開地標；不讀任何 Secret；紀錄只印數字與標頭。
import zlib from 'node:zlib'

const ORIGIN = 'https://argus-app.xin7355.workers.dev'
const line = (s = '') => console.log(s)
const errCode = (e) => e?.cause?.code || e?.code || e?.message || String(e)

/** 最小 PNG 解碼：8 位元、RGB／RGBA、不交錯（Terrarium 圖磚就是這種）。 */
export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG')
  let off = 8
  let w = 0
  let h = 0
  let ch = 0
  const idat = []
  while (off < buf.length) {
    const len = buf.readUInt32BE(off)
    const type = buf.toString('ascii', off + 4, off + 8)
    const data = buf.subarray(off + 8, off + 8 + len)
    if (type === 'IHDR') {
      w = data.readUInt32BE(0)
      h = data.readUInt32BE(4)
      const depth = data[8]
      const color = data[9]
      if (depth !== 8 || (color !== 2 && color !== 6) || data[12] !== 0) throw new Error(`不支援的 PNG 格式 depth=${depth} color=${color}`)
      ch = color === 2 ? 3 : 4
    } else if (type === 'IDAT') idat.push(data)
    else if (type === 'IEND') break
    off += 12 + len
  }
  const raw = zlib.inflateSync(Buffer.concat(idat))
  const stride = w * ch
  const out = Buffer.alloc(h * stride)
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? out[y * stride + x - ch] : 0
      const b = y > 0 ? out[(y - 1) * stride + x] : 0
      const c = x >= ch && y > 0 ? out[(y - 1) * stride + x - ch] : 0
      let v = src[x]
      if (f === 1) v += a
      else if (f === 2) v += b
      else if (f === 3) v += (a + b) >> 1
      else if (f === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      out[y * stride + x] = v & 255
    }
  }
  return { w, h, ch, data: out }
}

const tileOf = (lat, lng, z) => {
  const n = 2 ** z
  const x = ((lng + 180) / 360) * n
  const r = (lat * Math.PI) / 180
  const y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n
  return { x: Math.floor(x), y: Math.floor(y), fx: x - Math.floor(x), fy: y - Math.floor(y) }
}

line('== 1. AWS Terrain Tiles（Terrarium）==')
const SPOTS = [
  ['玉山主峰（3,952 m）', 23.4699, 120.9575],
  ['桃園國際機場（約 30 m）', 25.0777, 121.2328],
  ['外海（應為海面以下的海底地形）', 24.5, 122.3],
]
for (const base of ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium', 'https://elevation-tiles-prod.s3.amazonaws.com/terrarium']) {
  line(`-- ${base}`)
  for (const [name, lat, lng] of SPOTS) {
    for (const z of [12, 10]) {
      const t = tileOf(lat, lng, z)
      const url = `${base}/${z}/${t.x}/${t.y}.png`
      try {
        const r = await fetch(url, { headers: { origin: ORIGIN }, signal: AbortSignal.timeout(30000) })
        const buf = Buffer.from(await r.arrayBuffer())
        let elev = '—'
        if (r.ok) {
          const png = decodePng(buf)
          const px = Math.min(png.w - 1, Math.floor(t.fx * png.w))
          const py = Math.min(png.h - 1, Math.floor(t.fy * png.h))
          const i = (py * png.w + px) * png.ch
          elev = `${(png.data[i] * 256 + png.data[i + 1] + png.data[i + 2] / 256 - 32768).toFixed(1)} m（${png.w}×${png.h}、${png.ch} 通道）`
        }
        line(
          `${r.ok ? '✅' : '❌'} ${name} z${z}：HTTP ${r.status}；${buf.length} B；CORS=${r.headers.get('access-control-allow-origin') ?? '（沒有）'}；` +
            `cache-control=${r.headers.get('cache-control') ?? '（沒有）'}；高度 ${elev}`,
        )
      } catch (e) {
        line(`❌ ${name} z${z}：${errCode(e)}`)
      }
    }
  }
}

line()
line('== 2. Open-Meteo 限流實驗（每次 100 個座標，連續送）==')
const pts = Array.from({ length: 100 }, (_, i) => [24 + (i % 10) * 0.05, 121 + Math.floor(i / 10) * 0.05])
const url =
  `https://api.open-meteo.com/v1/forecast?latitude=${pts.map((p) => p[0].toFixed(3)).join(',')}` +
  `&longitude=${pts.map((p) => p[1].toFixed(3)).join(',')}&current=temperature_2m&timezone=UTC`
for (let i = 1; i <= 9; i++) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(30000) })
    const body = await r.text()
    const reason = r.ok ? '' : `；原因：${body.slice(0, 160)}`
    line(`第 ${i} 次（累計 ${i * 100} 點）：HTTP ${r.status}${reason}`)
  } catch (e) {
    line(`第 ${i} 次：${errCode(e)}`)
  }
  await new Promise((r) => setTimeout(r, 300))
}
