// Arcade Hub ranked Pac-Man board taxonomy. Cosmetic themes do not split the
// boards; only mode and fixed gameplay difficulty do.
export const PACMAN_MODES = [
  { id: 'campaign', label: 'Campaign' },
  { id: 'endless', label: 'Endless' },
]

export const PACMAN_DIFFICULTIES = [
  { id: 'easy', label: 'Easy' },
  { id: 'normal', label: 'Normal' },
  { id: 'hard', label: 'Hard' },
  { id: 'hardcore', label: 'Hardcore' },
]

export const PACMAN_LEGACY_BOARD_ID = 'pacman'

export const PACMAN_LEADERBOARDS = PACMAN_MODES.flatMap((mode) =>
  PACMAN_DIFFICULTIES.map((difficulty) => ({
    id: `pacman-${mode.id}-${difficulty.id}`,
    gameId: 'pacman',
    mode: mode.id,
    difficulty: difficulty.id,
    modeLabel: mode.label,
    difficultyLabel: difficulty.label,
    label: `${mode.label} · ${difficulty.label}`,
    rankedRules: `${mode.label} · ${difficulty.label} · start at Stage 1 · no revive`,
  })),
)

export function pacmanLeaderboardId(mode, difficulty) {
  if (!PACMAN_MODES.some((item) => item.id === mode)) return null
  if (!PACMAN_DIFFICULTIES.some((item) => item.id === difficulty)) return null
  return `pacman-${mode}-${difficulty}`
}

export function pacmanLeaderboardLabel(mode, difficulty) {
  const board = PACMAN_LEADERBOARDS.find((item) => item.mode === mode && item.difficulty === difficulty)
  return board?.label || 'Practice run'
}

export function isPacmanLeaderboardId(id) {
  return PACMAN_LEADERBOARDS.some((board) => board.id === id)
}
