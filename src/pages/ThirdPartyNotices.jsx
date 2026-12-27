// Arcade Hub — in-app viewer for bundled third-party notices and license scope.
import { Link } from 'react-router-dom'
import noticesMarkdown from '../../THIRD_PARTY_NOTICES.md?raw'
import SEO from '../components/SEO.jsx'
import { renderLicense } from './License.jsx'

export default function ThirdPartyNotices() {
  return (
    <div className="page container">
      <SEO title="Third-party notices" description="Attribution and license-scope information for Arcade Hub bundled components and services." path="third-party-notices" />
      <h1 className="page-title">Third-party <span className="hl">Notices</span></h1>
      <p className="page-sub">Bundled software and materials retain their own licenses and terms. This inventory is informational and is not a substitute for each component&apos;s included notices.</p>
      <div className="prose license-page-content">
        {renderLicense(noticesMarkdown)}
      </div>
      <p className="page-sub license-page-links">
        <a href={`${import.meta.env.BASE_URL}THIRD_PARTY_NOTICES.txt`} download>Download plain-text copy</a>
        <span aria-hidden="true"> · </span>
        <Link to="/license">Source license</Link>
        <span aria-hidden="true"> · </span>
        <Link to="/terms">Terms of use</Link>
      </p>
    </div>
  )
}
