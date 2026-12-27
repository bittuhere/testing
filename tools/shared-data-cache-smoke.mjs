import assert from 'node:assert/strict'
import { BoundedFreshCache, sanitizeProfileForSharedCache, SHARED_DATA_CACHE_MAX_BYTES, SHARED_DATA_CACHE_TTL_MS } from '../src/services/shared-data-cache.js'

assert.equal(SHARED_DATA_CACHE_MAX_BYTES, 7 * 1024 * 1024)
assert.equal(SHARED_DATA_CACHE_TTL_MS, 6_000)
const sanitizedProfile = sanitizeProfileForSharedCache({
  uid: 'player-1', username: 'arcade', email: 'private@example.com', password: 'never-cache',
  online: true, lastSeen: 123, fcmTokens: ['private-token'],
  push_preferences: { mutedDirectMessageSenders: ['player-2'] },
  stats: { plays: 4 }, nested: { pushToken: 'private-token', label: 'public' },
  operatorDashboard: { players: 999 },
})
assert.deepEqual(sanitizedProfile, {
  uid: 'player-1', username: 'arcade', stats: { plays: 4 }, nested: { label: 'public' },
}, 'cached profiles omit PII, credentials, push, presence, and operator datasets at any depth')
let time = 10_000
const cache = new BoundedFreshCache({ maxBytes: 256, ttlMs: 6_000, now: () => time })
let loads = 0
const loader = async () => { loads += 1; return { uid: 'player-1', username: 'arcade', fields: ['profile'] } }

const [first, concurrent] = await Promise.all([
  cache.getOrLoad('profile:player-1', loader),
  cache.getOrLoad('profile:player-1', loader),
])
assert.deepEqual(first, concurrent)
assert.equal(loads, 1, 'concurrent profile requests share one fetch')
first.username = 'mutated'
assert.equal(concurrent.username, 'arcade', 'concurrent callers receive isolated JSON clones')
assert.equal(cache.get('profile:player-1').username, 'arcade', 'cached values are returned as isolated JSON clones')
assert.deepEqual(cache.stats().entries, 1)

time += 5_999
assert.equal(cache.get('profile:player-1').username, 'arcade', 'entry stays fresh through the six-second window')
time += 1
assert.equal(cache.get('profile:player-1'), undefined, 'entry expires at six seconds')
await cache.getOrLoad('profile:player-1', loader)
assert.equal(loads, 2, 'the first request after expiration refreshes data')

cache.set('large-a', 'a'.repeat(120))
cache.set('large-b', 'b'.repeat(120))
assert.ok(cache.stats().bytes <= 256, 'cache remains at or below its configured byte ceiling')
assert.equal(cache.get('profile:player-1'), undefined, 'least-recently-used entries are evicted to respect the byte limit')
assert.equal(cache.set('too-large', 'x'.repeat(512)), false, 'a single oversize object is not cached')
assert.ok(cache.stats().bytes <= 256)

console.log('Shared data cache smoke passed: 7 MiB/six-second policy, request deduplication, isolated values, expiry refresh, LRU eviction, and oversized-entry rejection.')
