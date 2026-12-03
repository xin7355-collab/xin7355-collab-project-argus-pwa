import { useEffect } from 'react'
import L from 'leaflet'
import { useTacticalStore } from '../store/tacticalStore'
import { pickCoordLines } from '../lib/pickCoord'

const MARK_SVG =
  '<svg width="26" height="26" viewBox="0 0 26 26"><path d="M13 1v8M13 17v8M1 13h8M17 13h8" stroke="#0f172a" stroke-width="4" stroke-linecap="round"/>' +
  '<path d="M13 1v8M13 17v8M1 13h8M17 13h8" stroke="#facc15" stroke-width="2" stroke-linecap="round"/>' +
  '<circle cx="13" cy="13" r="2" fill="#facc15" stroke="#0f172a" stroke-width="1"/></svg>'

/** 複製到剪貼簿：iOS 的 clipboard API 要在點擊當下呼叫；不行就退回舊的 execCommand。 */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', '')
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      ta.remove()
      return ok
    } catch {
      return false
    }
  }
}

function line(text: string, css: string): HTMLDivElement {
  const d = document.createElement('div')
  d.textContent = text
  d.style.cssText = css
  return d
}

/**
 * 👆 點看座標：工具開著時，手指點地圖任一點就標出那一點、跳出座標（十進位、度分、度分秒、距我多遠），可以複製。
 * 其他也會接點擊的圖層（紅外線說明、漂流）在這時候讓出來，不會一次跳兩個框。
 */
export function PickCoordLayer({ map }: { map: L.Map }) {
  const active = useTacticalStore((s) => s.openTool === 'pickcoord')

  useEffect(() => {
    if (!active) return
    const el = map.getContainer()
    el.style.cursor = 'crosshair'
    let mark: L.Marker | null = null
    const onClick = (e: L.LeafletMouseEvent) => {
      const st = useTacticalStore.getState()
      if (st.measuring) return
      const { lat, lng } = e.latlng
      const t = pickCoordLines(lat, lng, st.ownPosition, st.distUnit)
      mark?.remove()
      mark = L.marker(e.latlng, {
        icon: L.divIcon({ className: '', html: MARK_SVG, iconSize: [26, 26], iconAnchor: [13, 13] }),
        interactive: false,
        keyboard: false,
      }).addTo(map)

      const box = document.createElement('div')
      box.style.cssText = 'font-family:ui-monospace,monospace;line-height:1.6;min-width:13rem'
      box.appendChild(line('👆 點選的位置', 'color:#facc15;font-weight:700;font-family:system-ui,sans-serif'))
      box.appendChild(line(t.decimal, 'color:#f8fafc;font-size:15px;user-select:text;-webkit-user-select:text'))
      box.appendChild(line(t.ddm, 'color:#cbd5e1;font-size:12px;user-select:text;-webkit-user-select:text'))
      box.appendChild(line(t.dms, 'color:#94a3b8;font-size:12px;user-select:text;-webkit-user-select:text'))
      if (t.fromMe) box.appendChild(line(t.fromMe, 'color:#a5f3fc;font-size:12px;font-family:system-ui,sans-serif'))
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.textContent = '📋 複製座標'
      btn.style.cssText =
        'margin-top:6px;width:100%;min-height:44px;border-radius:8px;border:1px solid #facc15;background:rgba(250,204,21,.12);color:#fde68a;font:600 14px system-ui,sans-serif'
      btn.onclick = async (ev) => {
        ev.stopPropagation()
        const ok = await copyText(t.copyText)
        btn.textContent = ok ? '✅ 已複製' : '複製不了：長按上面的數字自己複製'
      }
      box.appendChild(btn)
      L.popup({ maxWidth: 300, autoPan: true }).setLatLng(e.latlng).setContent(box).openOn(map)
    }
    map.on('click', onClick)
    return () => {
      map.off('click', onClick)
      el.style.cursor = ''
      mark?.remove()
      map.closePopup()
    }
  }, [active, map])

  return null
}
