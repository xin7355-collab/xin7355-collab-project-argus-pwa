import { useEffect, useMemo, useRef, useState } from 'react'
import { useTacticalStore } from '../store/tacticalStore'
import {
  GP_TARGETS,
  parseGalepost,
  parseGalepostObject,
  decryptGalepost,
  planGalepost,
  buildRecords,
  type GpData,
  type GpDest,
  type GpEncrypted,
  type GpPlace,
  type GpTarget,
} from '../lib/galepostImport'

const DESTS: GpDest[] = ['radar', 'ir', 'radio', 'lookout']
const DEST_NAME: Record<GpDest, string> = { radar: '雷達', ir: '紅外線', radio: '中繼台', lookout: '瞭望哨' }
const DEST_OPEN: Record<GpDest, { tool: string; label: string }> = {
  radar: { tool: 'radar', label: '📡 看雷達涵蓋' },
  ir: { tool: 'irstation', label: '🌡️ 看紅外線站台' },
  radio: { tool: 'radio', label: '📻 看中繼台' },
  lookout: { tool: 'lookout', label: '👁️ 看瞭望哨' },
}

const inputCls = 'min-h-[2.5rem] w-full rounded-lg border border-slate-600 bg-slate-800 px-2.5 text-sm text-slate-100'
const btnCls = 'min-h-[2.75rem] rounded-lg border px-3 text-sm font-semibold active:scale-95 disabled:opacity-50'

interface Done {
  counts: Record<GpDest, number>
  dup: string[]
  noCoord: string[]
  skipped: string[]
}

const places = (list: { name: string; lat: number; lng: number }[]): GpPlace[] => list.map((x) => ({ name: x.name, lat: x.lat, lng: x.lng }))
const sum = (c: Record<GpDest, number>) => DESTS.reduce((n, d) => n + c[d], 0)

/** 站名清單：太長就截掉，避免一份 200 站的備份把畫面塞滿。 */
function Names({ title, names, tone }: { title: string; names: string[]; tone: string }) {
  if (!names.length) return null
  return (
    <details className={`text-xs ${tone}`}>
      <summary className="cursor-pointer py-2">
        {title} {names.length} 站
      </summary>
      <p className="mt-1 leading-relaxed text-slate-300">
        {names.slice(0, 40).join('、')}
        {names.length > 40 ? `…等 ${names.length} 站` : ''}
      </p>
    </details>
  )
}

/**
 * 📥 匯入風哨的站台：選檔案或貼上內容，照類別分到雷達涵蓋、紅外線站台、中繼台、瞭望哨。
 * 面板沒開時不掛。
 */
export function GalepostImportPanel() {
  const open = useTacticalStore((s) => s.openTool === 'gpimport')
  if (!open) return null
  return <GalepostImportOpen />
}

function GalepostImportOpen() {
  const handoff = useTacticalStore((s) => s.gpImportText)
  const clearGpImportText = useTacticalStore((s) => s.clearGpImportText)
  const setOpenTool = useTacticalStore((s) => s.setOpenTool)
  const setStatus = useTacticalStore((s) => s.setStatus)
  const radarSites = useTacticalStore((s) => s.radarSites)
  const irStations = useTacticalStore((s) => s.irStations)
  const repeaters = useTacticalStore((s) => s.repeaters)
  const lookouts = useTacticalStore((s) => s.lookouts)
  const importRadarSites = useTacticalStore((s) => s.importRadarSites)
  const importIrStations = useTacticalStore((s) => s.importIrStations)
  const importRepeaters = useTacticalStore((s) => s.importRepeaters)
  const importLookouts = useTacticalStore((s) => s.importLookouts)
  const radarLocked = useTacticalStore((s) => s.secureHasLock && !s.secureUnlocked)

  const [paste, setPaste] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [enc, setEnc] = useState<GpEncrypted | null>(null)
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [data, setData] = useState<GpData | null>(null)
  const [mapping, setMapping] = useState<Record<string, GpTarget>>({})
  const [done, setDone] = useState<Done | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const accept = (d: GpData) => {
    setData(d)
    setMapping(Object.fromEntries(d.groups.map((g) => [g.label, g.guess])))
  }
  const load = (text: string) => {
    setDone(null)
    setErr(null)
    setEnc(null)
    setPw('')
    setData(null)
    const r = parseGalepost(text)
    if (r.status === 'error') setErr(r.message)
    else if (r.status === 'encrypted') setEnc(r.pack)
    else accept(r.data)
  }

  // 從別的「匯入備份」按鈕轉過來的檔案：讀進來就清掉，不讓整份備份（含憑證）留在 store
  useEffect(() => {
    if (!handoff) return
    load(handoff)
    clearGpImportText()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handoff])

  const readFile = (f: File) => {
    const reader = new FileReader()
    reader.onload = () => load(String(reader.result || ''))
    reader.onerror = () => setErr('讀不到這個檔案：請再選一次；還是不行就用風哨的「複製備份內容」貼到下面')
    reader.readAsText(f)
  }

  const unlock = async () => {
    if (!enc || !pw) return
    setBusy(true)
    setErr(null)
    try {
      const r = parseGalepostObject(await decryptGalepost(enc, pw))
      if (r.status === 'ok') {
        setEnc(null)
        setPw('')
        accept(r.data)
      } else {
        setErr(r.status === 'error' ? r.message : '解開後還是加密的檔案：請在風哨改用一般的「匯出備份」')
      }
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const existing = useMemo(
    () => ({ radar: places(radarSites), ir: places(irStations), radio: places(repeaters), lookout: places(lookouts) }),
    [radarSites, irStations, repeaters, lookouts],
  )
  const plan = useMemo(() => (data ? planGalepost(data, mapping, existing) : null), [data, mapping, existing])
  const addN = plan ? DESTS.reduce((n, d) => n + plan.add[d].length, 0) : 0

  const doImport = () => {
    if (!plan || !addN) return
    const rec = buildRecords(plan)
    if (rec.radar.length) importRadarSites(rec.radar)
    if (rec.ir.length) importIrStations(rec.ir)
    if (rec.radio.length) importRepeaters(rec.radio)
    if (rec.lookout.length) importLookouts(rec.lookout)
    const counts = { radar: rec.radar.length, ir: rec.ir.length, radio: rec.radio.length, lookout: rec.lookout.length }
    setDone({ counts, dup: plan.dup, noCoord: plan.noCoord, skipped: plan.skipped })
    setData(null)
    setStatus(`📥 已從風哨匯入 ${sum(counts)} 站`)
  }

  const reset = () => {
    setDone(null)
    setData(null)
    setEnc(null)
    setErr(null)
    setPw('')
  }

  const kindLabel = data ? { backup: '備份（全部）', typeBackup: '備份（單一類別）', sync: '團隊同步包', legacy: '舊版備份' }[data.kind] : ''

  return (
    <div className="pointer-events-auto fixed inset-0 z-[2000] flex items-end justify-center bg-black/60 p-3 pt-[calc(0.75rem+env(safe-area-inset-top))] md:items-center">
      <div className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-700 bg-tactical-bg">
        <div className="flex items-center justify-between px-4 pt-3">
          <h2 className="text-base font-bold text-sky-300">📥 匯入風哨站台</h2>
          <button onClick={() => setOpenTool(null)} aria-label="關閉" className="flex h-10 w-10 items-center justify-center text-lg text-slate-400 active:scale-95">
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3">
          <div className="flex flex-col gap-3 rounded-xl border border-slate-700 bg-slate-900/40 p-3">
            {/* ① 還沒選檔案 */}
            {!data && !enc && !done && (
              <>
                <p className="text-sm leading-relaxed text-slate-200">
                  在風哨的「設定」按<b>匯出備份</b>（或團隊的<b>匯出同步包</b>），存到「檔案」後在這裡選。雷達、紅外線、中繼站臺會各自放進對應的功能。
                </p>
                <button onClick={() => fileRef.current?.click()} className={`${btnCls} border-sky-400 bg-sky-400/15 text-sky-200`}>
                  📂 選風哨的檔案
                </button>
                {/* 不設 accept：有的瀏覽器把下載的備份記成 octet-stream 或純文字，設了 .json 反而變灰點不到 */}
                <input
                  ref={fileRef}
                  type="file"
                  className="sr-only"
                  aria-label="選風哨的檔案"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) readFile(f)
                    e.target.value = ''
                  }}
                />
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs text-slate-400">存檔不方便的話：在風哨按「複製備份內容」，貼在這裡</span>
                  <textarea
                    value={paste}
                    onChange={(e) => setPaste(e.target.value)}
                    rows={3}
                    placeholder="貼上風哨的備份內容（{ 開頭的整段）"
                    aria-label="貼上風哨的備份內容"
                    spellCheck={false}
                    autoCapitalize="none"
                    autoCorrect="off"
                    className="rounded-lg border border-slate-600 bg-slate-800 px-2.5 py-2 font-mono text-xs text-slate-100"
                  />
                  <button
                    onClick={() => {
                      load(paste)
                      setPaste('') // 備份裡有憑證，讀完就清掉，不留在畫面上
                    }}
                    disabled={!paste.trim()}
                    className={`${btnCls} border-slate-500 text-slate-200`}
                  >
                    讀取貼上的內容
                  </button>
                </div>
              </>
            )}

            {/* ② 加密備份：要密碼 */}
            {enc && (
              <>
                <p className="text-sm text-slate-200">🔒 這是加密的備份，請輸入在風哨匯出時設的密碼。</p>
                <input
                  type="password"
                  value={pw}
                  onChange={(e) => setPw(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && unlock()}
                  placeholder="備份檔密碼"
                  aria-label="備份檔密碼"
                  autoComplete="off"
                  className={inputCls}
                />
                <div className="flex gap-2">
                  <button onClick={unlock} disabled={!pw || busy} className={`${btnCls} flex-1 border-sky-400 bg-sky-400/15 text-sky-200`}>
                    {busy ? '解密中…' : '解開'}
                  </button>
                  <button onClick={reset} className={`${btnCls} border-slate-600 text-slate-300`}>
                    換一個檔案
                  </button>
                </div>
              </>
            )}

            {err && <div className="text-sm text-rose-300">⚠ {err}</div>}

            {/* ③ 讀到站台：每一類選要放哪 */}
            {data && plan && (
              <>
                <div className="text-sm text-slate-200">
                  {kindLabel}：{data.stations.length} 站、{data.groups.length} 類
                </div>
                {data.coordsStripped && (
                  <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-200">
                    ⚠ 這份備份沒有座標：風哨匯出時「備份含座標」是關的。請到風哨的設定打開「備份含座標」再匯出一次，或改用團隊的同步包（同步包會帶座標）。
                  </div>
                )}
                <div className="flex flex-col gap-2">
                  {data.groups.map((g) => (
                    <label key={g.label} className="grid grid-cols-[1fr_9.5rem] items-center gap-2">
                      <span className="min-w-0 text-sm text-slate-200">
                        <span className="block break-words">{g.label}</span>
                        <span className="text-xs text-slate-400">
                          {g.total} 站{g.withCoords < g.total ? `（有座標 ${g.withCoords}）` : ''}
                        </span>
                      </span>
                      <select
                        value={mapping[g.label] ?? g.guess}
                        onChange={(e) => setMapping((m) => ({ ...m, [g.label]: e.target.value as GpTarget }))}
                        aria-label={`「${g.label}」放到哪裡`}
                        className={inputCls}
                      >
                        {GP_TARGETS.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>

                <div className="rounded-lg bg-slate-800/70 px-3 py-2 text-sm text-slate-200">
                  {addN ? (
                    <>
                      會新增 <b>{addN}</b> 站：
                      {DESTS.filter((d) => plan.add[d].length)
                        .map((d) => `${DEST_NAME[d]} ${plan.add[d].length}`)
                        .join('、')}
                    </>
                  ) : (
                    '沒有新的站台可以匯入'
                  )}
                  <Names title="已經有了（同名、100 公尺內），略過" names={plan.dup} tone="text-slate-400" />
                  <Names title="沒有座標，略過" names={plan.noCoord} tone="text-amber-300" />
                  <Names title="選了不匯入" names={plan.skipped} tone="text-slate-400" />
                </div>
                {plan.add.radar.length > 0 && radarLocked && (
                  <div className="text-xs text-amber-300">雷達涵蓋目前被機敏鎖鎖著：匯入後要先解鎖才看得到。</div>
                )}
                <div className="flex gap-2">
                  <button onClick={doImport} disabled={!addN} className={`${btnCls} flex-1 border-sky-400 bg-sky-400/15 text-sky-200`}>
                    ✓ 匯入 {addN} 站
                  </button>
                  <button onClick={reset} className={`${btnCls} border-slate-600 text-slate-300`}>
                    換一個檔案
                  </button>
                </div>
              </>
            )}

            {/* ④ 匯入完成 */}
            {done && (
              <>
                <div className="text-sm text-emerald-300">
                  ✅ 已匯入 {sum(done.counts)} 站
                  {sum(done.counts)
                    ? `：${DESTS.filter((d) => done.counts[d])
                        .map((d) => `${DEST_NAME[d]} ${done.counts[d]}`)
                        .join('、')}`
                    : ''}
                </div>
                <p className="text-xs leading-relaxed text-slate-300">
                  天線高、鏡頭距離、頻率這些風哨沒有，先用預設值。請到各功能逐站檢查、改成實際的數字。
                </p>
                <Names title="已經有了，略過" names={done.dup} tone="text-slate-400" />
                <Names title="沒有座標，略過" names={done.noCoord} tone="text-amber-300" />
                <Names title="選了不匯入" names={done.skipped} tone="text-slate-400" />
                <div className="grid grid-cols-2 gap-2">
                  {DESTS.filter((d) => done.counts[d] && !(d === 'radar' && radarLocked)).map((d) => (
                    <button key={d} onClick={() => setOpenTool(DEST_OPEN[d].tool)} className={`${btnCls} border-slate-500 text-slate-200`}>
                      {DEST_OPEN[d].label}
                    </button>
                  ))}
                </div>
                <button onClick={reset} className={`${btnCls} border-slate-600 text-slate-300`}>
                  再匯入一份
                </button>
              </>
            )}
          </div>

          <details className="mt-3 rounded-lg border border-slate-700 bg-slate-900/40 px-3 py-2 text-xs leading-relaxed text-slate-300">
            <summary className="min-h-[2rem] cursor-pointer text-slate-200">會帶過來什麼？</summary>
            <p className="mt-1">只帶站台的名稱、類別、座標。風哨備份裡的授權碼、開啟密碼、團隊金鑰、狀態與紀錄都不會讀進來。</p>
            <p className="mt-1">認得：一般備份（全部或單一類別）、加密備份（要密碼）、團隊同步包。「僅設定」的備份和團隊邀請檔裡沒有站台。</p>
            <p className="mt-1">同名、而且 100 公尺內已經有的站會略過，同一份檔案匯兩次不會變兩份。類別猜錯的話用下拉選單改；選「不匯入」那一類就不會進來。</p>
            <p className="mt-1 text-slate-400">全部只在這支手機裡處理，不會上傳。</p>
          </details>
        </div>
      </div>
    </div>
  )
}
