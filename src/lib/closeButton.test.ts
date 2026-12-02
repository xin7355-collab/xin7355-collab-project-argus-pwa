import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

// 只有 ✕ 字本身那麼大的關閉鈕（實測 13×24 px）手指很難按。關閉鈕一律用 CloseButton（44×44）。
// 這裡掃元件原始碼找「內容只有 ✕ 的 <button>」：新面板照抄舊寫法就會紅。
test('關閉鈕一律用 CloseButton，不再手寫只有 ✕ 的小按鈕', () => {
  const bad: string[] = []
  for (const dir of ['../components/', '../globe/', '../map/']) {
    const base = new URL(dir, import.meta.url)
    for (const f of readdirSync(base)) {
      if (!f.endsWith('.tsx') || f === 'CloseButton.tsx') continue
      const src = readFileSync(new URL(f, base), 'utf8')
      for (const m of src.matchAll(/<button\b(?:(?!<\/button>)[\s\S])*?>\s*✕\s*<\/button>/g)) {
        bad.push(`${dir}${f}:${src.slice(0, m.index).split('\n').length}`)
      }
    }
  }
  assert.deepEqual(bad, [], `這些還是手寫的小 ✕：${bad.join('、')}`)
})
