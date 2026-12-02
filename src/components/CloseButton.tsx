/**
 * ✕ 鈕（關閉、清除、刪除共用）。可點範圍 44×44，是 Apple 建議的最小點擊尺寸。
 * 以前各面板的 ✕ 只有字本身那麼大（實測 13×24 px），手指很難按到。
 *
 * className 預設是負邊距＋顏色：標題列不會被撐高，✕ 看起來還在原來的位置，
 * 只是可點的範圍往四周長大。要放在別的地方（例如搜尋框裡）就整組換掉，記得帶顏色。
 */
export function CloseButton({
  onClick,
  label = '關閉',
  className = '-my-2 -mr-2 text-slate-300',
}: {
  onClick: () => void
  label?: string
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-xl leading-none active:scale-95 active:bg-white/10 ${className}`}
    >
      ✕
    </button>
  )
}
