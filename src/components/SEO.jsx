// Arcade Hub — route-aware document metadata for the HashRouter SPA.
// Social crawlers that do not execute JavaScript use the complete static head in index.html.
import { useEffect } from 'react'
import CONFIG from '../config.js'

const DEFAULT_TITLE = 'Arcade Hub — Free Online Arcade Games & Multiplayer'
const DEFAULT_DESCRIPTION = 'Play free online arcade games including Flappy Bird, Pac-Man, Snake and Dino Run. Challenge friends, climb leaderboards and discover new cabinets at Arcade Hub.'
const PRIVATE_PATHS = /^(?:admin|profile|player|messages|notifications|friends|fair-copies|auth\/action|complete-profile|fix-account|arc|login|signup|404)(?:\/|$)/

export default function SEO({ title, description, path = '' }) {
  useEffect(() => {
    const siteRoot = `${String(CONFIG.siteUrl || window.location.origin).replace(/\/+$/, '')}/`
    const socialImage = new URL('assets/og-arcade-hub.jpg', siteRoot).href
    const canonical = siteRoot
    const fullTitle = title ? `${title} · Arcade Hub` : DEFAULT_TITLE
    const desc = description || DEFAULT_DESCRIPTION
    const normalizedPath = String(path || '').replace(/^\/+|\/+$/g, '')
    const robots = PRIVATE_PATHS.test(normalizedPath) ? 'noindex, nofollow' : 'index, follow, max-image-preview:large'

    document.title = fullTitle

    const setMeta = (key, value, content) => {
      const selector = `meta[${key}="${value}"]`
      let el = document.head.querySelector(selector)
      if (!el) {
        el = document.createElement('meta')
        el.setAttribute(key, value)
        document.head.appendChild(el)
      }
      el.setAttribute('content', content)
    }

    setMeta('name', 'description', desc)
    setMeta('name', 'robots', robots)
    setMeta('property', 'og:type', 'website')
    setMeta('property', 'og:site_name', 'Arcade Hub')
    setMeta('property', 'og:title', fullTitle)
    setMeta('property', 'og:description', desc)
    setMeta('property', 'og:url', canonical)
    setMeta('property', 'og:image', socialImage)
    setMeta('property', 'og:image:secure_url', socialImage)
    setMeta('property', 'og:image:type', 'image/jpeg')
    setMeta('property', 'og:image:width', '1200')
    setMeta('property', 'og:image:height', '630')
    setMeta('property', 'og:image:alt', 'Arcade Hub — a colorful online arcade. Play. Compete. Repeat.')
    setMeta('name', 'twitter:card', 'summary_large_image')
    setMeta('name', 'twitter:title', fullTitle)
    setMeta('name', 'twitter:description', desc)
    setMeta('name', 'twitter:image', socialImage)
    setMeta('name', 'twitter:image:alt', 'Arcade Hub — a colorful online arcade. Play. Compete. Repeat.')

    // HashRouter fragments are not separate server documents. Use the deployment root
    // as the canonical URL, while retaining per-view titles and descriptions in-app.
    let link = document.head.querySelector('link[rel="canonical"]')
    if (!link) {
      link = document.createElement('link')
      link.setAttribute('rel', 'canonical')
      document.head.appendChild(link)
    }
    link.setAttribute('href', canonical)

    return () => {
      document.title = DEFAULT_TITLE
      setMeta('name', 'robots', 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1')
    }
  }, [title, description, path])

  return null
}
