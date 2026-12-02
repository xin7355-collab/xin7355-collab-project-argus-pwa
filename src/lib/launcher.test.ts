import { test } from 'node:test'
import assert from 'node:assert/strict'
import { GROUPS, PEEK_IDS, MAX_PEEK, SYNONYMS, visibleGroups, findItem, modeMeta, searchItems, normQuery, resolvePeek, togglePeek } from './launcher.ts'
import { TACTICAL_MODES } from '../types/index.ts'

// 直接拿 types 裡的模式清單（basic 是「沒有模式」，不算）。漏一個模式＝那個功能從 App 上消失。
const ALL_MODES = TACTICAL_MODES.filter((m) => m !== 'basic')

// 跟 App.tsx 掛載的工具面板（openTool）同步。
const ALL_TOOLS = [
  'layers', 'coord', 'measure', 'rings', 'intercept', 'dr', 'fieldops',
  'nightops', 'radio', 'lookout', 'radar', 'microwave', 'offline', 'assistant', 'drone', 'irstation',
]

const all = GROUPS.flatMap((g) => g.items)

test('每個模式都有入口，而且只有一個', () => {
  for (const mode of ALL_MODES) {
    const hits = all.filter((i) => i.kind === 'mode' && i.id === mode)
    assert.equal(hits.length, 1, `模式 ${mode} 有 ${hits.length} 個入口`)
  }
})

test('每個工具都有入口（舊版 🧰 裡的 13 個一個都不能少）', () => {
  for (const tool of ALL_TOOLS) {
    assert.ok(all.some((i) => i.kind === 'tool' && i.id === tool), `工具 ${tool} 沒有入口`)
  }
})

test('id 不重複（模式 sar 與工具 radar 都叫「雷達」，但 id 不能撞）', () => {
  const ids = all.map((i) => i.id)
  assert.equal(new Set(ids).size, ids.length, `重複：${ids.filter((x, i) => ids.indexOf(x) !== i)}`)
})

test('不會把 basic 當成一個可以點的模式', () => {
  assert.ok(!all.some((i) => i.id === 'basic'))
})

/** 顯示寬度：中文字算 1，英數與空白算半個（「AIS 船位」＝4）。 */
const width = (s: string) => [...s].reduce((w, c) => w + (c.charCodeAt(0) < 0x2e80 ? 0.5 : 1), 0)

test('格子上的字夠短（一排四格，超過 5 個中文字寬就會換行或被截掉）', () => {
  for (const i of all) assert.ok(width(i.label) <= 5, `「${i.label}」太長（寬 ${width(i.label)}）`)
})

test('收起時那一排：都找得到、不超過五格', () => {
  assert.ok(PEEK_IDS.length <= 5)
  for (const id of PEEK_IDS) assert.ok(findItem(id), `${id} 不在功能清單裡`)
})

test('機敏鎖上鎖：雷達涵蓋整格不見，其他照常（紅外線站台不鎖：鎖了使用者會找不到）', () => {
  const locked = visibleGroups({ radarLocked: true }).flatMap((g) => g.items)
  assert.ok(!locked.some((i) => i.id === 'radar'))
  assert.ok(locked.some((i) => i.id === 'irstation'), '紅外線站台照常出現')
  assert.ok(locked.some((i) => i.id === 'lookout'), '瞭望哨不歸機敏鎖管')
  assert.ok(locked.some((i) => i.id === 'sar'), '雷達盲搜（模式）不歸機敏鎖管')
  const open = visibleGroups({ radarLocked: false }).flatMap((g) => g.items)
  assert.ok(open.some((i) => i.id === 'radar'))
  assert.ok(open.some((i) => i.id === 'irstation'))
})

test('模式標題列拿得到圖示與名稱；工具不算模式', () => {
  assert.equal(modeMeta('ais')?.label, 'AIS 船位')
  assert.equal(modeMeta('basic'), undefined)
})

test('桌機功能有標記（手機上格子會標「桌機」），說明要提到電腦', () => {
  const desk = all.filter((i) => i.desktop)
  assert.deepEqual(desk.map((i) => i.id), ['globe'])
  for (const i of desk) assert.match(i.hint, /電腦/)
})

test('找功能：打想做的事就找得到（格子名、同義詞、說明）', () => {
  const first = (q: string) => searchItems(q)[0]?.id
  assert.equal(first('熱像'), 'irstation')
  assert.equal(first('颱風'), 'typhoon')
  assert.equal(first('空拍機'), 'drone')
  assert.equal(first('落海'), 'rescue')
  assert.equal(first('GPS'), 'gnss', '大小寫不分')
  assert.equal(first('ＧＰＳ'), 'gnss', '全形也認得')
  assert.equal(first('量 距離'), 'measure', '空白不影響')
  assert.equal(first('AIS 船位'), 'ais', '格子名完全一樣排第一')
  assert.deepEqual(searchItems('   '), [])
  assert.deepEqual(searchItems('火星人'), [])
})

test('找功能：機敏鎖鎖著時，打「雷達」找不到雷達涵蓋；紅外線站台照樣找得到', () => {
  const locked = visibleGroups({ radarLocked: true })
  for (const q of ['雷達', '雷達涵蓋', '死角']) {
    const ids = searchItems(q, locked).map((i) => i.id)
    assert.ok(!ids.includes('radar'), `「${q}」找到了 ${ids}`)
  }
  assert.ok(searchItems('雷達', locked).some((i) => i.id === 'sar'), '雷達盲搜（衛星）照樣找得到')
  assert.equal(searchItems('紅外線站台', locked)[0]?.id, 'irstation')
  assert.equal(searchItems('熱像', locked)[0]?.id, 'irstation')
})

test('同義詞：每個 id 都還在清單裡（改名、刪功能後不留死碼）', () => {
  for (const id of Object.keys(SYNONYMS)) assert.ok(findItem(id), `同義詞的 ${id} 不在功能清單裡`)
  for (const list of Object.values(SYNONYMS)) for (const w of list) assert.equal(w, normQuery(w), `「${w}」要寫成正規化後的樣子`)
})

test('常用那一排：使用者挑的照挑的順序；沒挑、挑的都不見就用預設；最多 5 個', () => {
  const ids = (xs: { id: string }[]) => xs.map((x) => x.id)
  assert.deepEqual(ids(resolvePeek(null)), [...PEEK_IDS])
  assert.deepEqual(ids(resolvePeek([])), [...PEEK_IDS])
  assert.deepEqual(ids(resolvePeek(['irstation', 'ais'])), ['irstation', 'ais'])
  assert.deepEqual(ids(resolvePeek(['已刪除的功能', 'ais', 'ais'])), ['ais'], '不認得的丟掉、重複的只留一個')
  assert.deepEqual(ids(resolvePeek(['已刪除的功能'])), [...PEEK_IDS])
  assert.equal(resolvePeek(['ais', 'sar', 'orbit', 'drone', 'radio', 'radar', 'measure']).length, MAX_PEEK)
})

test('常用那一排：機敏鎖鎖著時挑過的雷達涵蓋直接跳過，不留空格', () => {
  const locked = visibleGroups({ radarLocked: true })
  assert.deepEqual(resolvePeek(['radar', 'irstation', 'ais'], locked).map((x) => x.id), ['irstation', 'ais'])
  assert.deepEqual(resolvePeek(['radar'], locked).map((x) => x.id), [...PEEK_IDS], '只挑了雷達 → 鎖著時用預設')
})

test('加入／移出常用：滿 5 個不加並回報', () => {
  assert.deepEqual(togglePeek(['ais'], 'sar'), { ids: ['ais', 'sar'], full: false })
  assert.deepEqual(togglePeek(['ais', 'sar'], 'ais'), { ids: ['sar'], full: false })
  const five = ['ais', 'sar', 'orbit', 'drone', 'radio']
  assert.deepEqual(togglePeek(five, 'measure'), { ids: five, full: true })
})
