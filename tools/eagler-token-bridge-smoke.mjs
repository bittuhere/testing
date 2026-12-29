import assert from 'node:assert/strict'
import { respondToEaglerTokenRequest } from '../src/utils/eagler-token-bridge.js'

const origin = 'https://bittuhere.github.io'

function fixture({ profileUid = 'uid-main', currentUser, firebaseConfigured = true, stillCurrent = true, tokenTimeoutMs = 12_000 } = {}) {
  const messages = []
  const frame = { contentWindow: { postMessage: (message, target) => messages.push({ message, target }) } }
  const event = {
    source: frame.contentWindow,
    origin,
    data: { type: 'arcade-hub:eagler-token-request', requestId: 'request-1', reason: 'start' },
  }
  return {
    frame,
    event,
    messages,
    respond: (nextEvent = event) => respondToEaglerTokenRequest(nextEvent, {
      frame,
      isCurrentFrame: () => typeof stillCurrent === 'function' ? stillCurrent() : stillCurrent,
      origin,
      getProfileUid: () => typeof profileUid === 'function' ? profileUid() : profileUid,
      getCurrentUser: () => typeof currentUser === 'function' ? currentUser() : currentUser,
      firebaseConfigured,
      tokenTimeoutMs,
    }),
  }
}

{
  let tokenCalls = 0
  const { event, respond, messages } = fixture({
    currentUser: { uid: 'uid-main', async getIdToken() { tokenCalls += 1; return 'fresh-firebase-id-token' } },
  })
  assert.equal(await respond({ ...event, origin: 'https://attacker.example' }), false)
  assert.equal(await respond({ ...event, source: {} }), false)
  assert.equal(await respond({ ...event, data: { ...event.data, requestId: '' } }), false)
  assert.equal(await respond({ ...event, data: { ...event.data, requestId: 'x'.repeat(101) } }), false)
  assert.equal(tokenCalls, 0, 'untrusted messages must not trigger a Firebase token read')
  assert.equal(messages.length, 0)
}

{
  const { respond, messages } = fixture({
    currentUser: { uid: 'uid-main', async getIdToken() { return 'fresh-firebase-id-token' } },
  })
  assert.equal(await respond(), true)
  assert.deepEqual(messages, [{
    message: { type: 'arcade-hub:eagler-token-response', requestId: 'request-1', token: 'fresh-firebase-id-token' },
    target: origin,
  }])
}

for (const options of [
  { profileUid: '', currentUser: { uid: 'uid-main', async getIdToken() { throw new Error('must not call') } } },
  { currentUser: { uid: 'someone-else', async getIdToken() { throw new Error('must not call') } } },
  { firebaseConfigured: false, currentUser: { uid: 'uid-main', async getIdToken() { throw new Error('must not call') } } },
  { currentUser: { uid: 'uid-main', async getIdToken() { throw new Error('refresh unavailable') } } },
]) {
  const { respond, messages } = fixture(options)
  assert.equal(await respond(), true)
  assert.equal(messages[0].message.token, null, 'missing or mismatched Firebase identity must fail closed')
}

{
  let releaseToken
  const pendingToken = new Promise((resolve) => { releaseToken = resolve })
  const { respond, messages } = fixture({
    currentUser: { uid: 'uid-main', getIdToken: () => pendingToken },
    tokenTimeoutMs: 5,
  })
  assert.equal(await respond(), true)
  assert.equal(messages[0].message.token, null, 'a delayed Firebase token must not outlive the child request deadline')
  releaseToken('late-token')
  await Promise.resolve()
  assert.equal(messages.length, 1, 'late token refresh completion must not trigger a second response')
}

{
  let currentUid = 'uid-main'
  let releaseToken
  const pendingToken = new Promise((resolve) => { releaseToken = resolve })
  const user = { uid: 'uid-main', getIdToken: () => pendingToken }
  const { respond, messages } = fixture({
    profileUid: () => currentUid,
    currentUser: () => currentUid === 'uid-main' ? user : { uid: currentUid, async getIdToken() { return 'new-user-token' } },
  })
  const result = respond()
  currentUid = 'uid-new'
  releaseToken('stale-user-token')
  assert.equal(await result, true)
  assert.equal(messages[0].message.token, null, 'a token must be discarded if the signed-in profile changes while it refreshes')
}

{
  let currentFrame = true
  let releaseToken
  const pendingToken = new Promise((resolve) => { releaseToken = resolve })
  const { respond, messages } = fixture({
    currentUser: { uid: 'uid-main', getIdToken: () => pendingToken },
    stillCurrent: () => currentFrame,
  })
  const result = respond()
  currentFrame = false
  releaseToken('fresh-firebase-id-token')
  assert.equal(await result, false)
  assert.equal(messages.length, 0, 'a removed/replaced iframe must not receive a token response')
}

console.log('Eagler token bridge smoke passed: same-origin/source checks, current Firebase UID, refresh timeout/failures, profile changes, and iframe replacement.')
