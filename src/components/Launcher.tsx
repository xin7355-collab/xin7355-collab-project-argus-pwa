import { useMemo, useState } from 'react'
import { useTacticalStore } from '../store/tacticalStore'
import { classifyDevice, readDeviceFacts } from '../lib/device'
import { visibleGroups, resolvePeek, searchItems, togglePeek, MAX_PEEK, type LaunchItem } from '../lib/launcher'
import { launch } from './useLaunch'
import { VersionTag } from './VersionTag'

interface TileProps {
  item: LaunchItem
  badge?: number
  accent?: boolean
  on?: boolean
  desk?: boolean
  /** 挑常用模式：★＝已在常用、☆＝不在；點了是加入／移出，不是打開功能。 */
  pick?: 'in' | 'out'
  onPick?: () => void
}

function Tile({ item, badge, accent, on, desk, pick, onPick }: TileProps) {
  return (
    <button
      onClick={() => (pick && onPick ? onPick() : launch(item))}
      title={item.hint}
      aria-pressed={pick ? pick === 'in' : on === undefined ? undefined : on}
      aria-label={pick ? `${item.label}：${pick === 'in' ? '已在常用，點一下移出' : '點一下加入常用'}` : undefined}
      className={`relative flex min-h-[4.25rem] flex-col items-center justify-center gap-1 rounded-xl border px-1 py-2 text-center active:scale-95 ${
        pick === 'in'
          ? 'border-amber-400/80 bg-amber-400/10'
          : on
            ? 'border-tactical-green/70 bg-tactical-green/10'
            : accent
              ? 'border-tactical-cyan/60 bg-tactical-cyan/10'
              : 'border-slate-700/80 bg-slate-900/60'
      }`}
    >
      {pick ? (
        <span className={`absolute right-1 top-0.5 text-sm ${pick === 'in' ? 'text-amber-300' : 'text-slate-500'}`}>{pick === 'in' ? '★' : '☆'}</span>
      ) : null}
      {!pick && on ? <span className="absolute left-1.5 top-1 text-[0.5625rem] font-bold text-tactical-green">開</span> : null}
      {desk ? (
        <span className="absolute left-1 top-1 rounded bg-slate-700 px-1 text-[0.5rem] font-bold leading-[0.875rem] text-slate-200">桌機</span>
      ) : null}
      {!pick && badge ? (
        <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-tactical-cyan px-1 text-[0.5625rem] font-bold text-slate-900">
          {badge}
        </span>
      ) : null}
      <span className="text-[1.375rem] leading-none">{item.icon}</span>
      <span className={`text-[0.6875rem] font-semibold leading-tight ${accent ? 'text-tactical-cyan' : 'text-slate-100'}`}>
        {item.label}
      </span>
    </button>
  )
}

/**
 * 抽屜收起時那一排：最常用的五個，大大的、一按就到。
 * 預設是一鍵掃描、AIS、衛星影像、漂流推演、海況；展開後按「★ 常用」可以自己換。
 */
export function LauncherPeek() {
  const radarLocked = useTacticalStore((s) => s.secureHasLock && !s.secureUnlocked)
  const peekIds = useTacticalStore((s) => s.peekIds)
  const items = resolvePeek(peekIds, visibleGroups({ radarLocked }))
  return (
    <div className="grid grid-cols-5 gap-1.5 px-3 pb-2">
      {items.map((it) => (
        <Tile key={it.id} item={it} accent={it.id === 'quickscan'} />
      ))}
    </div>
  )
}

const EXAMPLES = ['熱像', '颱風', '落海', '量距離', '無人機']

/**
 * 全部功能：依「要做什麼事」分組，一屏看完不用橫滑；上面可以直接打字找。
 *
 * 不放「最近用過」那一排：收起時的五格已經是常用鍵，再放一排最近用過，同一個按鈕會出現三次。
 * 常用鍵不會自己換位置：海上搖晃時靠位置記憶按；要換由使用者自己挑（★ 常用）。
 */
export function Launcher() {
  const radarLocked = useTacticalStore((s) => s.secureHasLock && !s.secureUnlocked)
  const repeaters = useTacticalStore((s) => s.repeaters)
  const lookouts = useTacticalStore((s) => s.lookouts)
  const radarSites = useTacticalStore((s) => s.radarSites)
  const irStations = useTacticalStore((s) => s.irStations)
  const poiPoints = useTacticalStore((s) => s.poiPoints)
  const showAircraft = useTacticalStore((s) => s.showAircraft)
  const showGnss = useTacticalStore((s) => s.showGnss)
  const showDroneZones = useTacticalStore((s) => s.showDroneZones)
  const peekIds = useTacticalStore((s) => s.peekIds)
  const setPeekIds = useTacticalStore((s) => s.setPeekIds)
  const setSheetSnap = useTacticalStore((s) => s.setSheetSnap)
  const [q, setQ] = useState('')
  const [picking, setPicking] = useState(false)
  const [pickMsg, setPickMsg] = useState('')
  const groups = useMemo(() => visibleGroups({ radarLocked }), [radarLocked])
  const found = useMemo(() => searchItems(q, groups), [q, groups])
  // 開關型的格子：開著時亮綠框、角落標「開」，不然看不出按了有沒有效
  const toggles: Record<string, boolean> = { aircraft: showAircraft, gnss: showGnss, drone: showDroneZones }
  // 桌機功能在手機、平板上標「桌機」（電腦上不標，免得看起來像少了什麼）
  const onDesktop = useMemo(() => classifyDevice(readDeviceFacts()).kind === 'desktop', [])
  const current = resolvePeek(peekIds, groups).map((i) => i.id)

  // 各工具的資料筆數：一眼看出哪些已經在用
  const badge: Record<string, number> = {
    radio: repeaters.length,
    lookout: lookouts.length,
    radar: radarLocked ? 0 : radarSites.length,
    irstation: radarLocked ? 0 : irStations.length,
    fieldops: poiPoints.length,
  }

  const pickOne = (id: string) => {
    const r = togglePeek(current, id)
    if (r.full) {
      setPickMsg(`常用最多 ${MAX_PEEK} 個：先點一個 ★ 移出，再加這個`)
      return
    }
    setPickMsg('')
    setPeekIds(r.ids.length ? r.ids : null)
  }

  const tile = (it: LaunchItem) => (
    <Tile
      key={it.id}
      item={it}
      badge={badge[it.id]}
      accent={it.id === 'quickscan'}
      on={toggles[it.id]}
      desk={it.desktop && !onDesktop}
      pick={picking ? (current.includes(it.id) ? 'in' : 'out') : undefined}
      onPick={() => pickOne(it.id)}
    />
  )

  return (
    <div className="flex flex-col gap-3 pb-2 pt-1">
      <div className="flex gap-1.5">
        <div className="relative min-w-0 flex-1">
          <input
            type="search"
            enterKeyHint="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onFocus={() => setSheetSnap('full')}
            placeholder="🔎 找功能：熱像、颱風、落海…"
            aria-label="找功能"
            className="min-h-[2.75rem] w-full rounded-xl border border-slate-700 bg-slate-900/70 pl-3 pr-10 text-sm text-slate-100 placeholder:text-slate-500"
          />
          {q && (
            <button onClick={() => setQ('')} aria-label="清除" className="absolute right-0 top-0 flex h-[2.75rem] w-10 items-center justify-center text-slate-400 active:scale-95">
              ✕
            </button>
          )}
        </div>
        <button
          onClick={() => {
            setPicking(!picking)
            setPickMsg('')
            setQ('')
          }}
          aria-pressed={picking}
          className={`min-h-[2.75rem] shrink-0 rounded-xl border px-3 text-xs font-semibold active:scale-95 ${picking ? 'border-amber-400 bg-amber-400/15 text-amber-300' : 'border-slate-700 text-slate-300'}`}
        >
          {picking ? '完成' : '★ 常用'}
        </button>
      </div>

      {picking && (
        <div className="rounded-xl border border-amber-400/40 bg-amber-400/5 px-3 py-2 text-xs leading-relaxed text-amber-100">
          點格子加入或移出「常用」，也就是抽屜收起時那一排（最多 {MAX_PEEK} 個，照點的順序排）。
          {pickMsg && <div className="mt-1 text-rose-300">⚠ {pickMsg}</div>}
          <button onClick={() => setPeekIds(null)} className="mt-1 block min-h-[2rem] text-amber-300 underline active:scale-95">
            恢復預設
          </button>
        </div>
      )}

      {q.trim() ? (
        <section>
          <h3 className="mb-1.5 text-[0.6875rem] font-bold text-slate-400">找「{q.trim()}」</h3>
          {found.length ? (
            <div className="grid grid-cols-4 gap-1.5">{found.map(tile)}</div>
          ) : (
            <div className="rounded-xl border border-slate-700 bg-slate-900/50 px-3 py-3 text-xs leading-relaxed text-slate-300">
              找不到「{q.trim()}」。換個說法試試：
              <span className="mt-1.5 flex flex-wrap gap-1.5">
                {EXAMPLES.map((w) => (
                  <button key={w} onClick={() => setQ(w)} className="min-h-[2rem] rounded-full border border-slate-600 px-3 text-slate-200 active:scale-95">
                    {w}
                  </button>
                ))}
              </span>
            </div>
          )}
        </section>
      ) : (
        groups.map((g) => (
          <section key={g.title}>
            <h3 className="mb-1.5 text-[0.6875rem] font-bold text-slate-400">{g.title}</h3>
            <div className="grid grid-cols-4 gap-1.5">{g.items.map(tile)}</div>
          </section>
        ))
      )}
      <div className="flex justify-center pt-1">
        <VersionTag />
      </div>
    </div>
  )
}
