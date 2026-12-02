import { useEffect, useRef, useState } from 'react'
import {
  getConfig,
  saveConfig,
  isAisConfigured,
  isCwaConfigured,
  isEdgeAiConfigured,
  isSentinelConfigured,
  newAiToken,
} from '../lib/config'
import { fetchCwaJson } from '../lib/cwa'
import { downloadBackup, restoreBackup } from '../lib/backup'
import { setSecurePin, clearSecurePin } from '../lib/secure'
import { UI_SCALES } from '../lib/uiScale'
import { SentinelLayerStatus } from './SentinelLayerStatus'
import { useTacticalStore } from '../store/tacticalStore'
import { looksLikeGalepost } from '../lib/galepostImport'

/**
 * 設定面板：在 App 裡直接貼金鑰（存 localStorage），免去改環境變數再重新部署的麻煩。
 *
 * 存檔後不再重載整頁——改成 bumpConfigRev()，訂閱它的圖層與面板會自己重建。
 * 以前的 location.reload() 雖然有效，但會把地圖位置、目前模式、掃描結果全部洗掉，
 * 等於填個金鑰就要重新找一次自己在哪。
 */
export function SettingsPanel() {
  // 開關放 store：搜尋列的 ⚙️ 與功能清單的「設定」都要能開它
  const open = useTacticalStore((s) => s.settingsOpen)
  const setOpen = useTacticalStore((s) => s.setSettingsOpen)
  const [cfg, setCfg] = useState(getConfig())
  // 每次打開都讀最新設定（其他地方可能改過）
  useEffect(() => {
    if (open) setCfg(getConfig())
  }, [open])
  const secureHasLock = useTacticalStore((s) => s.secureHasLock)
  const setSecureHasLock = useTacticalStore((s) => s.setSecureHasLock)
  const uiScale = useTacticalStore((s) => s.uiScale)
  const distUnit = useTacticalStore((s) => s.distUnit)
  const setDistUnit = useTacticalStore((s) => s.setDistUnit)
  const setUiScale = useTacticalStore((s) => s.setUiScale)
  const secureUnlocked = useTacticalStore((s) => s.secureUnlocked)
  const setSecureUnlocked = useTacticalStore((s) => s.setSecureUnlocked)
  const setSecurePromptOpen = useTacticalStore((s) => s.setSecurePromptOpen)
  const setStatus = useTacticalStore((s) => s.setStatus)
  const openGalepostImport = useTacticalStore((s) => s.openGalepostImport)
  const bumpConfigRev = useTacticalStore((s) => s.bumpConfigRev)
  const configRev = useTacticalStore((s) => s.configRev)
  const [pin1, setPin1] = useState('')
  const [pin2, setPin2] = useState('')

  const fileRef = useRef<HTMLInputElement>(null)

  const savePin = async () => {
    if (pin1.length < 4) {
      alert('PIN 至少 4 碼')
      return
    }
    if (pin1 !== pin2) {
      alert('兩次輸入不一致')
      return
    }
    const ok = await setSecurePin(pin1)
    if (!ok) {
      alert('⚠ PIN 設定失敗（瀏覽器儲存空間不足或非安全連線）。機敏鎖未啟用，請稍後再試。')
      return
    }
    setSecureHasLock(true)
    setSecureUnlocked(true) // 設好先解鎖，方便你當下使用
    setPin1('')
    setPin2('')
    alert('機敏 PIN 已設定。雷達等機敏功能現在起需 PIN 才叫得出來；重開 App 會自動鎖回。\n解鎖手勢：功能清單最下面的「版本號」連點 5 下。')
  }
  const removePin = () => {
    if (!confirm('確定移除機敏鎖？移除後雷達功能會恢復成一般顯示。')) return
    clearSecurePin()
    setSecureHasLock(false)
    setSecureUnlocked(false)
  }

  const save = () => {
    saveConfig(cfg)
    // 不重載整頁：訂閱 configRev 的圖層與面板會自己重建，地圖位置與模式都保留。
    bumpConfigRev()
    setStatus('設定已套用（不用重開 App）')
  }

  /** 目前每把金鑰各自解鎖了什麼。填完就看得到，不必自己猜有沒有生效。 */
  const unlocks = [
    {
      on: isSentinelConfigured(),
      name: 'Sentinel 金鑰',
      gives: 'Sentinel-2 真彩 10m、Sentinel-1 穿雲雷達、雷達船點',
    },
    { on: isAisConfigured(), name: 'AIS 金鑰', gives: '即時船位、亮點掃描的「無 AIS = 可疑」比對' },
    { on: isCwaConfigured(), name: '氣象署金鑰', gives: '潮汐、海象預報、天氣特報' },
    { on: isEdgeAiConfigured(), name: '邊緣 AI 網址', gives: 'AI 船隻辨識、CWA 代理' },
  ]
  const doImport = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => {
      const text = String(reader.result || '')
      // 風哨的檔案不是 Argus 的備份：轉給「匯入風哨」，不要回「格式不符」也不要重新載入
      if (looksLikeGalepost(text)) return openGalepostImport(text)
      try {
        const n = restoreBackup(text)
        alert(`已還原 ${n} 項設定/座標，將重新載入。`)
        location.reload()
      } catch (e) {
        alert(`匯入失敗：${(e as Error).message}`)
      }
    }
    reader.readAsText(file)
  }

  return (
    <>
      {!open ? null : (
        <div className="pointer-events-auto fixed inset-0 z-[2000] flex items-end justify-center bg-black/60 p-3 pt-[calc(0.75rem+env(safe-area-inset-top))] md:items-center">
          <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-xl border border-slate-700 bg-tactical-bg p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-bold text-tactical-cyan">⚙️ 資料源金鑰設定</h2>
              <button onClick={() => setOpen(false)} className="text-slate-400 active:scale-95">
                ✕
              </button>
            </div>

            <p className="mb-3 text-[0.6875rem] leading-relaxed text-slate-400">
              金鑰只存在你這支手機的瀏覽器裡，不會上傳。填了才啟用對應的真實資料；
              留空則用內建模擬／示範。風、洋流、漂流預判、亮點掃描本來就免金鑰。
            </p>

            {/* 字體大小（全站等比縮放，即時生效） */}
            <div className="mb-3 rounded-lg border border-slate-700 bg-slate-900/40 p-2">
              <div className="mb-1.5 text-xs font-semibold text-tactical-green">🔠 字體大小</div>
              <div className="grid grid-cols-4 gap-1.5">
                {UI_SCALES.map((o) => (
                  <button
                    key={o.id}
                    onClick={() => setUiScale(o.scale)}
                    style={{ fontSize: `${o.scale * 0.9}rem` }}
                    className={`rounded border py-2 font-semibold active:scale-95 ${
                      Math.abs(uiScale - o.scale) < 0.01
                        ? 'border-tactical-cyan bg-tactical-cyan/15 text-tactical-cyan'
                        : 'border-slate-600 text-slate-300'
                    }`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
              <p className="mt-1 text-[0.625rem] text-slate-500">整個介面文字與按鈕會一起等比放大，即時生效、記住設定。</p>
            </div>

            {/* 距離單位（全站共用；海上作業預設浬） */}
            <div className="mb-3 rounded-lg border border-slate-700 bg-slate-900/40 p-2">
              <div className="mb-1.5 text-xs font-semibold text-tactical-green">📏 距離單位</div>
              <div className="grid grid-cols-2 gap-1.5">
                {([
                  { id: 'nm', label: '浬（預設）', hint: '海上通用' },
                  { id: 'km', label: '公里 km', hint: '陸上習慣' },
                ] as const).map((o) => (
                  <button
                    key={o.id}
                    onClick={() => setDistUnit(o.id)}
                    className={`flex flex-col rounded border py-2 font-semibold active:scale-95 ${
                      distUnit === o.id
                        ? 'border-tactical-cyan bg-tactical-cyan/15 text-tactical-cyan'
                        : 'border-slate-600 text-slate-300'
                    }`}
                  >
                    <span className="text-xs">{o.label}</span>
                    <span className="text-[0.5625rem] font-normal text-slate-400">{o.hint}</span>
                  </button>
                ))}
              </div>
              <p className="mt-1 text-[0.625rem] text-slate-500">
                雷達涵蓋、通訊覆蓋等距離顯示會跟著切換（1 浬 = 1.852 km）。
              </p>
            </div>

            {/* #6 這些欄位到底是什麼 */}
            <details className="mb-3 rounded-lg border border-slate-700 bg-slate-900/40 p-2">
              <summary className="cursor-pointer text-[0.6875rem] font-semibold text-tactical-cyan">
                ❓ 這些欄位是什麼？要不要填？（點開說明）
              </summary>
              <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-4 text-[0.625rem] leading-relaxed text-slate-400">
                <li>
                  <b className="text-slate-300">Sentinel Instance ID / WMS 位址</b>：歐洲太空總署
                  Copernicus 免費帳號建立的「影像設定檔」。填了 → 沿岸光學/雷達盲搜可用 10m
                  Sentinel 影像。<b>不填也能用</b>免金鑰的 Esri/MODIS 影像。
                </li>
                <li>
                  <b className="text-slate-300">AISStream 金鑰</b>：aisstream.io 免費申請。填了 →
                  AIS 模式顯示<b>真實船位</b>、且亮點掃描能自動比對「無AIS＝可疑」。不填 → 用模擬船隊。
                </li>
                <li>
                  <b className="text-slate-300">邊緣 AI Worker 網址</b>：你用電腦部署的
                  Cloudflare Worker 網址（一段 https://…workers.dev）。它是<b>中繼站</b>，
                  幫忙做雷達 AI 辨識、以及代理中央氣象署資料（因為氣象署擋瀏覽器直連）。
                </li>
                <li>
                  <b className="text-slate-300">中央氣象署 CWA 授權碼</b>：opendata.cwa.gov.tw 免費會員的授權碼。
                  搭配上面 Worker → <b>颱風即時路徑、潮汐、海面預報</b>用官方資料。
                </li>
                <li>全部留空，App 一樣能操作，只是用免金鑰/示範資料。詳細申請步驟見 SETUP_KEYS.md。</li>
              </ul>
            </details>

            <Field
              label="🛰️ Sentinel Hub Instance ID"
              hint="Copernicus 免費帳號建立 configuration 後取得"
              value={cfg.sentinelInstanceId}
              onChange={(v) => setCfg({ ...cfg, sentinelInstanceId: v })}
              placeholder="例如 12345678-abcd-..."
            />
            <div className="mb-2 flex flex-col gap-1">
              <SentinelLayerStatus need="optical" />
              <SentinelLayerStatus need="sar" />
            </div>
            <details className="mb-3 rounded-lg border border-tactical-cyan/40 bg-tactical-cyan/5 p-2">
              <summary className="cursor-pointer text-[0.6875rem] font-semibold text-tactical-cyan">
                🛰️ 想在 App 內看到 Copernicus 那種海上衛星照？照這 5 步（免費、免再開帳號）
              </summary>
              <div className="mt-2 flex flex-col gap-1.5 text-[0.625rem] leading-relaxed text-slate-300">
                <div className="rounded border border-amber-500/50 bg-amber-500/10 p-1.5 text-amber-200">
                  ⚠️ <b>別跑錯平台：</b>Google「Sentinel Hub」常被導到 <span className="font-mono">insights.planet.com</span>——
                  那是 <b>Planet 公司的商業試用平台（會到期）</b>，跟本 App 免費來源<b>不同套</b>，Instance ID 不能混用。
                  免費、不到期的是 <b>Copernicus Data Space (CDSE)</b>，網址 <span className="font-mono">dataspace.copernicus.eu</span>。
                </div>
                <p className="text-tactical-green">
                  你在 Copernicus Browser 看到的海上影像，跟本 App 預設是<b>同一個免費來源</b>
                  （sh.dataspace.copernicus.eu）。<b>不用再申請新帳號</b>，只差一組「Instance ID」。
                </p>
                <ol className="flex list-decimal flex-col gap-1 pl-4 text-slate-400">
                  <li>用你的 <b className="text-slate-200">Copernicus 帳號</b>登入免費儀錶板：
                    <br/><span className="font-mono text-tactical-cyan">shapps.dataspace.copernicus.eu/dashboard</span></li>
                  <li>左側 <b className="text-slate-200">Configuration Utility</b>：帳號本來就有一個
                    <i> Simple WMS Instance</i> 可以直接用；或按 <b>New Configuration</b> 自己建一個。</li>
                  <li>組態裡要有<b className="text-slate-200">真彩光學</b>和 <b className="text-slate-200">Sentinel-1 雷達</b>圖層。
                    名字不用一字不差——App 會讀你的組態自己找，找不到會在下面告訴你缺哪個、怎麼加。</li>
                  <li>複製該組態的 <b className="text-slate-200">Instance ID</b>（一串 UUID）。</li>
                  <li>貼到上面欄位 → 儲存並套用。下面會出現檢查結果。</li>
                </ol>
                <p className="text-slate-500">
                  下方「WMS 位址」用「免費 CDSE」預設即可（見下方一鍵切換）。
                  影像每次過境才更新（Sentinel-2 約 2–5 天一次），拉到有影像那天最清楚。
                </p>
              </div>
            </details>
            <Field
              label="🛰️ Sentinel WMS 位址"
              hint="預設 CDSE 免費版，一般不用改"
              value={cfg.sentinelWmsUrl}
              onChange={(v) => setCfg({ ...cfg, sentinelWmsUrl: v })}
              placeholder="https://sh.dataspace.copernicus.eu/ogc/wms"
            />
            <div className="mb-3 -mt-1.5 flex gap-1.5">
              <button
                onClick={() => setCfg({ ...cfg, sentinelWmsUrl: 'https://sh.dataspace.copernicus.eu/ogc/wms' })}
                className={`flex-1 rounded border px-2 py-1.5 text-[0.625rem] font-semibold active:scale-95 ${
                  cfg.sentinelWmsUrl.includes('dataspace.copernicus')
                    ? 'border-tactical-green bg-tactical-green/15 text-tactical-green'
                    : 'border-slate-700 bg-slate-900/50 text-slate-300'
                }`}
              >
                ✅ 免費 CDSE（Copernicus）
              </button>
              <button
                onClick={() => setCfg({ ...cfg, sentinelWmsUrl: 'https://services.sentinel-hub.com/ogc/wms' })}
                className={`flex-1 rounded border px-2 py-1.5 text-[0.625rem] font-semibold active:scale-95 ${
                  cfg.sentinelWmsUrl.includes('services.sentinel-hub')
                    ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                    : 'border-slate-700 bg-slate-900/50 text-slate-300'
                }`}
              >
                💳 Planet/商業（試用）
              </button>
            </div>
            <Field
              label="📡 AISStream 金鑰"
              hint="aisstream.io 免費申請，接真實船舶"
              value={cfg.aisKey}
              onChange={(v) => setCfg({ ...cfg, aisKey: v })}
              placeholder="貼上 API key"
            />
            <Field
              label="🤖 邊緣 AI Worker 網址"
              hint="部署 cloudflare/worker.js 後取得（雷達盲搜 + CWA 代理共用）"
              value={cfg.edgeAiUrl}
              onChange={(v) => setCfg({ ...cfg, edgeAiUrl: v })}
              placeholder="https://argus-edge-ai.xxx.workers.dev"
            />
            <Field
              label="🌀 中央氣象署 CWA 授權碼"
              hint="opendata.cwa.gov.tw 免費會員取得。填了就能抓 CWA 官方颱風路徑（中文名＋預報＋侵襲機率）/潮汐/海面預報"
              value={cfg.cwaKey}
              onChange={(v) => setCfg({ ...cfg, cwaKey: v })}
              placeholder="CWA-XXXXXXXX-... 或 rdec-key-..."
            />

            {/* 2.45 起授權碼經本站 Worker（/api/cwa）轉給氣象署，不用再自己架 Worker */}
            {isCwaConfigured() && (
              <p className="-mt-1.5 mb-2 text-[0.625rem] leading-relaxed text-slate-400">
                授權碼會經本站的伺服器轉給氣象署（放在標頭，不放網址），不用自己另外架 Worker。
                填好按下方「🔌 測試 CWA 連線」確認。
              </p>
            )}

            {isCwaConfigured() && <CwaProbe />}

            {/* 機敏功能鎖 */}
            <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/5 p-2">
              <div className="mb-1 text-[0.6875rem] font-semibold text-rose-300">🔒 機敏功能鎖（雷達等）</div>
              <p className="mb-2 text-[0.625rem] leading-relaxed text-slate-400">
                設一組只有你知道的 PIN，<b>雷達功能就會預設完全隱藏</b>（別人進 App 也看不到、沒有按鈕）。
                解鎖手勢：把下方功能清單拉到最底，<b>「版本號」連點 5 下</b>→ 輸入 PIN。<b>重開 App 自動鎖回。</b>
                <br />資料仍只存本機；此為前端遮蔽（擋肩窺/借手機/同仁誤觸），非軍規加密。
              </p>
              {!secureHasLock ? (
                <div className="flex flex-col gap-1.5">
                  <input
                    type="password"
                    inputMode="numeric"
                    value={pin1}
                    onChange={(e) => setPin1(e.target.value)}
                    placeholder="設定 PIN（至少 4 碼）"
                    className="rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-sm text-slate-100"
                  />
                  <input
                    type="password"
                    inputMode="numeric"
                    value={pin2}
                    onChange={(e) => setPin2(e.target.value)}
                    placeholder="再輸入一次"
                    className="rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-sm text-slate-100"
                  />
                  <button
                    onClick={savePin}
                    className="rounded-lg border border-rose-500/60 bg-rose-500/15 py-2 text-xs font-bold text-rose-300 active:scale-95"
                  >
                    🔒 設定機敏 PIN 並隱藏雷達
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[0.6875rem] text-tactical-green">
                      ✅ 機敏鎖已啟用 {secureUnlocked ? '· 🔓 本階段已解鎖' : '· 🔒 目前鎖定中'}
                    </span>
                    <button
                      onClick={removePin}
                      className="rounded border border-slate-600 px-2 py-1 text-[0.6875rem] text-slate-300 active:scale-95"
                    >
                      移除鎖
                    </button>
                  </div>
                  {/* 解鎖/鎖回：解鎖需輸入 PIN（不減損安全），比版本號連點更好找 */}
                  {!secureUnlocked ? (
                    <button
                      onClick={() => {
                        setOpen(false) // 關設定，露出 PIN 視窗
                        setSecurePromptOpen(true)
                      }}
                      className="rounded-lg border border-tactical-cyan bg-tactical-cyan/15 py-2 text-xs font-bold text-tactical-cyan active:scale-95"
                    >
                      🔓 解鎖機敏功能（輸入 PIN）→ 叫出雷達
                    </button>
                  ) : (
                    <button
                      onClick={() => setSecureUnlocked(false)}
                      className="rounded-lg border border-slate-600 py-2 text-xs font-bold text-slate-300 active:scale-95"
                    >
                      🔒 立即鎖回（隱藏雷達）
                    </button>
                  )}
                  <p className="text-[0.5625rem] leading-relaxed text-slate-500">
                    也可用隱藏手勢：功能清單最下面的「版本號 v{'…'}」連點 5 下。解鎖只在本次使用，重開 App 自動鎖回。
                  </p>
                </div>
              )}
            </div>

            {/* 語音助理：通行碼要跟 GitHub Secrets 的 AI_ACCESS_TOKEN 一樣；設定步驟寫在這裡，手機上照著點 */}
            <div className="mt-3 rounded-lg border border-slate-700 bg-slate-900/40 p-2">
              <div className="mb-1 text-[0.6875rem] font-semibold text-tactical-green">🎙️ 語音助理</div>
              <div className="flex items-end gap-1.5">
                <div className="min-w-0 flex-1">
                  <Field
                    label="通行碼"
                    hint="跟 GitHub Secrets 的 AI_ACCESS_TOKEN 填同一組；擋別人用掉你的 AI 額度"
                    value={cfg.aiToken}
                    onChange={(v) => setCfg({ ...cfg, aiToken: v })}
                    placeholder="按右邊「產生」"
                  />
                </div>
                <button
                  onClick={() => {
                    const t = newAiToken()
                    setCfg({ ...cfg, aiToken: t })
                    navigator.clipboard
                      ?.writeText(t)
                      .then(() => setStatus('通行碼已產生並複製：貼到 GitHub Secrets 的 AI_ACCESS_TOKEN，再按下面「儲存並套用」'))
                      .catch(() => setStatus('通行碼已產生：請手動複製欄位裡那串，貼到 GitHub Secrets 的 AI_ACCESS_TOKEN'))
                  }}
                  className="mb-3 shrink-0 rounded border border-tactical-cyan/60 px-2 py-1.5 text-[0.625rem] font-semibold text-tactical-cyan active:scale-95"
                >
                  產生
                </button>
              </div>
              <details className="text-[0.625rem] leading-relaxed text-slate-300">
                <summary className="cursor-pointer font-semibold text-tactical-cyan">怎麼開？（約 10 分鐘，用免費的 Groq）</summary>
                <ol className="mt-1.5 flex list-decimal flex-col gap-1 pl-4 text-slate-400">
                  <li>
                    到 <span className="font-mono text-tactical-cyan">console.groq.com/keys</span> 登入（可用 Google 帳號）→ Create API Key → 複製（只顯示一次）
                  </li>
                  <li>
                    開 <span className="break-all font-mono text-tactical-cyan">github.com/xin7355-collab/xin7355-collab-project-argus-pwa/settings/secrets/actions</span> →
                    New repository secret：名稱 <b className="text-slate-200">GROQ_API_KEY</b>，內容貼剛剛那串
                  </li>
                  <li>
                    按上面「產生」→ 再新增一個 secret：名稱 <b className="text-slate-200">AI_ACCESS_TOKEN</b>，內容貼通行碼 → 回來按「儲存並套用」
                  </li>
                  <li>
                    開 <span className="break-all font-mono text-tactical-cyan">github.com/xin7355-collab/xin7355-collab-project-argus-pwa/actions/workflows/deploy.yml</span> →
                    Run workflow（把金鑰送到伺服器；之後改了 secret 也要再跑一次）
                  </li>
                  <li>功能清單 →「🎙️ 語音助理」</li>
                </ol>
                <p className="mt-1 text-slate-500">
                  選用：再加 <b>GEMINI_API_KEY</b>（<span className="font-mono">aistudio.google.com/apikey</span>，免費）當備援；
                  <b>ANTHROPIC_API_KEY</b>（Claude）是<b className="text-amber-300">付費</b>的，加之前先到 <span className="font-mono">platform.claude.com</span> 的帳單設定設每月預算上限。
                  順序是免費的先用，都不行才用付費的。
                </p>
              </details>
            </div>

            {/* 給 Claude 用的 MCP 連接器：網址要能一鍵複製，iPhone 上手打很容易打錯 */}
            <details className="mt-3 rounded-lg border border-slate-700 bg-slate-900/40 p-2">
              <summary className="cursor-pointer text-[0.6875rem] font-semibold text-tactical-green">
                🤖 在 Claude 裡用這個 App 的計算（MCP 連接器）
              </summary>
              <div className="mt-2 flex flex-col gap-1.5 text-[0.625rem] leading-relaxed text-slate-300">
                <p>
                  加了以後，在 Claude（網頁或 iPhone App）可以直接問「基隆港到彭佳嶼多遠、方位多少」、「目標 12 節往 045°，我 20 節怎麼攔」、
                  「今晚幾點完全天黑」、「這附近有沒有發緊急的飛機」，由這個 App 的同一套公式算。
                </p>
                <div className="flex items-center gap-1.5">
                  <span className="min-w-0 flex-1 truncate rounded bg-slate-800 px-1.5 py-1 font-mono text-tactical-cyan">{`${window.location.origin}/mcp`}</span>
                  <button
                    onClick={() =>
                      navigator.clipboard
                        ?.writeText(`${window.location.origin}/mcp`)
                        .then(() => setStatus('連接器網址已複製'))
                        .catch(() => setStatus(`複製不了，請手動複製：${window.location.origin}/mcp`))
                    }
                    className="shrink-0 rounded border border-tactical-cyan/60 px-2 py-1 font-semibold text-tactical-cyan active:scale-95"
                  >
                    複製
                  </button>
                </div>
                <ol className="flex list-decimal flex-col gap-1 pl-4 text-slate-400">
                  <li>
                    用 Safari 開 <span className="font-mono text-tactical-cyan">claude.ai</span> 並登入（Claude App 裡不能新增，只能用已經加好的）
                  </li>
                  <li>設定 → 連接器（Connectors）→ 新增自訂連接器（Add custom connector）</li>
                  <li>名稱填「阿爾戈斯」，網址貼上面那串，不用填登入資料 → 新增</li>
                  <li>之後在 Claude App 的對話裡打開這個連接器就能用</li>
                </ol>
                <p className="text-slate-500">
                  只做計算，加上查 adsb.lol 的公開飛機資料；不會讀你存在這支手機的點位或金鑰。詳細見 docs/MCP連接器.md。
                </p>
              </div>
            </details>

            {/* #5 匯出 / 匯入 備份 */}
            <div className="mt-3 rounded-lg border border-slate-700 bg-slate-900/40 p-2">
              <div className="mb-1 text-[0.6875rem] font-semibold text-tactical-green">💾 備份 / 還原</div>
              <p className="mb-2 text-[0.625rem] leading-relaxed text-slate-500">
                把設定＋最愛/釘選座標＋歷史打包成一個 JSON 檔（iOS/Android 都能開）。
                換手機或重灌時，用「匯入」讀回這個檔就全部還原。
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => downloadBackup(new Date().toISOString())}
                  className="flex-1 rounded border border-tactical-green/50 bg-tactical-green/10 py-2 text-xs font-bold text-tactical-green active:scale-95"
                >
                  📤 匯出備份檔
                </button>
                <button
                  onClick={() => fileRef.current?.click()}
                  className="flex-1 rounded border border-tactical-cyan/50 bg-tactical-cyan/10 py-2 text-xs font-bold text-tactical-cyan active:scale-95"
                >
                  📥 匯入還原（選檔）
                </button>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) doImport(f)
                  e.target.value = ''
                }}
              />
            </div>

            <div className="mt-4 flex gap-2">
              <button
                onClick={save}
                className="flex-1 rounded-lg border border-tactical-cyan bg-tactical-cyan/15 py-2.5 text-sm font-bold text-tactical-cyan active:scale-95"
              >
                儲存並套用
              </button>
            </div>
            {/* 解鎖狀態：哪把金鑰開了什麼。configRev 在 deps 裡，存檔後會立刻重算。 */}
            <div key={configRev} className="mt-3 rounded-lg border border-slate-700 p-2">
              <div className="mb-1.5 text-[0.6875rem] font-bold text-slate-300">🔑 金鑰解鎖狀態</div>
              <div className="flex flex-col gap-1">
                {unlocks.map((u) => (
                  <div key={u.name} className="flex items-start gap-1.5 text-[0.625rem]">
                    <span className="shrink-0">{u.on ? '🔓' : '🔒'}</span>
                    <span className={`shrink-0 font-semibold ${u.on ? 'text-tactical-green' : 'text-slate-500'}`}>
                      {u.name}
                    </span>
                    <span className="min-w-0 text-slate-500">{u.gives}</span>
                  </div>
                ))}
              </div>
            </div>
            <p className="mt-3 text-[0.625rem] text-slate-500">
              申請步驟見專案 SETUP_KEYS.md。儲存後立刻生效，不用重開 App，
              地圖位置與目前模式都會保留。
            </p>
          </div>
        </div>
      )}
    </>
  )
}

/**
 * CWA 資料檢視：直接打一個 dataset 看原始 JSON。用來(1)驗證授權碼+Worker 通了、
 * (2)萬一某資料集欄位與解析器不符時，可看真實結構回報修正。
 */
function CwaProbe() {
  const [ds, setDs] = useState('F-A0021-001')
  const [out, setOut] = useState('')
  const [busy, setBusy] = useState(false)
  const [verdict, setVerdict] = useState<{ ok: boolean; msg: string } | null>(null)

  const run = async () => {
    setBusy(true)
    setOut('查詢中…')
    try {
      const data = await fetchCwaJson(ds.trim())
      const s = JSON.stringify(data, null, 1)
      setOut(s.length > 4000 ? s.slice(0, 4000) + '\n…（已截斷）' : s)
    } catch (e) {
      setOut('✗ ' + String((e as Error)?.message ?? e))
    } finally {
      setBusy(false)
    }
  }

  // 一鍵測連線：打「潮汐」資料集（平時就有資料），確認授權碼＋連線是否通。
  const testConn = async () => {
    setBusy(true)
    setVerdict(null)
    setOut('')
    try {
      const data = await fetchCwaJson('F-A0021-001')
      const ok = data?.success === 'true' || data?.success === true || !!data?.records
      setVerdict(
        ok
          ? { ok: true, msg: '✅ CWA 連線正常、授權碼有效。颱風警報一發布就會自動用官方路徑。' }
          : { ok: false, msg: '⚠ 有回應但格式異常——授權碼可能無效或過期，請到 opendata.cwa.gov.tw 重新複製。' },
      )
    } catch (e) {
      const m = String((e as Error)?.message ?? e)
      setVerdict({
        ok: false,
        msg: `✗ 連線失敗（${m}）。多為瀏覽器 CORS 擋住：請到上方填「邊緣 Worker 網址」代理；或確認授權碼正確。`,
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-2 rounded-lg border border-slate-700 bg-slate-900/40 p-2">
      <div className="mb-1 text-[0.6875rem] font-semibold text-tactical-green">🔬 CWA 連線測試 / 資料檢視</div>
      <button
        onClick={testConn}
        disabled={busy}
        className="mb-1.5 w-full rounded-lg border border-tactical-cyan/60 bg-tactical-cyan/10 py-2 text-xs font-bold text-tactical-cyan active:scale-95 disabled:opacity-40"
      >
        🔌 一鍵測試 CWA 連線（確認授權碼有效）
      </button>
      {verdict && (
        <p
          className={`mb-1.5 rounded border px-2 py-1.5 text-[0.6875rem] leading-relaxed ${
            verdict.ok
              ? 'border-tactical-green/50 bg-tactical-green/10 text-tactical-green'
              : 'border-rose-500/50 bg-rose-500/10 text-rose-200'
          }`}
        >
          {verdict.msg}
        </p>
      )}
      <div className="flex gap-1">
        <input
          value={ds}
          onChange={(e) => setDs(e.target.value)}
          spellCheck={false}
          autoCapitalize="characters"
          className="w-0 flex-1 rounded border border-slate-600 bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-200"
          placeholder="F-A0021-001"
        />
        <button
          onClick={run}
          disabled={busy}
          className="shrink-0 rounded border border-tactical-green/50 bg-tactical-green/10 px-3 py-1.5 text-xs font-bold text-tactical-green active:scale-95 disabled:opacity-40"
        >
          查詢
        </button>
      </div>
      <p className="mt-1 text-[0.625rem] text-slate-500">
        常用：F-A0021-001 潮汐、F-A0012-001 海面預報、W-C0034-005 颱風路徑
      </p>
      {out && (
        <pre className="mt-1 max-h-48 overflow-auto rounded bg-black/40 p-2 font-mono text-[0.5625rem] leading-tight text-slate-300">
          {out}
        </pre>
      )}
    </div>
  )
}

function Field({
  label,
  hint,
  value,
  onChange,
  placeholder,
}: {
  label: string
  hint: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
}) {
  return (
    <div className="mb-3">
      <label className="block text-xs font-semibold text-tactical-green">{label}</label>
      <input
        type="text"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded border border-slate-600 bg-slate-900 px-2 py-2 font-mono text-xs text-slate-200"
      />
      <p className="mt-0.5 text-[0.625rem] text-slate-500">{hint}</p>
    </div>
  )
}
