import assert from 'node:assert/strict'
import { inspectEaglerReadiness } from '../src/utils/eagler-readiness.js'

function document({ ready = false, title = 'Loading Eaglercraft 26.4', status = 'Starting the game engine', stage = true } = {}) {
  const nodes = new Map([
    ['ef-stage', stage ? { dataset: { efReady: ready ? 'true' : 'false' } } : null],
    ['ef-status-title', { textContent: title }],
    ['ef-status-sub', { textContent: status }],
  ])
  return { getElementById: (id) => nodes.get(id) || null }
}

assert.deepEqual(inspectEaglerReadiness(null), { state: 'frame-error', status: '' })
assert.deepEqual(inspectEaglerReadiness(document({ stage: false })), { state: 'frame-error', status: '' })
assert.deepEqual(inspectEaglerReadiness(document()), { state: 'loading', status: 'Starting the game engine' })
assert.deepEqual(inspectEaglerReadiness(document({ ready: true })), { state: 'ready', status: 'Starting the game engine' })
assert.deepEqual(inspectEaglerReadiness(document({ title: 'COULD NOT START GAME', status: 'WebGL unavailable' })), {
  state: 'error', status: 'WebGL unavailable',
})
assert.deepEqual(inspectEaglerReadiness(document({ title: 'Textures and sounds are missing', status: 'Reload the page' })), {
  state: 'error', status: 'Reload the page',
})

console.log('Eagler readiness smoke passed: stage existence, explicit 26.4 ready marker, boot status, and startup failures.')
