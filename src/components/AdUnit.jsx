// Arcade Hub — single ad slot.
// Renders a Google AdSense responsive unit when the operator sets
// VITE_ADSENSE_CLIENT (ca-pub-…) plus the matching slot id; otherwise
// renders nothing — no credentials, no ad, no broken box.
import CONFIG from '../config.js'
import AdSenseUnit from './AdSenseUnit.jsx'

export default function AdUnit(props) {
  if (CONFIG.ads?.adsenseClient && CONFIG.ads?.adsenseSlots?.[props.slot]) {
    return <AdSenseUnit {...props} />
  }
  return null
}
