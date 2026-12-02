import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setupAutoUpdate, markJustUpdated, consumeJustUpdated, type SwContainerLike, type DocLike } from './swUpdate.ts'

function harness(opts: { controller: boolean; visible?: boolean }) {
  let t = 0
  const ev: { change?: () => void; vis?: () => void } = {}
  let updates = 0
  let reloads = 0
  let pendings = 0
  let tick: (() => void) | null = null
  const sw: SwContainerLike = {
    controller: opts.controller ? {} : null,
    addEventListener: (_t, fn) => (ev.change = fn),
    removeEventListener: () => (ev.change = undefined),
    getRegistration: async () => ({
      update: async () => {
        updates++
      },
    }),
  }
  const doc: DocLike = {
    visibilityState: opts.visible === false ? 'hidden' : 'visible',
    addEventListener: (_t, fn) => (ev.vis = fn),
    removeEventListener: () => (ev.vis = undefined),
  }
  const stop = setupAutoUpdate({
    sw,
    doc,
    reload: () => reloads++,
    onPending: () => pendings++,
    now: () => t,
    setInterval: (fn) => {
      tick = fn
      return 1
    },
    clearInterval: () => (tick = null),
  })
  return {
    advance: (ms: number) => (t += ms),
    change: () => ev.change?.(),
    setVisible: (v: boolean) => {
      doc.visibilityState = v ? 'visible' : 'hidden'
      ev.vis?.()
    },
    tick: () => tick?.(),
    counts: () => ({ updates, reloads, pendings }),
    stop,
    flush: () => new Promise((r) => setTimeout(r, 0)),
  }
}

test('新版在剛打開時接手：馬上重新載入（只載一次）', () => {
  const h = harness({ controller: true })
  h.advance(3000)
  h.change()
  h.change()
  assert.equal(h.counts().reloads, 1)
})

test('第一次安裝（原本沒有舊版在管）不重載；之後的改版照樣會重載', () => {
  const h = harness({ controller: false })
  h.change()
  assert.equal(h.counts().reloads, 0, '第一次安裝不是改版')
  h.change()
  assert.equal(h.counts().reloads, 1, '同一頁之後又有新版：要重載')
})

test('正在用（打開超過 15 秒）時不硬重載：先講一聲，等切走或切回來再換', () => {
  const h = harness({ controller: true })
  h.advance(60_000)
  h.change()
  assert.deepEqual(h.counts(), { updates: 0, reloads: 0, pendings: 1 })
  h.setVisible(false)
  assert.equal(h.counts().reloads, 1, '切走時換')
})

test('等著換的時候切回來也換', () => {
  const h = harness({ controller: true })
  h.advance(60_000)
  h.change()
  h.setVisible(true)
  assert.equal(h.counts().reloads, 1)
})

test('切回前景、每 30 分鐘：問伺服器有沒有新版；停掉後不再問', async () => {
  const h = harness({ controller: true })
  h.setVisible(false)
  h.setVisible(true)
  h.tick()
  await h.flush()
  assert.equal(h.counts().updates, 2)
  h.stop()
  h.tick()
  await h.flush()
  assert.equal(h.counts().updates, 2)
})

test('背景時換版：使用者看不到，直接重載', () => {
  const h = harness({ controller: true, visible: false })
  h.advance(10 * 60_000)
  h.change()
  assert.equal(h.counts().reloads, 1)
})

test('「剛換上新版」只提示一次；沒有 sessionStorage 也不丟錯', () => {
  const m = new Map<string, string>()
  const s = { setItem: (k: string, v: string) => void m.set(k, v), getItem: (k: string) => m.get(k) ?? null, removeItem: (k: string) => void m.delete(k) }
  markJustUpdated(s)
  assert.equal(consumeJustUpdated(s), true)
  assert.equal(consumeJustUpdated(s), false)
  assert.equal(consumeJustUpdated(null), false)
  markJustUpdated(null)
})
