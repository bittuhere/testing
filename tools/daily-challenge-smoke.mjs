import assert from 'node:assert/strict'
import { getGame } from '../src/data/games.js'

const values = new Map()
const windowTarget = new EventTarget()
globalThis.window = windowTarget
globalThis.localStorage = {
  getItem(key) { return values.get(String(key)) ?? null },
  setItem(key, value) { values.set(String(key), String(value)) },
  removeItem(key) { values.delete(String(key)) },
}
globalThis.CustomEvent ||= class CustomEvent extends Event {
  constructor(type, options = {}) { super(type); this.detail = options.detail }
}

const { DAILY_CHALLENGES, getDailyChallengeProgress, getTodaysChallenge, recordDailyChallengeProgress } = await import('../src/services/daily-challenge.js')

assert.equal(DAILY_CHALLENGES.length, 6)
for (const challenge of DAILY_CHALLENGES) {
  assert.ok(getGame(challenge.gameId), `daily challenge ${challenge.gameId} must match a registered game route`)
}
assert.equal(DAILY_CHALLENGES.some((challenge) => challenge.gameId === 'ttt'), false, 'Tic-Tac-Toe uses the canonical route id')
assert.equal(DAILY_CHALLENGES.find((challenge) => challenge.gameId === 'rps')?.goal, 'Win a round against the CPU')
const rotationStart = new Date('2026-11-13T00:00:00.000Z')
const rotation = Array.from({ length: 6 }, (_, offset) => getTodaysChallenge(rotationStart.getTime() + offset * 86_400_000).gameId)
assert.equal(new Set(rotation).size, 6, 'the UTC rotation must visit each challenge once per six-day cycle')
assert.equal(getTodaysChallenge(rotationStart.getTime() + 6 * 86_400_000).gameId, rotation[0], 'the rotation repeats after six days')

const day = new Date('2026-11-13T23:59:59.000Z')
const events = []
window.addEventListener('ah:daily-progress', (event) => events.push(event.detail))
assert.equal(getDailyChallengeProgress('flappy', day), 0)
assert.equal(recordDailyChallengeProgress('flappy', 15, day), 15)
assert.equal(recordDailyChallengeProgress('flappy', 9, day), 15, 'a lower later score cannot reduce best-run progress')
assert.equal(getDailyChallengeProgress('flappy', day), 15)
assert.equal(getDailyChallengeProgress('flappy', new Date('2026-11-14T00:00:00.000Z')), 0, 'progress resets at the UTC day boundary')
assert.equal(recordDailyChallengeProgress('rps', 1, day), 1)
assert.equal(recordDailyChallengeProgress('unknown', 100, day), 0, 'unknown game ids are ignored')
assert.equal(recordDailyChallengeProgress('rps', Infinity, day), 0, 'non-finite values are ignored')
assert.deepEqual(events, [
  { gameId: 'flappy', value: 15 },
  { gameId: 'flappy', value: 15 },
  { gameId: 'rps', value: 1 },
])

console.log('Daily-challenge smoke passed: registered route IDs, event goals, best-score progress, UTC reset, and progress notifications.')
