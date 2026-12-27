// Arcade Hub — PDF viewer built on the customized PDF.js v6 viewer (pdfjs6/)
// Hosted from public/pdfjs6/ (official Mozilla viewer, editing tools stripped,
// arcade-themed title, default Arcade Hub demo doc). This wrapper fetches the
// bytes from Google Drive, reports only measured transfer progress, then hands
// a same-origin blob URL to the embedded viewer so Drive CORS stays isolated.
import { useEffect, useMemo, useState } from 'react'
import { mediaUrl, ucDownloadUrl, formatBytes } from '../services/drive.js'
import { X, Download, ExternalLink, Loader2, FileWarning, RotateCw } from 'lucide-react'
import { sfx } from '../services/sfx.js'

const formatTransferBytes = (bytes) => {
  const value = Number(bytes)
  if (!Number.isFinite(value) || value < 0) return 'size unknown'
  return value === 0 ? '0 B' : formatBytes(value)
}
const positiveSize = (value) => {
  const size = Number(value)
  return Number.isFinite(size) && size > 0 ? size : null
}

export default function PdfViewer({ file, onClose }) {
  const [bytesDownloaded, setBytesDownloaded] = useState(0)
  const [totalBytes, setTotalBytes] = useState(() => positiveSize(file.size))
  const [streamingAvailable, setStreamingAvailable] = useState(false)
  const [loadStage, setLoadStage] = useState('Connecting to Google Drive…')
  const [error, setError] = useState(null)
  const [blobUrl, setBlobUrl] = useState(null)
  const [iframeReady, setIframeReady] = useState(false)
  const [retryTick, setRetryTick] = useState(0)

  const url = useMemo(() => mediaUrl(file.id), [file.id])
  const viewerUrl = blobUrl
    ? `${import.meta.env.BASE_URL}pdfjs6/web/viewer.html?file=${encodeURIComponent(blobUrl)}`
    : null

  const downloadedLabel = formatTransferBytes(bytesDownloaded)
  const totalLabel = totalBytes ? formatTransferBytes(totalBytes) : null
  const transferCount = totalLabel
    ? `Downloaded ${downloadedLabel} of ${totalLabel}`
    : `Downloaded ${downloadedLabel} · total size unavailable`
  const transferStatus = error
    ? `Transfer failed · ${downloadedLabel}${totalLabel ? ` of ${totalLabel}` : ' downloaded (total unknown)'}`
    : blobUrl
      ? `${transferCount} · ${iframeReady ? 'PDF.js ready' : 'opening PDF.js…'}`
      : `${loadStage} · ${transferCount}`

  // Report a percentage only when the browser exposes streamed bytes and a
  // total size is known. Until the response is complete, never claim 100%.
  const progress = blobUrl
    ? 100
    : streamingAvailable && totalBytes
      ? Math.min(99, Math.floor((bytesDownloaded / totalBytes) * 100))
      : null
  const loading = !blobUrl && !error

  // Lock body scroll while open.
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])

  // ── Fetch the PDF bytes with measured streaming progress ──
  useEffect(() => {
    let cancelled = false
    let objectUrl = null
    let reader = null
    const listedSize = positiveSize(file.size)

    setBytesDownloaded(0)
    setTotalBytes(listedSize)
    setStreamingAvailable(false)
    setLoadStage('Connecting to Google Drive…')
    setError(null)
    setBlobUrl(null)
    setIframeReady(false)

    const load = async () => {
      try {
        const res = await fetch(url)
        if (!res.ok) throw new Error(`Drive responded ${res.status}`)

        const contentLength = positiveSize(res.headers.get('content-length'))
        const expectedTotal = contentLength || listedSize
        setTotalBytes(expectedTotal)

        reader = res.body?.getReader?.() || null
        if (!reader) {
          setLoadStage('Downloading PDF… byte-by-byte progress is unavailable in this browser.')
          const blob = await res.blob()
          if (cancelled) return
          const actualSize = blob.size || expectedTotal
          setBytesDownloaded(blob.size)
          setTotalBytes(actualSize || null)
          objectUrl = URL.createObjectURL(blob)
          setBlobUrl(objectUrl)
          setLoadStage('Download complete')
          sfx.coin()
          return
        }

        setStreamingAvailable(true)
        setLoadStage('Downloading from Google Drive…')
        const chunks = []
        let received = 0
        for (;;) {
          const { done, value } = await reader.read()
          if (cancelled) return
          if (done) break
          if (!value) continue
          chunks.push(value)
          received += value.byteLength
          setBytesDownloaded(received)
        }

        const blob = new Blob(chunks, { type: 'application/pdf' })
        if (cancelled) return
        setBytesDownloaded(received)
        setTotalBytes(blob.size || expectedTotal || null)
        setLoadStage('Download complete')
        objectUrl = URL.createObjectURL(blob)
        setBlobUrl(objectUrl)
        sfx.coin()
      } catch (e) {
        if (cancelled) return
        console.error('[PDF] load failed:', e)
        const msg = String(e?.message || e)
        setError(
          /403|access|forbidden/i.test(msg)
            ? 'Google Drive says this file is not publicly accessible with the Fair Copies key. The operator must share it as “Anyone with the link can view”, or you can open it directly in Drive below.'
            : /404|missing/i.test(msg)
              ? 'This PDF no longer exists at that location — it may have been moved or removed.'
              : 'Could not load this PDF. The network may be blocked, or Google Drive rate-limited the request. Try again in a few seconds.'
        )
      }
    }
    load()
    return () => {
      cancelled = true
      if (reader) void reader.cancel().catch(() => {})
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [url, retryTick, file.size])

  // ── Esc to close ──
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Revoke the blob URL when leaving the viewer entirely.
  useEffect(() => () => { if (blobUrl) URL.revokeObjectURL(blobUrl) }, [blobUrl])

  const retry = () => {
    setError(null)
    setBlobUrl((current) => { if (current) URL.revokeObjectURL(current); return null })
    setBytesDownloaded(0)
    setTotalBytes(positiveSize(file.size))
    setStreamingAvailable(false)
    setLoadStage('Connecting to Google Drive…')
    setIframeReady(false)
    setRetryTick((tick) => tick + 1)
  }

  const download = () => {
    if (!blobUrl) return
    const anchor = document.createElement('a')
    anchor.href = blobUrl
    anchor.download = file.name || 'fair-copy.pdf'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    sfx.coin()
  }

  return (
    <div className="pdf-overlay" role="dialog" aria-modal="true" aria-label={`PDF viewer — ${file.name}`}>
      {/* Top bar */}
      <div className="pdf-topbar">
        <button className="icon-btn small" onClick={onClose} aria-label="Close viewer"><X size={19} /></button>
        <div className="pdf-title">
          {file.name}
          <small>{transferStatus} · Fair Copies · read-only PDF.js viewer</small>
        </div>
        <button
          className="icon-btn small"
          onClick={download}
          disabled={!blobUrl}
          aria-label="Download PDF"
          title={blobUrl ? 'Save the downloaded PDF' : 'Available after the PDF transfer completes'}
        ><Download size={17} /></button>
        <a className="icon-btn small" href={file.webViewLink || ucDownloadUrl(file.id)} target="_blank" rel="noreferrer" aria-label="Open in Google Drive"><ExternalLink size={17} /></a>
      </div>

      {/* Measured transfer progress; unknown totals use an indeterminate bar. */}
      {(loading || blobUrl) && (
        <div
          className={`pdf-progress${loading && progress === null ? ' is-indeterminate' : ''}${blobUrl ? ' is-complete' : ''}`}
          role="progressbar"
          aria-label="PDF download progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress ?? undefined}
          aria-valuetext={transferStatus}
        >
          <div className="bar" style={progress === null ? undefined : { width: `${progress}%` }} />
        </div>
      )}

      {/* Stage */}
      <div className="pdf-stage pdf-stage-full">
        {loading && (
          <div className="pdf-loading">
            {progress === null
              ? <div className="pdf-percent pdf-bytes">{downloadedLabel}</div>
              : <div className="pdf-percent">{progress}%</div>}
            <Loader2 size={30} className="spin" />
            <p>{loadStage}</p>
            <p className="pdf-transfer-count">{transferCount}</p>
            {!totalBytes && <p className="field-hint">Google Drive has not reported a total file size, so percentage progress is unavailable.</p>}
            {totalBytes && !streamingAvailable && <p className="field-hint">This browser does not expose byte-by-byte download progress; the measured total appears when the response finishes.</p>}
          </div>
        )}
        {error && (
          <div className="pdf-loading pdf-error-box">
            <FileWarning size={40} />
            <h3>Couldn&apos;t open this document</h3>
            <p style={{ maxWidth: 440 }}>{error}</p>
            <p className="pdf-transfer-count">{transferStatus}</p>
            <div className="overlay-actions">
              <a className="btn btn-primary" href={file.webViewLink || ucDownloadUrl(file.id)} target="_blank" rel="noreferrer"><ExternalLink size={16} /> Open in Drive</a>
              <button className="btn btn-ghost" onClick={retry}><RotateCw size={16} /> Try again</button>
              <button className="btn btn-ghost" onClick={onClose}>Back to library</button>
            </div>
          </div>
        )}
        {viewerUrl && !error && (
          <>
            {!iframeReady && (
              <div className="pdf-loading pdf-iframe-loading">
                <Loader2 size={30} className="spin" />
                <p>Starting the PDF.js engine…</p>
              </div>
            )}
            <iframe
              key={retryTick}
              className="pdf-iframe"
              src={viewerUrl}
              title={`Fair Copies reader — ${file.name}`}
              onLoad={() => { setIframeReady(true); sfx.coin() }}
            />
          </>
        )}
      </div>

    </div>
  )
}
