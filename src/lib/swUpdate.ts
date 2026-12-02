// ── 新版自動換上：手機上的舊頁面偵測到新版就重新載入 ─────────────────────
//
// vite-plugin-pwa 的 autoUpdate（skipWaiting＋clientsClaim）只讓「新的 service worker 裝好就接手」，
// 已經開著的頁面還是舊的 JS。iPhone 主畫面 App 常從背景直接恢復、不重新整理，
// 所以會一直停在舊版，要完全關掉再開兩次才拿得到新版。使用者回報「沒看到紅外線站台」就是這樣。
//
// 做法：
//   1. App 切回前景、以及每 30 分鐘，問一次伺服器有沒有新版（registration.update()）。
//   2. 新版接手（controllerchange）時重新載入；第一次安裝（原本沒有舊版在管這頁）不重載。
//   3. 不在別人操作到一半時硬重載：剛打開／剛切回來 15 秒內才馬上換；
//      正在用的話等下次切回 App（或切走時）再換，並先跟使用者說一聲。
//   4. 重新載入前把地圖位置、模式寫進網址（#v=1&c=…），useShareLink 載入時會還原。
// 依賴都可注入，離線可測。

export interface SwContainerLike {
  controller: unknown
  addEventListener(type: 'controllerchange', fn: () => void): void
  removeEventListener(type: 'controllerchange', fn: () => void): void
  getRegistration(): Promise<{ update(): Promise<unknown> } | undefined>
}

export interface DocLike {
  visibilityState: string
  addEventListener(type: 'visibilitychange', fn: () => void): void
  removeEventListener(type: 'visibilitychange', fn: () => void): void
}

export interface AutoUpdateDeps {
  sw: SwContainerLike
  doc: DocLike
  /** 重新載入（呼叫端負責先把畫面位置寫進網址）。 */
  reload: () => void
  /** 新版已裝好、但使用者正在用：告訴他等一下會換。 */
  onPending?: () => void
  now?: () => number
  setInterval?: (fn: () => void, ms: number) => unknown
  clearInterval?: (id: unknown) => void
  intervalMs?: number
  /** 切回前景後幾毫秒內算「剛打開」，可以直接重載。 */
  freshMs?: number
}

export function setupAutoUpdate(d: AutoUpdateDeps): () => void {
  const now = d.now ?? (() => Date.now())
  const fresh = d.freshMs ?? 15_000
  let controlled = !!d.sw.controller
  let pending = false
  let reloading = false
  let visibleSince = now()

  const reload = () => {
    if (reloading) return
    reloading = true
    d.reload()
  }
  const check = () => {
    d.sw
      .getRegistration()
      .then((r) => r?.update())
      .catch(() => {
        /* 沒網路：下次再問 */
      })
  }
  const onChange = () => {
    // 原本沒有 service worker 在管這頁＝第一次安裝，不是改版
    if (!controlled) {
      controlled = true
      return
    }
    if (d.doc.visibilityState !== 'visible' || now() - visibleSince <= fresh) reload()
    else if (!pending) {
      pending = true
      d.onPending?.()
    }
  }
  const onVis = () => {
    if (d.doc.visibilityState === 'visible') {
      visibleSince = now()
      if (pending) reload()
      else check()
    } else if (pending) reload()
  }

  d.sw.addEventListener('controllerchange', onChange)
  d.doc.addEventListener('visibilitychange', onVis)
  const si = d.setInterval ?? ((fn, ms) => setInterval(fn, ms))
  const ci = d.clearInterval ?? ((id) => clearInterval(id as ReturnType<typeof setInterval>))
  const timer = si(check, d.intervalMs ?? 30 * 60_000)
  return () => {
    d.sw.removeEventListener('controllerchange', onChange)
    d.doc.removeEventListener('visibilitychange', onVis)
    ci(timer)
  }
}

const JUST_UPDATED = 'argus.justUpdated'

/** 重新載入前記一下：載入後要跟使用者說「已換上新版」。 */
export function markJustUpdated(storage: Pick<Storage, 'setItem'> | null = safeSession()): void {
  try {
    storage?.setItem(JUST_UPDATED, '1')
  } catch {
    /* 私密瀏覽：不提示也沒關係 */
  }
}

/** 是不是剛自動換上新版（讀一次就清掉）。 */
export function consumeJustUpdated(storage: Pick<Storage, 'getItem' | 'removeItem'> | null = safeSession()): boolean {
  try {
    if (storage?.getItem(JUST_UPDATED) !== '1') return false
    storage.removeItem(JUST_UPDATED)
    return true
  } catch {
    return false
  }
}

function safeSession(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage
  } catch {
    return null
  }
}
