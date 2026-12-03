import { useEffect } from 'react'
import { useTacticalStore } from '../store/tacticalStore'

/** 👆 點看座標開著時，抽屜上方的提示列：講現在點地圖會怎樣，給一顆夠大的「結束」。 */
export function PickCoordBar() {
  const active = useTacticalStore((s) => s.openTool === 'pickcoord')
  const setOpenTool = useTacticalStore((s) => s.setOpenTool)
  const setSheetSnap = useTacticalStore((s) => s.setSheetSnap)

  useEffect(() => {
    if (!active) return
    // 要點地圖就要看得到地圖：抽屜收到最低；量距離開著的話先關掉，免得點一下同時加一個量測點
    setSheetSnap('peek')
    const st = useTacticalStore.getState()
    if (st.measuring) st.toggleMeasure()
  }, [active, setSheetSnap])

  if (!active) return null
  return (
    <div className="pointer-events-auto flex w-full items-center gap-2 rounded-xl border border-yellow-400/60 bg-slate-900/95 p-2.5 shadow-lg">
      <span className="flex-1 text-sm text-slate-100">👆 點地圖任一點，就顯示那裡的座標</span>
      <button
        onClick={() => setOpenTool(null)}
        className="min-h-[2.75rem] shrink-0 rounded-lg border border-slate-500 px-3 text-sm font-semibold text-slate-200 active:scale-95"
      >
        ✕ 結束
      </button>
    </div>
  )
}
