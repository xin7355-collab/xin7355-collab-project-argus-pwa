import { useTacticalStore } from '../store/tacticalStore'
import { manualKind, minPoints } from '../lib/irManual'

/**
 * 在地圖上畫手動障礙物／盲區時，抽屜上方的工具列：點了幾點、復原一點、完成、取消。
 * 放在跟量距離同一欄（靠近拇指、不擋地圖中間）。
 */
export function IrDrawBar() {
  const draw = useTacticalStore((s) => s.irDraw)
  const undo = useTacticalStore((s) => s.undoIrDrawPoint)
  const setDraw = useTacticalStore((s) => s.setIrDraw)
  const addIrManual = useTacticalStore((s) => s.addIrManual)
  const setOpenTool = useTacticalStore((s) => s.setOpenTool)
  const setIrTab = useTacticalStore((s) => s.setIrTab)
  const setStatus = useTacticalStore((s) => s.setStatus)
  if (!draw) return null
  const info = manualKind(draw.kind)
  const need = minPoints(draw.closed)
  const ok = draw.pts.length >= need

  const back = () => {
    setIrTab('manual')
    setOpenTool('irstation')
  }
  const finish = () => {
    if (!ok) return
    const saved = addIrManual({ name: draw.name, kind: draw.kind, heightM: draw.heightM, closed: draw.closed, pts: draw.pts })
    setDraw(null)
    setStatus(saved ? `✏️ 已存「${draw.name || info.label}」；按「重新計算」把它算進去` : '⚠ 存不起來：點數不夠或座標不對，再畫一次')
    back()
  }
  const cancel = () => {
    setDraw(null)
    setStatus('✏️ 已取消，沒有存')
    back()
  }

  return (
    <div className="pointer-events-auto flex w-full flex-col gap-1.5 rounded-xl border border-orange-400/60 bg-slate-900/95 p-2.5 shadow-lg">
      <div className="text-xs text-slate-200">
        ✏️ 畫{info.icon}{info.label}（{draw.closed ? '面' : '線'}）：<b>點地圖加點</b>，已 {draw.pts.length} 點
        {!ok && <span className="text-slate-400">，至少 {need} 點</span>}
      </div>
      <div className="flex gap-1.5">
        <button onClick={undo} disabled={!draw.pts.length} className="min-h-[2.75rem] flex-1 rounded-lg border border-slate-600 text-sm text-slate-200 active:scale-95 disabled:opacity-40">
          ↶ 復原一點
        </button>
        <button onClick={finish} disabled={!ok} className="min-h-[2.75rem] flex-1 rounded-lg border border-orange-400 bg-orange-400/15 text-sm font-semibold text-orange-300 active:scale-95 disabled:opacity-40">
          ✓ 完成
        </button>
        <button onClick={cancel} className="min-h-[2.75rem] flex-1 rounded-lg border border-slate-600 text-sm text-slate-300 active:scale-95">
          ✕ 取消
        </button>
      </div>
    </div>
  )
}
