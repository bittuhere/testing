// Arcade Hub achievement registry. All rules read the same persisted bests,
// ranked-run counts, Pac-Man category metadata, friendships and current board ranks
// that the profile displays. Score tiers are intentionally game-specific.
import {
  Feather, Bird, Wind, Zap, Crown, Ghost, CircleDot, Sparkles, Gem, Apple, Bug,
  Footprints, Rabbit, Sun, Moon, Rocket, Award, Gamepad2, Flame, Target, Users, Medal,
  Trophy, Star, Compass, Flag, ShieldCheck, Layers,
} from 'lucide-react'

export const TIERS = [
  { id: 'common', label: 'Common', color: '#A8B0BC', order: 1 },
  { id: 'uncommon', label: 'Uncommon', color: '#00E0A4', order: 2 },
  { id: 'rare', label: 'Rare', color: '#3BD6FF', order: 3 },
  { id: 'legendary', label: 'Legendary', color: '#FFB400', order: 4 },
  { id: 'grandmaster', label: 'Grandmaster', color: '#FF4D8D', order: 5 },
]
export const TIER_MAP = Object.fromEntries(TIERS.map((tier) => [tier.id, tier]))

const formatNumber = (value) => Math.floor(Number(value) || 0).toLocaleString()
const metricAchievement = ({
  id, group = 'career', name, desc, tier, icon, target, read, test, progressLabel,
}) => {
  const current = (ctx) => Math.max(0, Number(read(ctx)) || 0)
  return {
    id, group, kind: 'metric', name, desc, tier, icon, target,
    test: test || ((ctx) => current(ctx) >= target),
    progress: (ctx) => Math.min(1, current(ctx) / target),
    progressLabel: progressLabel || ((ctx) => `${formatNumber(Math.min(current(ctx), target))} / ${formatNumber(target)}`),
  }
}

const scoreAchievement = (game, gameName, target, name, tier, icon, desc) => metricAchievement({
  id: `${game}-${target}`,
  group: game,
  kind: 'score',
  name,
  tier,
  icon,
  target,
  read: (ctx) => ctx.bests[game]?.best,
  desc: desc || `Set a personal best of ${formatNumber(target)} in ${gameName}.`,
  progressLabel: (ctx) => `${formatNumber(Math.min(Number(ctx.bests[game]?.best) || 0, target))} / ${formatNumber(target)} best`,
})

const gameCount = (ctx) => ['flappy', 'pacman', 'snake', 'dino']
  .filter((id) => Number(ctx.bests[id]?.best) > 0).length
const bestRank = (ctx) => {
  const ranks = Object.entries(ctx.topRanks || {})
    .filter(([board]) => board !== 'pacman')
    .map(([, rank]) => Number(rank))
    .filter((rank) => Number.isFinite(rank) && rank > 0)
  return ranks.length ? Math.min(...ranks) : null
}
const countedRanks = (ctx, maxRank) => new Set(Object.entries(ctx.topRanks || {})
  .filter(([board, rank]) => board !== 'pacman' && Number(rank) <= maxRank)
  .map(([board]) => board)).size
const pacmanRecords = (ctx) => Array.isArray(ctx.pacmanRecords) ? ctx.pacmanRecords : []

export const ACHIEVEMENTS = [
  // Flappy Bird best-score milestones: each point is a clean pipe passed.
  scoreAchievement('flappy', 'Flappy Bird', 10, 'First Flight', 'common', Feather),
  scoreAchievement('flappy', 'Flappy Bird', 30, 'Pipe Whisperer', 'uncommon', Bird),
  scoreAchievement('flappy', 'Flappy Bird', 60, 'Ace of the Alley', 'rare', Wind, 'Reach a 60-pipe personal best. Alley-oop, every time.'),
  scoreAchievement('flappy', 'Flappy Bird', 100, 'Century Flap', 'legendary', Zap),
  scoreAchievement('flappy', 'Flappy Bird', 150, 'Grandmaster of Gravity', 'grandmaster', Crown),

  // Pac-Man scores are compared across the player's ranked mode/difficulty boards.
  scoreAchievement('pacman', 'Pac-Man', 2000, 'First Chomp', 'common', Ghost),
  scoreAchievement('pacman', 'Pac-Man', 5000, 'Ghost Haunter', 'uncommon', CircleDot, 'Reach 5,000 in a ranked Pac-Man category.'),
  scoreAchievement('pacman', 'Pac-Man', 10000, 'Maze Master', 'rare', Sparkles, 'Reach 10,000 — the maze patterns are second nature.'),
  scoreAchievement('pacman', 'Pac-Man', 20000, 'Dot Devourer', 'legendary', Gem),
  scoreAchievement('pacman', 'Pac-Man', 35000, 'The Yellow Legend', 'grandmaster', Rocket, 'Reach 35,000 across the ranked Pac-Man boards.'),

  // Snake's score is persisted as the ranked personal best.
  scoreAchievement('snake', 'Snake', 100, 'First Bite', 'common', Apple),
  scoreAchievement('snake', 'Snake', 250, 'Shedding Skin', 'uncommon', Bug),
  scoreAchievement('snake', 'Snake', 500, "Serpent's Grace", 'rare', Zap),
  scoreAchievement('snake', 'Snake', 800, 'Coil Conductor', 'legendary', Flame),
  scoreAchievement('snake', 'Snake', 1200, 'Ouroboros Ascendant', 'grandmaster', Trophy),

  // Dino Run awards use its submitted in-game score, not elapsed time or a canvas estimate.
  scoreAchievement('dino', 'Dino Run', 100, 'Warm-Up Jog', 'common', Footprints),
  scoreAchievement('dino', 'Dino Run', 250, 'Cactus Dodger', 'uncommon', Rabbit),
  scoreAchievement('dino', 'Dino Run', 500, 'Marathon Sprinter', 'rare', Sun, 'Reach a 500-point Dino Run personal best.'),
  scoreAchievement('dino', 'Dino Run', 1000, 'Edge of the Abyss', 'legendary', Moon),
  scoreAchievement('dino', 'Dino Run', 2000, 'Legend of the Desert', 'grandmaster', Rocket),

  // Career achievements use saved ranked-run state, not visits or unranked practice rounds.
  { id: 'meta-first-steps', group: 'career', kind: 'milestone', name: 'First Steps', desc: 'Create an Arcade Hub account.', tier: 'common', icon: Award, test: () => true, progress: () => 1, progressLabel: () => 'Unlocked' },
  metricAchievement({ id: 'meta-first-record', name: 'First Record', desc: 'Set a positive personal best on a ranked board.', tier: 'common', icon: Trophy, target: 1, read: (ctx) => gameCount(ctx) > 0 ? 1 : 0, progressLabel: (ctx) => gameCount(ctx) ? 'Record saved' : 'Play a ranked run' }),
  metricAchievement({ id: 'meta-warmup', name: 'Warm-Up Complete', desc: 'Record 5 ranked game runs.', tier: 'common', icon: Gamepad2, target: 5, read: (ctx) => ctx.stats.totalPlays }),
  metricAchievement({ id: 'meta-regular', name: 'Cabinet Regular', desc: 'Record 25 ranked game runs.', tier: 'uncommon', icon: Flame, target: 25, read: (ctx) => ctx.stats.totalPlays }),
  metricAchievement({ id: 'meta-marathon', name: 'Arcade Mainstay', desc: 'Record 100 ranked game runs.', tier: 'rare', icon: Star, target: 100, read: (ctx) => ctx.stats.totalPlays }),
  metricAchievement({
    id: 'meta-sharpshooter', name: 'Sharpshooter', desc: 'Play the same ranked game 5 times.', tier: 'uncommon', icon: Target, target: 5,
    read: (ctx) => Math.max(0, ...Object.values(ctx.bests || {}).map((best) => Number(best?.plays) || 0)),
    progressLabel: (ctx) => `${formatNumber(Math.min(Math.max(0, ...Object.values(ctx.bests || {}).map((best) => Number(best?.plays) || 0)), 5))} / 5 in one game`,
  }),
  metricAchievement({ id: 'meta-all-cabinets', name: 'Four-Cabinet Tour', desc: 'Post a positive ranked best in Flappy Bird, Pac-Man, Snake and Dino Run.', tier: 'rare', icon: Layers, target: 4, read: gameCount, progressLabel: (ctx) => `${gameCount(ctx)} / 4 games recorded` }),
  metricAchievement({ id: 'meta-first-friend', name: 'Player Two', desc: 'Add your first friend.', tier: 'common', icon: Users, target: 1, read: (ctx) => ctx.stats.friendCount }),
  metricAchievement({ id: 'meta-people', name: 'People Person', desc: 'Have 3 current friends.', tier: 'uncommon', icon: Users, target: 3, read: (ctx) => ctx.stats.friendCount }),
  metricAchievement({ id: 'meta-squad', name: 'Full Party', desc: 'Have 5 current friends.', tier: 'rare', icon: ShieldCheck, target: 5, read: (ctx) => ctx.stats.friendCount }),
  metricAchievement({
    id: 'meta-top10', name: 'Top 10 Material', desc: 'Reach the top 10 on any current leaderboard.', tier: 'legendary', icon: Medal, target: 10,
    read: (ctx) => { const rank = bestRank(ctx); return rank ? Math.max(0, 11 - rank) : 0 },
    test: (ctx) => bestRank(ctx) !== null && bestRank(ctx) <= 10,
    progressLabel: (ctx) => bestRank(ctx) ? `Best current rank: #${bestRank(ctx)}` : 'No current top-10 placement',
  }),
  metricAchievement({
    id: 'meta-podium', name: 'Podium Contender', desc: 'Place in the top 3 on any current leaderboard.', tier: 'legendary', icon: Medal, target: 3,
    read: (ctx) => { const rank = bestRank(ctx); return rank ? Math.max(0, 4 - rank) : 0 },
    test: (ctx) => bestRank(ctx) !== null && bestRank(ctx) <= 3,
    progressLabel: (ctx) => bestRank(ctx) ? `Best current rank: #${bestRank(ctx)}` : 'No current podium placement',
  }),
  metricAchievement({ id: 'meta-top3-three-boards', name: 'Triple Podium', desc: 'Hold a top-3 place on three different games or categories.', tier: 'grandmaster', icon: Crown, target: 3, read: (ctx) => countedRanks(ctx, 3), progressLabel: (ctx) => `${countedRanks(ctx, 3)} / 3 boards on the podium` }),
  { id: 'meta-king', group: 'career', kind: 'milestone', name: 'Undisputed King', desc: 'Hold the current #1 place on any leaderboard.', tier: 'grandmaster', icon: Crown, test: (ctx) => bestRank(ctx) === 1, progress: (ctx) => bestRank(ctx) === 1 ? 1 : 0, progressLabel: (ctx) => bestRank(ctx) ? `Best current rank: #${bestRank(ctx)}` : 'No current leaderboard rank' },

  // These read persistent Pac-Man category progress. Per-run level and campaign
  // clear metadata is accumulated even when a later run does not beat the best.
  metricAchievement({
    id: 'pacman-campaign-clear', group: 'pacman', name: 'Campaign Clear', desc: 'Clear a ranked Pac-Man campaign.', tier: 'legendary', icon: Flag, target: 1,
    read: (ctx) => pacmanRecords(ctx).reduce((sum, record) => sum + (Number(record.campaignClears) || 0), 0),
    progressLabel: (ctx) => pacmanRecords(ctx).some((record) => Number(record.campaignClears) > 0) ? 'Campaign completed' : 'Clear a campaign board',
  }),
  metricAchievement({
    id: 'pacman-endless-five', group: 'pacman', name: 'Endless Explorer', desc: 'Reach Stage 5 in a ranked Pac-Man Endless run.', tier: 'rare', icon: Compass, target: 5,
    read: (ctx) => Math.max(0, ...pacmanRecords(ctx).filter((record) => record.mode === 'endless').map((record) => Number(record.maxLevelReached ?? record.levelReached) || 0)),
    progressLabel: (ctx) => `${Math.min(5, Math.max(0, ...pacmanRecords(ctx).filter((record) => record.mode === 'endless').map((record) => Number(record.maxLevelReached ?? record.levelReached) || 0)))} / 5 stages`,
  }),
  metricAchievement({
    id: 'pacman-hardcore-run', group: 'pacman', name: 'Hardcore Chomper', desc: 'Set a ranked Pac-Man best on Hardcore difficulty.', tier: 'uncommon', icon: Ghost, target: 1,
    read: (ctx) => pacmanRecords(ctx).some((record) => record.difficulty === 'hardcore' && Number(record.best) > 0) ? 1 : 0,
    progressLabel: (ctx) => pacmanRecords(ctx).some((record) => record.difficulty === 'hardcore' && Number(record.best) > 0) ? 'Hardcore best saved' : 'Post a Hardcore best',
  }),
]

export const TIER_COUNTS = ACHIEVEMENTS.reduce((counts, achievement) => {
  counts[achievement.tier] = (counts[achievement.tier] || 0) + 1
  return counts
}, {})
