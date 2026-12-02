import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import { setupAutoUpdate, markJustUpdated } from './lib/swUpdate'
import { buildShareUrl } from './lib/shareLink'
import { useTacticalStore } from './store/tacticalStore'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)

// 新版自動換上（見 swUpdate.ts）：手機主畫面 App 常從背景恢復、不重新整理，不做這個會一直停在舊版
if ('serviceWorker' in navigator) {
  setupAutoUpdate({
    sw: navigator.serviceWorker,
    doc: document,
    reload: () => {
      const st = useTacticalStore.getState()
      const v = st.mapView
      markJustUpdated()
      // 位置、模式、底圖寫進網址，載入後 useShareLink 還原：換版不用重找自己在哪
      history.replaceState(
        null,
        '',
        buildShareUrl(location.href, { lat: v.lat, lng: v.lng, zoom: v.zoom, mode: st.mode === 'basic' ? undefined : st.mode, base: st.baseLayer }),
      )
      location.reload()
    },
    onPending: () => useTacticalStore.getState().setStatus('🔄 有新版了：切到別的 App 再切回來就會換上'),
  })
}
