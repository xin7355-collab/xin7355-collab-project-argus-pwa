import { useTacticalStore } from '../store/tacticalStore'
import { computeIrCoverage, renderOnly, rgbaToUrl, displayOf } from '../lib/irCompute'
import { CLS } from '../lib/viewshed'

let ctrl: AbortController | null = null
let redrawSeq = 0

/** 海面上「看得到（偵測以上）」與「浪遮（間歇）」的比例；沒有海面回 null。 */
export function seaShares(counts: Float64Array): { vis: number; wave: number } | null {
  let total = 0
  for (let i = 1; i < counts.length; i++) if (i !== CLS.OBST_SELF) total += counts[i]
  if (!total) return null
  return { vis: (counts[CLS.VIS_I] + counts[CLS.VIS_R] + counts[CLS.VIS_D]) / total, wave: counts[CLS.WAVE] / total }
}

function doneText(cov: Awaited<ReturnType<typeof computeIrCoverage>>): string {
  const sea = seaShares(cov.out.image.seaCounts)
  const osm = cov.obstacleErrors.length ? '（⚠ 有站沒抓到建物樹林，只算地形）' : ''
  const seaText = sea === null ? '' : `：海面看得到 ${Math.round(sea.vis * 100)}%${sea.wave > 0.005 ? `、浪遮 ${Math.round(sea.wave * 100)}%` : ''}`
  return `🌡️ 紅外線涵蓋算好了${seaText}${osm}；點地圖任一點看被什麼擋`
}

/**
 * 按「計算涵蓋與盲區」。面板關掉也會算完（狀態在 store），算完把圖層打開。
 *
 * 分兩段：先用地形（加上手機裡存過的建物樹林）馬上畫出一版；沒存過的站再向 OpenStreetMap 抓，
 * 抓到重算一次。公共伺服器實測要等 40 秒到 1 分鐘，不能讓人對著空白乾等。
 * 失敗時紅字講原因與能做什麼；按「停止」不算失敗（第一版留著）。
 */
export async function runIrCoverage(): Promise<void> {
  const st = useTacticalStore.getState()
  if (st.irBusy) return
  ctrl = new AbortController()
  const signal = ctrl.signal
  st.setIrBusy(true)
  st.setIrError(null)
  st.setIrProgress('準備中…')
  const progress = (t: string) => useTacticalStore.getState().setIrProgress(t)
  let phase1 = false
  try {
    const cov = await computeIrCoverage(st.irStations, st.irSettings, st.irManual, progress, signal, { osm: 'cache' })
    let s2 = useTacticalStore.getState()
    s2.setIrCoverage(cov)
    s2.setShowIr(true)
    phase1 = true
    if (cov.osmPending.length) {
      s2.setStatus('🌡️ 先畫好地形版；建物、樹林還在向 OpenStreetMap 抓（常要 40 秒到 1 分鐘），抓到會自動更新')
      const full = await computeIrCoverage(s2.irStations, s2.irSettings, s2.irManual, progress, signal, { osm: 'fetch' })
      s2 = useTacticalStore.getState()
      s2.setIrCoverage(full)
      s2.setStatus(doneText(full).replace('算好了', '已加上建物、樹林'))
    } else s2.setStatus(doneText(cov))
  } catch (e) {
    const s2 = useTacticalStore.getState()
    if (e instanceof DOMException && e.name === 'AbortError') s2.setStatus(phase1 ? '🌡️ 已停止：地圖上是只算地形的那一版' : '🌡️ 紅外線涵蓋：已停止')
    else {
      const msg = e instanceof Error ? e.message : '計算失敗，再按一次'
      s2.setIrError(msg)
      s2.setStatus(`⚠ 紅外線涵蓋：${msg}`)
    }
  } finally {
    const s2 = useTacticalStore.getState()
    s2.setIrBusy(false)
    s2.setIrProgress('')
    ctrl = null
  }
}

/**
 * 換鏡頭、換畫法：視線不用重算，只重畫。連按好幾下只採用最後一次。
 * 失敗時舊圖留著並說一聲（不默默停在跟選項不符的圖）。
 */
export async function redrawIrCoverage(): Promise<void> {
  const st = useTacticalStore.getState()
  const cov = st.irCoverage
  if (!cov || st.irBusy) return
  const my = ++redrawSeq
  try {
    const image = await renderOnly(cov.out.results, displayOf(st.irSettings))
    if (my !== redrawSeq) return
    const imageUrl = await rgbaToUrl(image.rgba, image.w, image.h)
    const s2 = useTacticalStore.getState()
    if (my !== redrawSeq || s2.irCoverage !== cov) {
      URL.revokeObjectURL(imageUrl)
      return
    }
    s2.setIrCoverage({ ...cov, out: { ...cov.out, image }, imageUrl })
  } catch (e) {
    useTacticalStore.getState().setStatus(`⚠ 重畫涵蓋圖失敗（${e instanceof Error ? e.message : '不明原因'}）：按「重新計算」`)
  }
}

export function stopIrCoverage(): void {
  ctrl?.abort()
}
