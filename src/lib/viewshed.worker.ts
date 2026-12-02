// 視域計算放 Web Worker：一站約數百萬個取樣點，放主執行緒會讓畫面卡一兩秒。
// 算法全在 viewshed.ts（runIrJob），這裡只負責收工作、回報進度、把結果搬回去（陣列用 transfer，不複製）。
import { runIrJob, type IrJob } from './viewshed.ts'

interface Ctx {
  onmessage: ((ev: MessageEvent<{ id: number; job: IrJob }>) => void) | null
  postMessage: (msg: unknown, transfer?: Transferable[]) => void
}
const ctx = self as unknown as Ctx

ctx.onmessage = (ev) => {
  const { id, job } = ev.data
  try {
    const out = runIrJob(job, (text, frac) => ctx.postMessage({ id, type: 'progress', text, frac }))
    const transfer: Transferable[] = [out.image.rgba.buffer]
    for (const r of out.results) transfer.push(r.rayStart.buffer, r.runEnd.buffer, r.runCls.buffer, r.runBlock.buffer)
    ctx.postMessage({ id, type: 'done', out }, transfer)
  } catch (e) {
    ctx.postMessage({ id, type: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}
