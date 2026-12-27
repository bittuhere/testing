// Arcade Hub — in-app viewer for bundled third-party notices and license scope.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import SEO from '../components/SEO.jsx'
import { renderLicense } from './License.jsx'

export default function ThirdPartyNotices() {
  const [notices, setNotices] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    fetch(`${import.meta.env.BASE_URL}THIRD_PARTY_NOTICES.txt`)
      .then((response) => {
        if (!response.ok) throw new Error(`Notices request failed (${response.status}).`)
        return response.text()
      })
      .then((text) => { if (alive) setNotices(text) })
      .catch((requestError) => { if (alive) setError(requestError.message || 'The notices could not be loaded.') })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [])

  return (
    <div className="page container">
      <SEO title="Third-party notices" description="Attribution and license-scope information for Arcade Hub bundled components and services." path="third-party-notices" />
      <h1 className="page-title">Third-party <span className="hl">Notices</span></h1>
      <p className="page-sub">Bundled software and materials retain their own licenses and terms. This inventory is informational and is not a substitute for each component&apos;s included notices.</p>
      <div className="prose license-page-content" aria-live="polite">
        {loading && <p>Loading third-party notices…</p>}
        {error && <p role="alert">{error} <a href="./THIRD_PARTY_NOTICES.txt" download>Download the plain-text notices.</a></p>}
        {!loading && !error && renderLicense(notices)}
      </div>
      <p className="page-sub license-page-links">
        <a href="./THIRD_PARTY_NOTICES.txt" download>Download plain-text copy</a>
        <span aria-hidden="true"> · </span>
        <Link to="/license">Source license</Link>
        <span aria-hidden="true"> · </span>
        <Link to="/terms">Terms of use</Link>
      </p>
    </div>
  )
}
