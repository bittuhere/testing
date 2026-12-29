// Arcade Hub — opt-in analytics consent for the Google Tag Manager container.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Cookie, Check, X } from 'lucide-react'

const STORAGE_KEY = 'ah.cookie.consent'
const GTM_ID = 'GTM-T8P8XBBW'

function ensureGtag() {
  if (typeof window === 'undefined') return
  window.dataLayer = window.dataLayer || []
  if (window.gtag) return
  window.gtag = function gtag() { window.dataLayer.push(arguments) }
  window.gtag('consent', 'default', {
    analytics_storage: 'denied',
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    wait_for_update: 500,
  })
}

function loadGtm() {
  if (typeof document === 'undefined' || document.getElementById('ah-gtm-script')) return
  window.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' })
  const script = document.createElement('script')
  script.id = 'ah-gtm-script'
  script.async = true
  script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(GTM_ID)}`
  document.head.appendChild(script)
}

function applyConsent(granted) {
  ensureGtag()
  if (typeof window === 'undefined' || !window.gtag) return
  window.gtag('consent', 'update', {
    analytics_storage: granted ? 'granted' : 'denied',
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
  })
  if (granted) loadGtm()
}

export default function CookieConsent() {
  const [choice, setChoice] = useState(() => {
    try { return localStorage.getItem(STORAGE_KEY) } catch { return null }
  })

  useEffect(() => {
    applyConsent(choice === 'accepted')
  }, [choice])

  useEffect(() => {
    const openSettings = () => {
      try { localStorage.removeItem(STORAGE_KEY) } catch { /* ignore */ }
      applyConsent(false)
      setChoice(null)
    }
    window.addEventListener('ah:cookie-settings', openSettings)
    return () => window.removeEventListener('ah:cookie-settings', openSettings)
  }, [])

  const decide = (value) => {
    try { localStorage.setItem(STORAGE_KEY, value) } catch { /* ignore */ }
    setChoice(value)
    applyConsent(value === 'accepted')
  }

  if (choice === 'accepted' || choice === 'declined') return null

  return (
    <div className="cookie-banner" role="dialog" aria-live="polite" aria-label="Cookie consent">
      <div className="cookie-banner-icon" aria-hidden="true">
        <Cookie size={20} />
      </div>
      <div className="cookie-banner-text">
        <strong>Cookies &amp; Analytics</strong>
        <p>
          We use essential storage to keep you signed in. Optional Google Analytics loads only if you accept.
          See our <Link to="/privacy">Privacy Policy</Link>.
        </p>
      </div>
      <div className="cookie-banner-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => decide('declined')}>
          <X size={14} /> Decline
        </button>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => decide('accepted')}>
          <Check size={14} /> Accept
        </button>
      </div>
    </div>
  )
}
