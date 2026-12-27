// Arcade Hub — in-app viewer for the canonical source license.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import SEO from '../components/SEO.jsx'

function renderInline(text, keyPrefix) {
  const token = /\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*/g
  const parts = []
  let cursor = 0
  let index = 0
  for (const match of text.matchAll(token)) {
    if (match.index > cursor) parts.push(text.slice(cursor, match.index))
    if (match[1] !== undefined) {
      const label = match[1]
      const target = match[2]
      const internalPath = target === 'THIRD_PARTY_NOTICES.md' ? '/third-party-notices'
        : ['LICENSE', 'LICENSE.txt'].includes(target) ? '/license' : null
      const href = /^https?:\/\//i.test(target) ? target : null
      parts.push(internalPath
        ? <Link key={`${keyPrefix}-link-${index}`} to={internalPath}>{label}</Link>
        : href
          ? <a key={`${keyPrefix}-link-${index}`} href={href} target="_blank" rel="noopener noreferrer">{label}</a>
          : label)
    } else if (match[3] !== undefined) {
      parts.push(<code key={`${keyPrefix}-code-${index}`}>{match[3]}</code>)
    } else {
      parts.push(<strong key={`${keyPrefix}-strong-${index}`}>{match[4]}</strong>)
    }
    cursor = match.index + match[0].length
    index += 1
  }
  if (cursor < text.length) parts.push(text.slice(cursor))
  return parts
}

export function renderLicense(markdown) {
  const blocks = []
  let paragraph = []
  let list = []
  let key = 0
  const flushParagraph = () => {
    if (!paragraph.length) return
    const value = paragraph.join(' ')
    blocks.push(<p key={`p-${key}`}>{renderInline(value, `p-${key++}`)}</p>)
    paragraph = []
  }
  const flushList = () => {
    if (!list.length) return
    blocks.push(<ul key={`ul-${key}`}>{list.map((item, index) => <li key={`${key}-${index}`}>{renderInline(item, `li-${key}-${index}`)}</li>)}</ul>)
    list = []
    key += 1
  }
  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.startsWith('# ')) {
      flushParagraph(); flushList()
      blocks.push(<h2 key={`h-${key++}`}>{renderInline(line.slice(2), `h-${key}`)}</h2>)
    } else if (line.startsWith('## ')) {
      flushParagraph(); flushList()
      blocks.push(<h2 key={`h-${key++}`}>{renderInline(line.slice(3), `h-${key}`)}</h2>)
    } else if (line.startsWith('- ')) {
      flushParagraph()
      list.push(line.slice(2))
    } else if (!line) {
      flushParagraph(); flushList()
    } else {
      flushList()
      paragraph.push(line)
    }
  }
  flushParagraph(); flushList()
  return blocks
}

export default function License() {
  const [markdown, setMarkdown] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    fetch(`${import.meta.env.BASE_URL}LICENSE.txt`)
      .then((response) => {
        if (!response.ok) throw new Error(`License request failed (${response.status}).`)
        return response.text()
      })
      .then((text) => { if (alive) setMarkdown(text) })
      .catch((requestError) => { if (alive) setError(requestError.message || 'The license could not be loaded.') })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [])

  return (
    <div className="page container">
      <SEO title="Source License" description="The Arcade Hub source license and its personal-use terms." path="license" />
      <h1 className="page-title">Source <span className="hl">License</span></h1>
      <p className="page-sub">Original Arcade Hub work is licensed for private personal use only. Third-party software, games, artwork and services retain their separate terms.</p>
      <div className="prose license-page-content" aria-live="polite">
        {loading && <p>Loading the current license…</p>}
        {error && <p role="alert">{error} <a href="./LICENSE.txt" download>Download the plain-text license.</a></p>}
        {!loading && !error && renderLicense(markdown)}
      </div>
      <p className="page-sub license-page-links">
        <a href="./LICENSE.txt" download>Download plain-text copy</a>
        <span aria-hidden="true"> · </span>
        <Link to="/third-party-notices">Third-party notices</Link>
        <span aria-hidden="true"> · </span>
        <Link to="/terms">Terms of use</Link>
      </p>
    </div>
  )
}
