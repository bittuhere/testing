// Arcade Hub — Daily Challenge card (rotates every day by UTC date; no coin rewards yet)
import { Link } from 'react-router-dom'
import { Flame, Play, CheckCircle2, Trophy } from 'lucide-react'

const CHALLENGES = [
  { gameId: 'flappy', game: 'Flappy Bird', goal: 'Score 15 in a single run', target: 15, badge: 'Reflex' },
  { gameId: 'dino', game: 'Dino Run', goal: 'Beat 2,000 points', target: 2000, badge: 'Endurance' },
  { gameId: 'snake', game: 'Snake', goal: 'Reach a score of 20', target: 20, badge: 'Precision' },
  { gameId: 'pacman', game: 'Pac-Man', goal: 'Clear Stage 1 in Campaign', target: 1, badge: 'Arcade' },
  { gameId: 'ttt', game: 'Tic-Tac-Toe', goal: 'Win a 1v1 match', target: 1, badge: 'Strategy' },
  { gameId: 'rps', game: 'Rock Paper Scissors', goal: 'Win a 1v1 round', target: 1, badge: 'Mind Games' },
]

export function getTodaysChallenge() {
  const dayIndex = Math.floor(Date.now() / 86_400_000)
  return CHALLENGES[dayIndex % CHALLENGES.length]
}

const progressStorageKey = (gameId) => {
  const day = new Date().toISOString().slice(0, 10)
  return `ah.daily.progress.${day}.${gameId}`
}

export function getDailyChallengeProgress(gameId) {
  try { return Math.max(0, Number(localStorage.getItem(progressStorageKey(gameId))) || 0) } catch { return 0 }
}

export function recordDailyChallengeProgress(gameId, score) {
  const value = Math.max(0, Number(score) || 0)
  if (!gameId || value <= 0) return
  const key = progressStorageKey(gameId)
  try {
    const prev = Number(localStorage.getItem(key)) || 0
    if (value > prev) localStorage.setItem(key, String(value))
    window.dispatchEvent(new CustomEvent('ah:daily-progress', { detail: { gameId, value: Math.max(prev, value) } }))
  } catch { /* ignore */ }
}

export default function DailyChallengeCard() {
  const challenge = getTodaysChallenge()
  const progress = getDailyChallengeProgress(challenge.gameId)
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
