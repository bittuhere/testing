// Arcade Hub — Daily Challenge card (rotates every day by UTC date; no coin rewards yet)
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Flame, Play, CheckCircle2, Trophy } from 'lucide-react'
import { getDailyChallengeProgress, getTodaysChallenge } from '../services/daily-challenge.js'

export { getDailyChallengeProgress, getTodaysChallenge, recordDailyChallengeProgress } from '../services/daily-challenge.js'

export default function DailyChallengeCard() {
  const [challenge, setChallenge] = useState(() => getTodaysChallenge())
  const [progress, setProgress] = useState(() => getDailyChallengeProgress(challenge.gameId))

  useEffect(() => {
    const sync = () => {
      const current = getTodaysChallenge()
      setChallenge(current)
      setProgress(getDailyChallengeProgress(current.gameId))
    }
    window.addEventListener('ah:daily-progress', sync)
    window.addEventListener('storage', sync)
    const timer = window.setInterval(sync, 60_000)
    return () => {
      window.removeEventListener('ah:daily-progress', sync)
      window.removeEventListener('storage', sync)
      window.clearInterval(timer)
    }
  }, [])

  const completed = progress >= challenge.target

  return (
    <section className="panel daily-challenge-card" aria-label="Daily Challenge">
      <div className="daily-challenge-left">
        <span className="daily-challenge-eyebrow">
          <Flame size={14} /> Daily Challenge · {challenge.badge}
        </span>
        <h2 className="daily-challenge-title">{challenge.game}: {challenge.goal}</h2>
        <p className="daily-challenge-sub">
          <Trophy size={14} /> Daily bragging rights · Resets every day
        </p>
        <div className="daily-challenge-status">
          <span className={`daily-status-pill${completed ? ' claimed' : ''}`}>
            {completed
              ? <><CheckCircle2 size={14} /> Completed today!</>
              : <><Flame size={14} /> Progress: {progress.toLocaleString()} / {challenge.target.toLocaleString()}</>}
          </span>
        </div>
      </div>
      <div className="daily-challenge-actions">
        <Link to={`/game/${challenge.gameId}`} className="btn btn-primary">
          <Play size={16} strokeWidth={2.5} /> Play Now
        </Link>
      </div>
    </section>
  )
}
