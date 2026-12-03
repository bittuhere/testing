// Arcade Hub — Google H5 Games Ads (rewarded), opt-in via VITE_H5_ADS=ON.
//
// Loaded ONLY when:
//   1. the operator set VITE_H5_ADS=ON (repo Variables or Secrets), AND
//   2. a real AdSense publisher id is configured (VITE_ADSENSE_CLIENT, ca-pub-…).
//
// Without both, every export here is inert and the ArcCoins UI is hidden
// entirely (the site renders no references to the economy).
//
// API semantics (per developers.google.com/ad-placement):
//   adBreak({ type: 'reward', name, beforeAd, beforeReward(showAdFn),
//             adViewed, adDismissed, afterAd, adBreakDone })
//   • beforeReward fires synchronously if an ad IS available — call
//     showAdFn() to present it.
//   • adViewed  → player completed the ad → grant the reward.
//   • adDismissed → player quit early → grant NOTHING.
//   • If no ad is available, ONLY adBreakDone fires (with breakStatus).
import CONFIG from '../config.js'

const SCRIPT_ID = 'arcadehub-h5-loader'
let configured = false

export const h5AdsActive = () =>
  !!CONFIG.ads?.h5Ads && !!CONFIG.ads?.adsenseClient

// Inject the AdSense/Ad-Placement script once and configure it. Safe to call
// repeatedly — the <script> is added only the first time.
// Returns true when the Ad Placement API surface (window.adBreak) exists.
export function initH5Ads() {
  if (typeof window === 'undefined') return false
  if (!h5AdsActive()) return false
  if (typeof window.adBreak === 'function') {
    if (!configured) { configured = true; configure() }
    return true
  }
  if (!document.getElementById(SCRIPT_ID)) {
    const s = document.createElement('script')
    s.id = SCRIPT_ID
    s.async = true
    s.crossOrigin = 'anonymous'
    s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${CONFIG.ads.adsenseClient}`
    s.onload = () => configure()
    s.onerror = () => { /* script blocked — ad surface stays off */ }
    document.head.appendChild(s)
  }
  return false
}

function configure() {
  try {
    if (typeof window.adConfig === 'function') {
      window.adConfig({ preloadAdBreaks: 'on', sound: 'on' })
    }
    configured = true
  } catch {
    // Non-fatal: the ad call below will simply fall back.
  }
}

// Ask for a rewarded ad. MUST be called directly from a user gesture.
// Resolves to one of: 'viewed' | 'dismissed' | 'no-ad' | 'unavailable'.
export function showRewardedAd(name = 'arc_coin_reward') {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof window.adBreak !== 'function') {
      resolve('unavailable')
      return
    }
    let settled = false
    const done = (v) => { if (!settled) { settled = true; resolve(v) } }
    try {
      window.adBreak({
        type: 'reward',
        name,
        beforeAd: () => { /* pause + mute — synchronous by contract */ },
        beforeReward: (showAdFn) => { showAdFn() },
        adViewed: () => done('viewed'),
        adDismissed: () => done('dismissed'),
        afterAd: () => { /* resume handled by the caller UI */ },
        adBreakDone: (info) => {
          // Always fires — with no ad it is the ONLY callback we get.
          // breakStatus !== 'viewed' | 'dismissed' means there was no ad.
          if (!settled) {
            const status = info?.breakStatus || ''
            done(status === 'viewed' ? 'viewed' : status === 'dismissed' ? 'dismissed' : 'no-ad')
          }
        },
      })
    } catch {
      done('unavailable')
    }
  })
}
