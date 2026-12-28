// Arcade Hub — Cookie Consent Banner + Google Analytics 4 (Consent Mode v2)
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Cookie, Check, X } from 'lucide-react'

const STORAGE_KEY = 'ah.cookie.consent'
const GA_ID = (import.meta.env.VITE_GA_MEASUREMENT_ID || '').trim()

function initGtag(granted) {
  if (typeof window === 'undefined') return
  window.dataLayer = window.dataLayer || []
  window.gtag = window.gtag || function gtag() { window.dataLayer.push(arguments) }

  window.gtag('consent', 'default', {
    analytics_storage: granted ? 'granted' : 'denied',
    ad_storage: 'denied',
    wait_for_update: 500,
  })

  if (!granted || !GA_ID) return
  if (document.getElementById('ah-ga4-script')) {
    window.gtag('consent', 'update', { analytics_storage: 'granted' })
    return
  }

  const script = document.createElement('script')
  script.id = 'ah-ga4-script'
  script.async = true
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`
  document.head.appendChild(script)

  window.gtag('js', new Date())
  window.gtag('config', GA_ID, { anonymize_ip: true })
}

export default function CookieConsent() {
  const [choice, setChoice] = useState(() => {
    try { return localStorage.getItem(STORAGE_KEY) } catch { return null }
  })

  useEffect(() => {
    initGtag(choice === 'accepted')
  }, [choice])

  const decide = (value) => {
    try { localStorage.setItem(STORAGE_KEY, value) } catch { /* ignore */ }
    setChoice(value)
    if (window.gtag) {
      window.gtag('consent', 'update', {
        analytics_storage: value === 'accepted' ? 'granted' : 'denied',
      })
    }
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
          We use essential storage to keep you signed in and optional Google Analytics to improve Arcade Hub.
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
