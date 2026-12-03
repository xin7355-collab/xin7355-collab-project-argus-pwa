import { useTacticalStore } from '../store/tacticalStore'

/**
 * 「📥 匯入站台」：放在各站台面板最上面。
 * 以前只在功能清單有一格、各面板的「匯入備份」藏在最底下，使用者以為要到設定裡找。
 */
export function ImportStationsButton() {
  const openGalepostImport = useTacticalStore((s) => s.openGalepostImport)
  return (
    <button
      type="button"
      onClick={() => openGalepostImport(null)}
      className="mb-3 flex min-h-[2.75rem] w-full items-center justify-center gap-1.5 rounded-lg border border-sky-500/60 bg-sky-500/10 px-3 text-sm font-semibold text-sky-200 active:scale-95"
    >
      📥 匯入站台（風哨的備份或同步包）
    </button>
  )
}
