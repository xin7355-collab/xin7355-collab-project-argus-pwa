// ── 海拔查詢（免金鑰）────────────────────────────────────────
//
// 先讀 AWS 地形圖磚（dem.ts，跟地形遮蔽同一份，抓過就記住、離線也能用）；
// 圖磚抓不到才退回 Open-Meteo 的單點查詢（一次 1 個座標，不會像整批查詢那樣撞到每分鐘 600 個的額度）。
// 海面一律回 0（地形圖磚的海底是負值，這裡要的是站台、據點的「地面」高）。
//
// ⚠️ 資料性質（動到「建築高度」之前必讀）
//
// 兩個來源都是 **DSM（地表模型）而非 DTM（裸地模型）**：地形圖磚在台灣主要來自 SRTM（衛星雷達，
// 約 30 公尺網格），Open-Meteo 是 Copernicus DEM GLO-90。量到的是「地表最上緣」，**本來就含部分建築與植被**，
// 只是被抹平在網格裡——單棟大樓會被鄰近地面平均掉，整片市區則會整體略為抬高。
//
// 因此若要加 OSM 的 building:height／building:levels，**不能直接疊加**，
// 否則同一棟建築會被算兩次：DSM 已抬高的地面 + 又加一次建物高。
// 紅外線站台的建物遮蔽（viewshed）就是照這個原則：建物高度只在「超出地表模型」的部分才算。

import { dem } from './dem.ts'

/**
 * 查單點海拔（公尺）。查不到回 null。圖磚與備援都加了逾時，避免海上網路卡死。
 */
export async function elevation(lat: number, lng: number): Promise<number | null> {
  try {
    const [h] = await dem.heights([[lat, lng]], { zoom: 12 })
    if (Number.isFinite(h)) return h
  } catch {
    // 圖磚抓不到：試 Open-Meteo 單點
  }
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  try {
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(5)}&longitude=${lng.toFixed(5)}`
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) throw new Error(`海拔服務 ${res.status}`)
    const j = (await res.json()) as { elevation?: number[] }
    const v = Array.isArray(j.elevation) ? j.elevation[0] : null
    return Number.isFinite(v as number) ? Math.max(0, v as number) : null
  } finally {
    clearTimeout(timeout)
  }
}
