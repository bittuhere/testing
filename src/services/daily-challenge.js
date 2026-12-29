// Local, once-per-UTC-day progress for the home-page daily challenge.
export const DAILY_CHALLENGES = Object.freeze([
  { gameId: 'flappy', game: 'Flappy Bird', goal: 'Score 15 in a single run', target: 15, badge: 'Reflex' },
  { gameId: 'dino', game: 'Dino Run', goal: 'Beat 2,000 points', target: 2000, badge: 'Endurance' },
  { gameId: 'snake', game: 'Snake', goal: 'Reach a score of 20', target: 20, badge: 'Precision' },
  { gameId: 'pacman', game: 'Pac-Man', goal: 'Clear Stage 1 in Campaign', target: 1, badge: 'Arcade' },
  { gameId: 'tictactoe', game: 'Tic-Tac-Toe', goal: 'Win a game of Tic-Tac-Toe', target: 1, badge: 'Strategy' },
  { gameId: 'rps', game: 'Rock Paper Scissors', goal: 'Win a round against the CPU', target: 1, badge: 'Mind Games' },
])

const challengeIds = new Set(DAILY_CHALLENGES.map((challenge) => challenge.gameId))

function asDate(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date : new Date()
}

function progressStorageKey(gameId, at) {
  return `ah.daily.progress.${asDate(at).toISOString().slice(0, 10)}.${gameId}`
}

export function getTodaysChallenge(at = Date.now()) {
  const dayIndex = Math.floor(asDate(at).getTime() / 86_400_000)
  const index = ((dayIndex % DAILY_CHALLENGES.length) + DAILY_CHALLENGES.length) % DAILY_CHALLENGES.length
  return DAILY_CHALLENGES[index]
}

export function getDailyChallengeProgress(gameId, at = new Date()) {
  if (!challengeIds.has(String(gameId || ''))) return 0
  try {
    const value = Number(localStorage.getItem(progressStorageKey(gameId, at)))
    return Number.isFinite(value) ? Math.max(0, value) : 0
  } catch { return 0 }
}

export function recordDailyChallengeProgress(gameId, progress, at = new Date()) {
  const id = String(gameId || '')
  const numeric = Number(progress)
  if (!challengeIds.has(id) || !Number.isFinite(numeric)) return 0
  const value = Math.max(0, Math.floor(numeric))
  if (value <= 0) return 0

  const key = progressStorageKey(id, at)
  let current = 0
  try {
    const saved = Number(localStorage.getItem(key))
    current = Number.isFinite(saved) ? Math.max(0, saved) : 0
    if (value > current) localStorage.setItem(key, String(value))
  } catch { /* local progress is best-effort when browser storage is disabled */ }

  const next = Math.max(current, value)
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('ah:daily-progress', { detail: { gameId: id, value: next } }))
    }
  } catch { /* event delivery is best-effort outside a browser */ }
  return next
}
