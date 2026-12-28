// Arcade Hub — Daily Challenge card (rotates every day by UTC date)
import { Link } from 'react-router-dom'
import { Flame, Play, Gift, CheckCircle2, Trophy } from 'lucide-react'
import { useArc } from '../context/ArcContext.jsx'
import { useUI } from '../context/UIContext.jsx'
import { sfx } from '../services/sfx.js'

const CHALLENGES = [
  { gameId: 'flappy', game: 'Flappy Bird', goal: 'Score 15 in a single run', target: 15, reward: 25, badge: 'Reflex' },
  { gameId: 'dino', game: 'Dino Run', goal: 'Beat 2,000 points', target: 2000, reward: 30, badge: 'Endurance' },
  { gameId: 'snake', game: 'Snake', goal: 'Reach a score of 20', target: 20, reward: 25, badge: 'Precision' },
  { gameId: 'pacman', game: 'Pac-Man', goal: 'Clear Stage 1 in Campaign', target: 1, reward: 35, badge: 'Arcade' },
  { gameId: 'ttt', game: 'Tic-Tac-Toe', goal: 'Win a 1v1 match', target: 1, reward: 30, badge: 'Strategy' },
  { gameId: 'rps', game: 'Rock Paper Scissors', goal: 'Win a 1v1 round', target: 1, reward: 20, badge: 'Mind Games' },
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
  const { dailyClaimed, claimDailyBonus } = useArc()
  const { toast } = useUI()
  const challenge = getTodaysChallenge()
  const progress = getDailyChallengeProgress(challenge.gameId)
  const completed = progress >= challenge.target

  const handleClaim = () => {
    if (!completed) {
      toast(`Beat the target first (${progress}/${challenge.target}) to unlock today's bonus!`, 'info')
      return
    }
    const res = claimDailyBonus(challenge.reward)
    if (res.ok) {
      sfx.personalBest()
      toast(`+${challenge.reward} Arc Coins claimed for today's challenge!`, 'success')
    } else {
      toast('Already claimed today — come back tomorrow for a new challenge!', 'info')
    }
  }

  return (
    <section className="panel daily-challenge-card" aria-label="Daily Challenge">
      <div className="daily-challenge-left">
        <span className="daily-challenge-eyebrow">
          <Flame size={14} /> Daily Challenge · {challenge.badge}
        </span>
        <h2 className="daily-challenge-title">{challenge.game}: {challenge.goal}</h2>
        <p className="daily-challenge-sub">
          <Trophy size={14} /> Bonus reward: <strong>+{challenge.reward} Arc Coins</strong> · Resets daily
        </p>
        <div className="daily-challenge-status">
          <span className={`daily-status-pill${dailyClaimed || completed ? ' claimed' : ''}`}>
            {dailyClaimed
              ? <><CheckCircle2 size={14} /> Claimed today</>
              : completed
                ? <><Gift size={14} /> Completed! Ready to claim</>
                : <><Flame size={14} /> Progress: {progress.toLocaleString()} / {challenge.target.toLocaleString()}</>}
          </span>
        </div>
      </div>
      <div className="daily-challenge-actions">
        <Link to={`/game/${challenge.gameId}`} className="btn btn-primary">
          <Play size={16} strokeWidth={2.5} /> Play Now
        </Link>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={dailyClaimed || !completed}
          onClick={handleClaim}
        >
          <Gift size={16} /> {dailyClaimed ? 'Claimed' : completed ? `Claim +${challenge.reward}` : 'Beat target to claim'}
        </button>
      </div>
    </section>
  )
}
