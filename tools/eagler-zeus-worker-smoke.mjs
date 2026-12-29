import assert from 'node:assert/strict'
import { handleRequest } from '../workers/eagler-zeus/src/index.js'

const appOrigin = 'https://bittuhere.github.io'
const env = {
  FIREBASE_PROJECT_ID: 'formywebfirebase',
  FIREBASE_WEB_API_KEY: 'public-test-key',
  ALLOWED_ORIGINS: `${appOrigin},http://localhost:5173`,
}
const identityUrl = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=public-test-key'
const firestoreBase = 'https://firestore.googleapis.com/v1/projects/formywebfirebase/databases/(default)/documents/users/'
const profiles = {
  'uid-main': {
    fields: {
      username: { stringValue: 'main_player' },
      displayName: { stringValue: 'Main Player' },
      friendIds: { arrayValue: { values: [
        { stringValue: 'uid-mutual' },
        { stringValue: 'uid-offline' },
        { stringValue: 'uid-one-way' },
      ] } },
      online: { booleanValue: true },
    },
  },
  'uid-mutual': {
    fields: {
      username: { stringValue: 'mutual_friend' },
      displayName: { stringValue: 'Mutual Friend' },
      friendIds: { arrayValue: { values: [{ stringValue: 'uid-main' }] } },
      online: { booleanValue: true },
    },
  },
  'uid-offline': {
    fields: {
      username: { stringValue: 'offline_friend' },
      displayName: { stringValue: 'Offline Friend' },
      friendIds: { arrayValue: { values: [{ stringValue: 'uid-main' }] } },
      online: { booleanValue: false },
      lastSeen: { timestampValue: '2026-11-12T09:10:11.000Z' },
    },
  },
  'uid-one-way': {
    fields: {
      username: { stringValue: 'not_mutual' },
      friendIds: { arrayValue: { values: [] } },
    },
  },
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
function makeFetcher({ invalidToken = false } = {}) {
  const calls = []
  const fetcher = async (url, options = {}) => {
    calls.push({ url: String(url), options })
    if (String(url) === identityUrl) {
      const payload = JSON.parse(options.body || '{}')
      if (payload.idToken !== 'good-token' || invalidToken) return json({ error: 'invalid' }, 400)
      return json({ users: [{ localId: 'uid-main' }] })
    }
    if (String(url).startsWith(firestoreBase)) {
      const uid = decodeURIComponent(String(url).slice(firestoreBase.length).split('?')[0])
      if (options.method === 'PATCH') return json({ name: `${firestoreBase}${uid}` })
      return profiles[uid] ? json(profiles[uid]) : json({ error: 'not found' }, 404)
    }
    throw new Error(`Unexpected fetch: ${url}`)
  }
  return { fetcher, calls }
}
function request(path, { method = 'GET', origin = appOrigin, token = 'good-token', body } = {}) {
  return new Request(`https://worker.example${path}`, {
    method,
    headers: {
      ...(origin ? { Origin: origin } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
}

{
  const { fetcher, calls } = makeFetcher()
  const response = await handleRequest(request('/v1/account'), env, fetcher)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), appOrigin)
  assert.deepEqual(await response.json(), {
    account: { id: 'uid-main', name: 'Main Player', username: 'main_player' },
  })
  const firestore = calls.find((call) => call.url.startsWith(firestoreBase))
  assert.equal(firestore.options.headers.Authorization, 'Bearer good-token')
}

{
  const { fetcher } = makeFetcher()
  const response = await handleRequest(request('/v1/social/profile'), env, fetcher)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), {
    username: 'main_player',
    firstName: 'Main',
    lastName: 'Player',
    nameVisibility: 'everyone',
    avatarUrl: null,
    usernameChangeAvailableAtMs: null,
  })
}

{
  const { fetcher } = makeFetcher()
  const response = await handleRequest(request('/v1/social/friends'), env, fetcher)
  assert.equal(response.status, 200)
  const data = await response.json()
  assert.equal(data.friends.length, 2, 'the one-way friend must be excluded')
  const mutual = data.friends.find((friend) => friend.person.userId === 'uid-mutual')
  assert.equal(mutual.person.username, 'mutual_friend')
  assert.equal(mutual.person.presence.status, 'online')
  assert.equal(mutual.person.presence.singleplayer, false)
  const offline = data.friends.find((friend) => friend.person.userId === 'uid-offline')
  assert.equal(offline.person.presence.status, 'offline')
  assert.equal(offline.person.presence.lastSeenAt, '2026-11-12T09:10:11.000Z')
  assert.equal(Object.hasOwn(offline.person.presence, 'lastSeenMs'), false, '26.4 consumes lastSeenAt, not the stale lastSeenMs sample field')
}

{
  const { fetcher, calls } = makeFetcher()
  const response = await handleRequest(request('/v1/social/profile', {
    method: 'PATCH', body: { displayName: '  New Name  ' },
  }), env, fetcher)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { status: 'success' })
  const patch = calls.find((call) => call.options.method === 'PATCH')
  assert.ok(patch.url.endsWith('?updateMask.fieldPaths=displayName'))
  assert.equal(patch.options.headers.Authorization, 'Bearer good-token', 'the owner Firebase ID token must authorize the Firestore write')
  assert.deepEqual(JSON.parse(patch.options.body), { fields: { displayName: { stringValue: 'New Name' } } })
}

{
  const { fetcher, calls } = makeFetcher()
  const response = await handleRequest(request('/v1/social/profile', {
    method: 'PATCH', body: { firstName: '  New  ', lastName: 'Player', nameVisibility: 'everyone' },
  }), env, fetcher)
  assert.equal(response.status, 200)
  const patch = calls.find((call) => call.options.method === 'PATCH')
  assert.equal(patch.options.headers.Authorization, 'Bearer good-token')
  assert.deepEqual(JSON.parse(patch.options.body), { fields: { displayName: { stringValue: 'New Player' } } })
}

{
  const { fetcher, calls } = makeFetcher()
  const response = await handleRequest(request('/v1/social/me/name', {
    method: 'PUT', body: { name: '  In-game Name  ' },
  }), env, fetcher)
  assert.equal(response.status, 200)
  const patch = calls.find((call) => call.options.method === 'PATCH')
  assert.equal(patch.options.headers.Authorization, 'Bearer good-token')
  assert.deepEqual(JSON.parse(patch.options.body), { fields: { displayName: { stringValue: 'In-game Name' } } })
}

{
  const { fetcher, calls } = makeFetcher()
  const response = await handleRequest(request('/v1/social/profile', {
    method: 'PATCH', body: { displayName: 'x'.repeat(5000) },
  }), env, fetcher)
  assert.equal(response.status, 413)
  assert.deepEqual(await response.json(), { error: 'PAYLOAD_TOO_LARGE' })
  assert.equal(calls.some((call) => call.options.method === 'PATCH'), false)
}

for (const [path, method, body, expected] of [
  ['/v1/social/profile', 'PATCH', { username: 'renamed' }, 'PROFILE_FIELD_NOT_EDITABLE'],
  ['/v1/social/profile', 'PATCH', { firstName: 'New', nameVisibility: 'friends' }, 'NAME_VISIBILITY_UNSUPPORTED'],
  ['/v1/social/profile/username', 'PUT', { username: 'renamed' }, 'USERNAME_MANAGED_BY_ARCADE_HUB'],
  ['/v1/social/profile', 'DELETE', undefined, 'PROFILE_DELETION_NOT_SUPPORTED'],
]) {
  const { fetcher, calls } = makeFetcher()
  const response = await handleRequest(request(path, { method, body }), env, fetcher)
  assert.equal(response.status, path.endsWith('/username') || method === 'DELETE' ? 403 : 400)
  assert.deepEqual(await response.json(), { error: expected, ...(expected === 'NAME_VISIBILITY_UNSUPPORTED' ? { field: 'nameVisibility' } : {}) })
  assert.equal(calls.some((call) => call.options.method === 'PATCH'), false, 'rejected profile operations must not write to Firestore')
}

{
  const { fetcher, calls } = makeFetcher()
  const response = await handleRequest(request('/v1/account', { origin: 'https://attacker.example' }), env, fetcher)
  assert.equal(response.status, 403)
  assert.equal(calls.length, 0)
}

{
  const { fetcher, calls } = makeFetcher()
  const response = await handleRequest(request('/v1/account', { token: '' }), env, fetcher)
  assert.equal(response.status, 401)
  assert.equal(calls.length, 0)
}

{
  const { fetcher } = makeFetcher({ invalidToken: true })
  const response = await handleRequest(request('/v1/account'), env, fetcher)
  assert.equal(response.status, 401)
  assert.deepEqual(await response.json(), { error: 'UNAUTHORIZED' })
}

{
  const { fetcher } = makeFetcher()
  const response = await handleRequest(new Request('https://worker.example/health'), env, fetcher)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { status: 'ok', service: 'arcade-hub-eagler-zeus' })
}

console.log('Eagler Zeus Worker smoke passed: Firebase token verification, CORS, 26.4 account/profile/friend payloads, reciprocal presence, safe name mapping, blocked account mutations, and health.')
