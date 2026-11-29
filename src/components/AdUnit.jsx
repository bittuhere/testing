// Arcade Hub — Adsterra ad unit.
// Renders a real Adsterra banner when the operator pastes its script URL +
// container id (src/config.js → adsterra). Collapses to nothing otherwise.
import { useEffect, useRef, useState } from 'react'
import CONFIG from '../config.js'

export default function AdUnit({ slot, className = '', label = true }) {
  const hostRef = useRef(null)
  const [failed, setFailed] = useState(false)
  const cfg = CONFIG.adsterra?.[slot]

  useEffect(() => {
    if (!cfg?.script || !cfg?.containerId || failed) return undefined
    const host = hostRef.current
    if (!host || host.dataset.injected === '1') return undefined
    host.dataset.injected = '1'
    // The container div Adsterra expects (id must match its dashboard)
    const box = document.createElement('div')
    box.id = cfg.containerId
    host.appendChild(box)
    const script = document.createElement('script')
    script.src = cfg.script
    script.async = true
    script.onerror = () => setFailed(true)
    host.appendChild(script)
    const t = setTimeout(() => {
      // If the network blocked the script, the container stays empty — collapse.
      if (!host.querySelector('iframe') && !box.childElementCount && !box.innerHTML.trim()) setFailed(true)
    }, 6000)
    return () => clearTimeout(t)
  }, [cfg, failed])

  if (!cfg?.script || failed) return null
  return (
    <div className={`ad-unit ${className}`} aria-hidden="true">
      {label && <span className="ad-label">Advertisement</span>}
      <div ref={hostRef} className="ad-slot-host" />
    </div>
  )
}
