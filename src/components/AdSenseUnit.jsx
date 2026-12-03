// Arcade Hub — Google AdSense banner unit.
// Renders a real responsive AdSense ad when the operator sets
// VITE_ADSENSE_CLIENT (ca-pub-…) and the slot id for this placement, e.g.
// VITE_ADSENSE_SLOT_HOME. Collapses to nothing otherwise — no credentials,
// no ad, no layout shift.
import { useEffect, useRef } from 'react'
import CONFIG from '../config.js'

const SCRIPT_ID = 'arcadehub-adsense'

export default function AdSenseUnit({ slot, className = '', label = true }) {
  const client = CONFIG.ads?.adsenseClient
  const slotId = CONFIG.ads?.adsenseSlots?.[slot]
  const pushed = useRef(false)

  useEffect(() => {
    if (!client || !slotId) return undefined
    // Load the AdSense script once per page (shared with the H5 rewarded
    // loader — same client, same <script>).
    if (!document.getElementById(SCRIPT_ID) && !document.getElementById('arcadehub-h5-loader')) {
      const s = document.createElement('script')
      s.id = SCRIPT_ID
      s.async = true
      s.crossOrigin = 'anonymous'
      s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${client}`
      document.head.appendChild(s)
    }
    try {
      if (!pushed.current) {
        ;(window.adsbygoogle = window.adsbygoogle || []).push({})
        pushed.current = true
      }
    } catch {
      // AdSense blocked/ad blocker — the empty <ins> collapses naturally.
    }
    return undefined
  }, [client, slotId])

  if (!client || !slotId) return null
  return (
    <div className={`ad-unit ${className}`} aria-hidden="true">
      {label && <span className="ad-label">Advertisement</span>}
      <ins
        className="adsbygoogle"
        style={{ display: 'block', width: '100%', minHeight: 50 }}
        data-ad-client={client}
        data-ad-slot={slotId}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
    </div>
  )
}
