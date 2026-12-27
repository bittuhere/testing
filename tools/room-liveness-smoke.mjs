import assert from 'node:assert/strict'
import { createRoomLivenessProbeManager } from '../src/services/room-liveness.js'

let resolveResponse
let calls = 0
const fetchImpl = async () => {
  calls += 1
  return new Promise((resolve) => { resolveResponse = resolve })
}
const manager = createRoomLivenessProbeManager({ fetchImpl, timeoutMs: 1000 })
const state = {}
const setState = (update) => Object.assign(state, typeof update === 'function' ? update(state) : update)

manager.probe(['ROOM42'], state, setState, 'https://socket.example')
await new Promise((resolve) => setImmediate(resolve))
assert.equal(state.ROOM42, 'checking', 'a new room is shown as checking')
assert.equal(calls, 1, 'the first render starts one request')

// Simulate notification read-receipt state changing cards while the room probe
// is still pending. A replacement effect must reuse—not cancel—the active call.
manager.probe(['ROOM42'], { ...state }, setState, 'https://socket.example')
assert.equal(calls, 1, 'a rerender for the same room does not start or cancel another request')

resolveResponse({ json: async () => ({ exists: true }) })
await new Promise((resolve) => setImmediate(resolve))
assert.equal(state.ROOM42, true, 'the original in-flight response resolves the spinner')
assert.equal(manager.inFlight.size, 0, 'settled probes are removed from the in-flight registry')
manager.dispose()

console.log('Room-liveness smoke passed: a rerender during a pending room check keeps the probe alive and resolves the checking state.')
