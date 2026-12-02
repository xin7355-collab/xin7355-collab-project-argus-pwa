// ── 地形遮蔽覆蓋（terrain line-of-sight）──────────────────────
//
// 把無線電覆蓋從「圓圈」升級成「被山切出的真實形狀」：沿多條方位射線取樣地形
// 高程(AWS 地形圖磚，免金鑰，見 dem.ts)，逐點檢查發射天線頂到目標的直線是否被地形
// (含地球曲率 k=4/3 等效半徑)擋住，找出每個方位「還看得到」的最遠點，連成多邊形。
//
// 數位電台在山後＝直接斷訊，所以此形狀比圓圈更貼近實況。需連網取高程。

import { antennaTopM } from './radio.ts'
import { dem } from './dem.ts'

const R_EARTH = 6371000
const DEG = Math.PI / 180

/** 由起點、方位、距離求終點座標（大圓）。 */
function dest(lat: number, lng: number, brgDeg: number, distM: number): [number, number] {
  const br = brgDeg * DEG
  const dR = distM / R_EARTH
  const la1 = lat * DEG
  const lo1 = lng * DEG
  const la2 = Math.asin(Math.sin(la1) * Math.cos(dR) + Math.cos(la1) * Math.sin(dR) * Math.cos(br))
  const lo2 = lo1 + Math.atan2(Math.sin(br) * Math.sin(dR) * Math.cos(la1), Math.cos(dR) - Math.sin(la1) * Math.sin(la2))
  return [la2 / DEG, lo2 / DEG]
}

/**
 * 批次查高程（公尺）：讀 AWS 地形圖磚（見 dem.ts），海面以下當 0。抓不到丟 DemError（訊息可直接給人看）。
 *
 * 以前一律向 Open-Meteo 要，它照座標數算額度（每分鐘 600 個）；地形遮蔽一次 1,000 點，
 * 實測第 7 批就 429——就是使用者看到的「高程服務暫時限流」。圖磚是一張蓋一大片，
 * 點再多也只抓那幾張，還能離線（service worker 快取）。
 */
export async function elevationBatch(pts: [number, number][]): Promise<number[]> {
  return dem.heights(pts)
}

export interface TerrainOpts {
  bearings?: number
  /** 每方位取樣點數。 */
  steps?: number
}

/** 地形遮蔽計算輸入（通用：無線電中繼台或雷達站皆可）。 */
export interface TerrainInput {
  lat: number
  lng: number
  /** 天線/雷達架設高度(m)。 */
  antennaM: number
  /** 目標/收訊端高度(m)。 */
  targetM: number
  /** RF 涵蓋上限(km)——地形只會讓它更短，不會更長。 */
  maxKm: number
  /** 等效地球半徑因子（大氣折射）：日間 4/3、夜間海面逆溫更大。預設 4/3。 */
  kFactor?: number
  /**
   * 工作頻率(MHz)。有給就額外要求第一 Fresnel 區 60% 淨空，而不是只看「有沒有擋到」。
   * 純幾何視線會把「擦過稜線」判為暢通，實際上繞射損耗很大——VHF 尤其明顯：
   *   145MHz 走 40km，F1 半徑約 144m，需淨空 86m；
   *   X 波段 9.4GHz 同距離只需 11m（波長短，Fresnel 區小）。
   * 因此同一套實作用頻率驅動，對無線電與雷達自動給出合理的嚴格度。
   * 不給則退回純幾何判定（與舊行為相同）。
   */
  freqMHz?: number
}

/**
 * 第一 Fresnel 區半徑(m)。d1/d2 為該點到兩端的距離(km)，D 為總路徑長(km)。
 *   F1 = 17.32 × √( d1·d2 / (f_GHz · D) )
 */
export function fresnelRadiusM(d1Km: number, d2Km: number, freqMHz: number, totalKm: number): number {
  const fGHz = Math.max(0.001, freqMHz / 1000)
  if (!(totalKm > 0)) return 0
  return 17.32 * Math.sqrt(Math.max(0, (d1Km * d2Km) / (fGHz * totalKm)))
}

/**
 * 算出地形遮蔽覆蓋多邊形（每方位一個「最遠可視點」）。
 * 失敗（無網路等）會 throw，呼叫端保留原本圓圈即可。
 */
export async function terrainCoverage(inp: TerrainInput, opts: TerrainOpts = {}): Promise<[number, number][]> {
  const { lat, lng, antennaM, targetM, maxKm } = inp
  const k = inp.kFactor ?? 4 / 3
  if (!(maxKm > 0)) return []

  // ── 取樣密度（72 方位 × 60 點 ≈ 4,300 點，全部從地形圖磚取樣，不再一點一點問伺服器）──
  //
  // 冪次分佈（d ∝ (s/steps)^1.6）：近場密、遠場疏。近場視線仰角變化快，一座近山就能擋掉
  // 整個方位；遠場地球曲率已把視線抬高，要擋住得是很高的地形。
  //
  // 以前受 Open-Meteo 額度限制只取 36×28≈1,000 點（240km 站遠場間距約 13km，小離島會漏掉）；
  // 改讀圖磚後點數不影響下載量（只看蓋到幾張圖磚），加密到 72×60，240km 站遠場間距約 6km。
  const bearings = opts.bearings ?? 72
  const steps = opts.steps ?? 60
  const SPREAD = 1.6

  // 各取樣點距站台的距離(km)，近密遠疏
  const distKm: number[] = []
  for (let s = 1; s <= steps; s++) distKm.push(maxKm * Math.pow(s / steps, SPREAD))

  // 取樣點：第 0 個是站台本身，其後每方位 steps 個
  const pts: [number, number][] = [[lat, lng]]
  for (let b = 0; b < bearings; b++) {
    const brg = (b / bearings) * 360
    for (const d of distKm) pts.push(dest(lat, lng, brg, d * 1000))
  }

  const elevs = await elevationBatch(pts)
  // 天線頂海拔＝站點地面高程（本函式自查的 DEM）＋天線高（antennaTopM 一致處理：
  // 一般鐵塔高相加；>300m 視為絕對海拔不重複加）。與涵蓋圈用同一套邏輯。
  const H0 = antennaTopM(elevs[0], antennaM) + 3

  const ring: [number, number][] = []
  let p = 1
  for (let b = 0; b < bearings; b++) {
    const brg = (b / bearings) * 360
    const g: number[] = []
    for (let s = 0; s < steps; s++) g.push(elevs[p + s])
    p += steps

    let reachM = 0
    for (let s = 1; s <= steps; s++) {
      const dKm = distKm[s - 1]
      const dM = dKm * 1000
      const Hr = g[s - 1] + targetM // 目標/收訊端高（海拔）
      let clear = true
      for (let m = 1; m < s; m++) {
        const dmKm = distKm[m - 1]
        const dmM = dmKm * 1000
        const losH = H0 + ((Hr - H0) * dmM) / dM // 視線在 dm 處的海拔高度
        const bulge = (dmM * (dM - dmM)) / (2 * k * R_EARTH) // 地球曲率抬升（隨 k 變）
        // 有給頻率 → 要求第一 Fresnel 區 60% 淨空（純幾何會把擦過稜線判為暢通，
        // 但實際繞射損耗很大）。沒給就退回純幾何，與舊行為一致。
        const need = inp.freqMHz ? 0.6 * fresnelRadiusM(dmKm, dKm - dmKm, inp.freqMHz, dKm) : 0
        if (g[m - 1] + bulge + need > losH) {
          clear = false
          break
        }
      }
      if (clear) reachM = dM // 記錄最遠可視（可越過山脊看到遠方山谷）
    }
    ring.push(reachM > 0 ? dest(lat, lng, brg, reachM) : [lat, lng])
  }
  return ring
}
