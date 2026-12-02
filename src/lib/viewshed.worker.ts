// 視域計算放 Web Worker：一站約數百萬個取樣點，放主執行緒會讓畫面卡一兩秒。
// 算法全在 viewshed.ts，這裡只負責收工作、回報進度、把結果搬回去（陣列用 transfer，不複製）。
//   run：算視線＋畫圖。render：只重畫（換鏡頭、換畫法），結果由主執行緒複製一份傳來。
import { runIrJob, renderViewshed, type IrJob, type ViewshedResult, type DisplayOpts } from './viewshed.ts'

type Msg = { id: number; type: 'run'; job: IrJob } | { id: number; type: 'render'; results: ViewshedResult[]; display: DisplayOpts; maxPx?: number }

interface Ctx {
  onmessage: ((ev: MessageEvent<Msg>) => void) | null
  postMessage: (msg: unknown, transfer?: Transferable[]) => void
}
const ctx = self as unknown as Ctx

ctx.onmessage = (ev) => {
  const m = ev.data
  try {
    if (m.type === 'render') {
      const image = renderViewshed(m.results, { maxPx: m.maxPx, display: m.display })
      ctx.postMessage({ id: m.id, type: 'image', image }, [image.rgba.buffer])
      return
    }
    const out = runIrJob(m.job, (text, frac) => ctx.postMessage({ id: m.id, type: 'progress', text, frac }))
    const transfer: Transferable[] = [out.image.rgba.buffer]
    for (const r of out.results) transfer.push(r.rayStart.buffer, r.runEnd.buffer, r.runCls.buffer, r.runBlock.buffer)
    ctx.postMessage({ id: m.id, type: 'done', out }, transfer)
  } catch (e) {
    ctx.postMessage({ id: m.id, type: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}
