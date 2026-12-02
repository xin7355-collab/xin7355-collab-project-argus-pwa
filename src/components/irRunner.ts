import { useTacticalStore } from '../store/tacticalStore'
import { computeIrCoverage } from '../lib/irCompute'
import { CLS } from '../lib/viewshed'

let ctrl: AbortController | null = null

/** 海面上「看得到（偵測以上）」與「浪遮（間歇）」的比例；沒有海面回 null。 */
export function seaShares(counts: Float64Array): { vis: number; wave: number } | null {
  let total = 0
  for (let i = 1; i < counts.length; i++) if (i !== CLS.OBST_SELF) total += counts[i]
  if (!total) return null
  return { vis: (counts[CLS.VIS_I] + counts[CLS.VIS_R] + counts[CLS.VIS_D]) / total, wave: counts[CLS.WAVE] / total }
}

/**
 * 按「計算涵蓋與盲區」。面板關掉也會算完（狀態在 store），算完把圖層打開。
 * 失敗時紅字講原因與能做什麼；按「停止」不算失敗。
 */
export async function runIrCoverage(): Promise<void> {
  const st = useTacticalStore.getState()
  if (st.irBusy) return
  ctrl = new AbortController()
  st.setIrBusy(true)
  st.setIrError(null)
  st.setIrProgress('準備中…')
  try {
    const cov = await computeIrCoverage(st.irStations, st.irSettings, (t) => useTacticalStore.getState().setIrProgress(t), ctrl.signal)
    const s2 = useTacticalStore.getState()
    s2.setIrCoverage(cov)
    s2.setShowIr(true)
    const sea = seaShares(cov.out.image.seaCounts)
    const osm = cov.obstacleErrors.length ? '（⚠ 有站沒抓到建物樹林，只算地形）' : ''
    const seaText = sea === null ? '' : `：海面看得到 ${Math.round(sea.vis * 100)}%${sea.wave > 0.005 ? `、浪遮 ${Math.round(sea.wave * 100)}%` : ''}`
    s2.setStatus(`🌡️ 紅外線涵蓋算好了${seaText}${osm}；點地圖任一點看被什麼擋`)
  } catch (e) {
    const s2 = useTacticalStore.getState()
    if (e instanceof DOMException && e.name === 'AbortError') s2.setStatus('🌡️ 紅外線涵蓋：已停止')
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

export function stopIrCoverage(): void {
  ctrl?.abort()
}
