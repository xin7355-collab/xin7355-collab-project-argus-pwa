import type { TacticalMode } from '../types'

// ── 功能總覽：所有入口集中在一個地方、分組、一屏看完 ─────────────
//
// 舊版有兩套入口：底部「橫滑」的 8 個模式大按鈕（一次只看得到兩個半），
// 加上右上角 🧰 裡的 13 個工具格。使用者要先知道「有這個功能」才會去滑、去點。
// 改成依「要做什麼事」分組的一張清單：偵蒐、海象、搜救、定位量測、站台涵蓋。
//
// 純資料，方便測試「每個模式／工具都有入口、沒有重複、上鎖時看不到雷達」。

export type LaunchKind =
  /** 切換戰術模式（互斥，同時只開一個）。 */
  | 'mode'
  /** 開工具面板（openTool）。 */
  | 'tool'
  /** 一次性動作（一鍵掃描、設定…）。 */
  | 'action'

export interface LaunchItem {
  id: string
  kind: LaunchKind
  icon: string
  /** 格子上的字，越短越好（手機一排四格）。 */
  label: string
  /** 長按或模式標題列上的一句話說明。 */
  hint: string
  /** 桌機功能：手機上格子標「桌機」，按了先說明再讓使用者決定。 */
  desktop?: boolean
}

export interface LaunchGroup {
  title: string
  items: LaunchItem[]
}

const m = (id: TacticalMode, icon: string, label: string, hint: string): LaunchItem => ({
  id,
  kind: 'mode',
  icon,
  label,
  hint,
})
const t = (id: string, icon: string, label: string, hint: string): LaunchItem => ({
  id,
  kind: 'tool',
  icon,
  label,
  hint,
})
const a = (id: string, icon: string, label: string, hint: string): LaunchItem => ({
  id,
  kind: 'action',
  icon,
  label,
  hint,
})

export const GROUPS: LaunchGroup[] = [
  {
    title: '看船・偵蒐',
    items: [
      a('quickscan', '⚡', '一鍵掃描', '這片海現在有什麼：自動切影像、掃亮點、比對 AIS'),
      m('ais', '🚢', 'AIS 船位', '即時船位、異常警示、點船看資料'),
      m('optical', '🌤️', '衛星影像', '選日期看沿岸光學影像、前後對照、掃描目標'),
      m('sar', '📡', '雷達盲搜', 'Sentinel-1 雷達：穿雲、夜間看金屬船身'),
      m('orbit', '🛰️', '衛星過境', '哪顆衛星幾點會掃到這片海'),
      a('aircraft', '✈️', '飛機', '附近飛機（ADS-B）：緊急代碼、軍機、直升機；再按一次關掉'),
      t('drone', '🛸', '無人機', '禁限航區（民航局圖資）、這裡能不能飛、高空風、日落時間、附近低空有人機'),
    ],
  },
  {
    title: '海象・天氣',
    items: [
      m('seastate', '🌊', '海況', '海溫、浪高、風速熱圖'),
      m('envanim', '🎬', '風流動畫', '風場、洋流時序動畫'),
      m('typhoon', '🌀', '颱風', '颱風路徑、暴風圈、侵襲預判'),
      t('nightops', '🌙', '日月光照', '日出沒、月相、夜間照度'),
    ],
  },
  {
    title: '搜救・攔截',
    items: [
      m('rescue', '🆘', '漂流推演', '落海人／救生筏漂流預判、搜索圖樣'),
      t('intercept', '🎯', '攔截計算', '該操什麼航向、多久追上'),
      t('dr', '🧭', '推算船位', '依航向航速推算未來或回推過去位置'),
    ],
  },
  {
    title: '定位・量測',
    items: [
      t('coord', '📌', '座標', '輸入座標、最愛、釘選、歷史'),
      t('pickcoord', '👆', '點看座標', '手指點地圖任一點，就顯示那裡的座標（十進位、度分、度分秒）、離我多遠，可以複製'),
      t('measure', '📐', '量距離', '點地圖量距離與方位'),
      t('rings', '◎', '距離圈', '以我為中心的 1/3/5/12/24 浬同心圓'),
      t('fieldops', '🏷️', '現場點位', '地址、電線桿定位、自訂據點'),
      a('share', '🔗', '分享畫面', '把目前位置與模式變成連結，貼到 LINE 給同事'),
    ],
  },
  {
    title: '站台・涵蓋',
    items: [
      t('radio', '📻', '無線電', '中繼台涵蓋、死角、測距'),
      t('radar', '📡', '雷達涵蓋', '沿岸／風電雷達涵蓋與遮蔽'),
      t('microwave', '📶', '微波鏈路', '備用鏈路路徑遮蔽、雨衰'),
      t('lookout', '👁️', '瞭望哨', '目視範圍與死角'),
      t('irstation', '🌡️', '紅外線站台', '熱像＋可見光：看得到多遠、盲區畫成缺角（山、建物、防風林、堤防、曲率、浪），可自己填距離、畫盲區'),
      t('gpimport', '📥', '匯入風哨', '把風哨的站台座標一次帶進來：雷達、紅外線、中繼台各歸各位（備份、加密備份、同步包都可以）'),
      a('gnss', '📵', 'GPS 干擾', '用飛機回報的定位精度推估哪裡有 GPS 干擾；再按一次關掉'),
    ],
  },
  {
    title: '地圖與設定',
    items: [
      t('layers', '🗂️', '圖層', '界線、天氣、航道、自訂點位疊圖'),
      t('assistant', '🎙️', '語音助理', '用說的問：距離方位、攔截、天黑時間、附近飛機'),
      t('offline', '⬇️', '離線地圖', '下載目前畫面，沒訊號也能看'),
      { ...a('globe', '🌐', '3D 地球', '立體地球看船、飛機（真實高度）、衛星（軌道高度），含導演鏡頭；電腦上最順'), desktop: true },
      a('settings', '⚙️', '設定', '金鑰、字體大小、距離單位、備份'),
    ],
  },
]

/**
 * 抽屜收起時那一排（最常用的）的預設。一排最多五格，iPhone 寬度才放得下。
 * 「更多」不在這裡：收起時往上拉就是全部功能。使用者可以自己換（見 resolvePeek）。
 */
export const PEEK_IDS = ['quickscan', 'ais', 'optical', 'rescue', 'seastate'] as const
export const MAX_PEEK = 5

export interface LaunchContext {
  /** 機敏鎖上鎖中：雷達涵蓋整格不出現（外人看不到有這個功能）。 */
  radarLocked: boolean
}

/** 機敏鎖管的工具：站台位置是敏感資料，鎖著時連入口都不出現。 */
// 紅外線站台原本也鎖，但使用者設了 PIN 之後就「找不到紅外線站台」——鎖只留給雷達（使用者要求才加回來）
export const LOCKED_TOOLS = ['radar'] as const

/** 依目前狀態過濾後的分組（上鎖時拿掉機敏工具；空的組不顯示）。 */
export function visibleGroups(ctx: LaunchContext, groups: LaunchGroup[] = GROUPS): LaunchGroup[] {
  const hide = (i: LaunchItem) => ctx.radarLocked && i.kind === 'tool' && (LOCKED_TOOLS as readonly string[]).includes(i.id)
  return groups
    .map((g) => ({ ...g, items: g.items.filter((i) => !hide(i)) }))
    .filter((g) => g.items.length > 0)
}

/** 依 id 找項目（模式與工具的 id 不會撞，見測試）。 */
export function findItem(id: string, groups: LaunchGroup[] = GROUPS): LaunchItem | undefined {
  for (const g of groups) for (const i of g.items) if (i.id === id) return i
  return undefined
}

/** 模式的顯示資訊（標題列用）。 */
export function modeMeta(mode: TacticalMode): LaunchItem | undefined {
  const it = findItem(mode)
  return it && it.kind === 'mode' ? it : undefined
}

// ── 找功能：格子上的字跟使用者想到的字常常不一樣 ──────────────────
//
// 功能三十幾個，靠分組找要先猜它被分在哪；直接打想做的事比較快。
// 同義詞收台灣海上常講的說法（含英文縮寫）。只在「看得到的格子」裡找：
// 機敏鎖鎖著時雷達涵蓋那一格本來就不在清單裡，打什麼都找不到，不會露出有這個功能。
export const SYNONYMS: Record<string, string[]> = {
  quickscan: ['掃描', '一鍵', '亮點', '可疑', '這片海'],
  ais: ['船', '船位', '漁船', '貨輪', 'mmsi', '船名', '追蹤', '暗船'],
  optical: ['衛星照片', '衛星圖', '影像', '照片', 'sentinel-2', '光學'],
  sar: ['雷達衛星', '合成孔徑', '夜間', '穿雲', 'sentinel-1', '金屬'],
  orbit: ['衛星過境', '幾點', '拍到', '軌道', 'tle'],
  aircraft: ['飛機', '航班', 'ads-b', 'adsb', '直升機', '軍機'],
  drone: ['無人機', '空拍機', '禁航區', '禁限航區', '能不能飛', '空域', 'uav'],
  seastate: ['浪', '浪高', '海溫', '風速', '海象', '湧浪'],
  envanim: ['風場', '洋流', '動畫', '海流'],
  typhoon: ['颱風', '暴風圈', '路徑', '警報'],
  nightops: ['日出', '日落', '月亮', '月相', '天黑', '照度', '夜間'],
  rescue: ['落海', '漂流', '搜救', '救生筏', '搜索', '失蹤'],
  intercept: ['攔截', '追', '追上', '航向', '會合'],
  dr: ['推算', '航位推算', '回推', '航向航速'],
  coord: ['座標', '經緯度', '最愛', '釘選', '位置'],
  pickcoord: ['點地圖', '這裡是哪', '取座標', '點一下', '經緯度', '座標', '報位置'],
  measure: ['量', '距離', '方位', '尺', '幾浬'],
  rings: ['距離圈', '同心圓', '範圍圈', '圓圈'],
  fieldops: ['地址', '電線桿', '據點', '現場'],
  share: ['分享', 'line', '連結', '傳給'],
  radio: ['無線電', '中繼台', '通訊', '對講機', '收訊', '死角'],
  radar: ['雷達', '雷達站', '偵測', '死角'],
  microwave: ['微波', '鏈路', '雨衰', '備援'],
  lookout: ['瞭望', '目視', '望遠鏡', '視域', '死角', '哨'],
  irstation: ['紅外線', '熱像', '熱顯像', '夜視', '盲區', '防風林', '偵蒐', '監視器', '攝影機', 'cctv', 'flir', '死角'],
  gpimport: ['風哨', '匯入', '站臺', '座標', '備份', '同步包', 'galepost'],
  gnss: ['gps', '干擾', '定位', '欺騙'],
  layers: ['圖層', '界線', '航道', '疊圖', '海纜', '風電'],
  assistant: ['語音', '說話', '問', '助理'],
  offline: ['離線', '下載地圖', '沒訊號', '沒網路'],
  globe: ['3d', '地球', '立體', '導演'],
  settings: ['設定', '金鑰', '字體', '字太小', '單位', '備份', '浬', '公里', '機敏'],
}

/** 去空白、轉小寫、全形英數轉半形（手機打字常混到全形）。 */
export function normQuery(s: string): string {
  return s
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\s+/g, '')
    .toLowerCase()
}

/**
 * 找功能：格子名 ＞ 同義詞 ＞ 說明，同分照原本的排列。
 * 只在傳進來的分組（已經過機敏鎖過濾）裡找。
 */
export function searchItems(q: string, groups: LaunchGroup[] = GROUPS): LaunchItem[] {
  const n = normQuery(q)
  if (!n) return []
  const scored: { it: LaunchItem; score: number; order: number }[] = []
  let order = 0
  for (const g of groups)
    for (const it of g.items) {
      order++
      const label = normQuery(it.label)
      const syn = (SYNONYMS[it.id] ?? []).map(normQuery)
      let score = 0
      if (label === n) score = 100
      else if (label.includes(n)) score = 80
      else if (syn.some((x) => x === n)) score = 70
      else if (syn.some((x) => x.includes(n) || (n.length >= 2 && n.includes(x) && x.length >= 2))) score = 50
      else if (normQuery(it.hint).includes(n)) score = 30
      if (score) scored.push({ it, score, order })
    }
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).map((x) => x.it)
}

// ── 常用：收起時那一排，使用者自己挑；不會自己換位置（海上靠位置記憶按）────────

const LS_PEEK = 'argus.peek.v1'

export function loadPeekIds(): string[] | null {
  try {
    const v = JSON.parse(localStorage.getItem(LS_PEEK) || 'null')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : null
  } catch {
    return null
  }
}

export function persistPeekIds(ids: string[] | null): void {
  try {
    if (ids === null) localStorage.removeItem(LS_PEEK)
    else localStorage.setItem(LS_PEEK, JSON.stringify(ids))
  } catch {
    /* 空間滿：這一輪不存 */
  }
}

/**
 * 收起時那一排實際要顯示的格子：使用者挑的（照挑的順序）；沒挑過或挑的都不見了就用預設。
 * 看不到的格子（機敏鎖鎖著時的雷達涵蓋）直接跳過，不留空格、不露出有這個功能。
 */
export function resolvePeek(stored: string[] | null, groups: LaunchGroup[] = GROUPS): LaunchItem[] {
  const pick = (ids: readonly string[]) => {
    const out: LaunchItem[] = []
    for (const id of ids) {
      const it = findItem(id, groups)
      if (it && !out.includes(it)) out.push(it)
      if (out.length >= MAX_PEEK) break
    }
    return out
  }
  const mine = stored && stored.length ? pick(stored) : []
  return mine.length ? mine : pick(PEEK_IDS)
}

/** 加入／移出常用。滿 5 個時不加，回 full=true 讓畫面說「先移掉一個」。 */
export function togglePeek(current: string[], id: string): { ids: string[]; full: boolean } {
  if (current.includes(id)) return { ids: current.filter((x) => x !== id), full: false }
  if (current.length >= MAX_PEEK) return { ids: current, full: true }
  return { ids: [...current, id], full: false }
}
