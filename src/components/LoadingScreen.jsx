// Arcade Hub — full-screen auth-loading splash (slow networks)
// Rendered while Firebase resolves the session so players never see a
// logged-out login flash for signed-in users.
import { useEffect, useState } from 'react'

const LINES = [
  'Waking the cabinets…',
  'Polishing the high scores…',
  'Counting your ArcCoins…',
  'Threading the leaderboard…',
  'Warming up the Neon…',
]

export default function LoadingScreen() {
  const [line, setLine] = useState(0)
  const [progress, setProgress] = useState(8)

  // Rotate status copy + fake a reassuring shimmer of progress
  useEffect(() => {
    const t = setInterval(() => setLine((v) => (v + 1) % LINES.length), 1100)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    // Ease toward ~92% but never claim to be done — auth decides.
    const t = setInterval(() => setProgress((p) => (p < 92 ? p + Math.max(0.6, (94 - p) * 0.045) : 92)), 80)
    return () => clearInterval(t)
  }, [])

  return (
    <div className="loading-screen" role="status" aria-live="polite" aria-label="Arcade Hub is loading">
      <div className="loading-scanlines" aria-hidden="true" />
      <div className="loading-core">
        <svg className="loading-logo" width="96" height="96" viewBox="0 0 64 64" aria-hidden="true">
          <rect x="2" y="2" width="60" height="60" rx="14" fill="#FFB400" />
          <rect x="2" y="2" width="60" height="60" rx="14" fill="none" stroke="#101018" strokeWidth="4" />
          <path d="M18 26h28a8 8 0 0 1 8 8v10a6 6 0 0 1-10.6 4L40 44H24l-3.4 4A6 6 0 0 1 10 44V34a8 8 0 0 1 8-8z" fill="#101018" />
          <circle cx="24" cy="35" r="3.4" fill="#3BD6FF" className="loading-led led-1" />
          <circle cx="32" cy="35" r="3.4" fill="#FF4D8D" className="loading-led led-2" />
          <rect x="39.5" y="31" width="3" height="9" rx="1.2" fill="#F5F5FA" />
          <rect x="36.5" y="34" width="9" height="3" rx="1.2" fill="#F5F5FA" />
        </svg>
        <h1 className="loading-title">ARCADE<span>HUB</span></h1>
        <p className="loading-line" key={line}>{LINES[line]}</p>
        <div className="loading-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)} aria-label="Loading progress">
          <div className="loading-bar-fill" style={{ width: `${progress}%` }} />
        </div>
        <p className="loading-foot">Signing you in securely — your scores are safe.</p>
      </div>
    </div>
  )
}
