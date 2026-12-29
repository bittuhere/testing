const MAX_NATIVE_FRIENDS = 40
const JSON_HEADERS = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, private',
  'X-Content-Type-Options': 'nosniff',
})

function cleanOriginList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      try {
        const parsed = new URL(item)
        return parsed.origin === item.replace(/\/$/, '') ? parsed.origin : ''
      } catch { return '' }
    })
    .filter(Boolean)
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin')
  const headers = { Vary: 'Origin' }
  if (origin && cleanOriginList(env.ALLOWED_ORIGINS).includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin
    headers['Access-Control-Allow-Methods'] = 'GET, POST, PATCH, PUT, DELETE, OPTIONS'
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type, Zeus-Client'
    headers['Access-Control-Max-Age'] = '600'
  }
  return headers
}

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...extraHeaders },
  })
}

function failure(status, error, headers) {
  return jsonResponse({ error }, status, headers)
}

function bearerToken(request) {
  const match = String(request.headers.get('Authorization') || '').match(/^Bearer\s+([^\s]+)$/i)
  return match?.[1] || ''
}

function readString(fields, key, fallback = '') {
  const value = fields?.[key]
  return typeof value?.stringValue === 'string' ? value.stringValue : fallback
}

function readBoolean(fields, key) {
  return fields?.[key]?.booleanValue === true
}

function readFriendIds(fields) {
  const values = fields?.friendIds?.arrayValue?.values
  if (!Array.isArray(values)) return []
  return [...new Set(values
    .map((item) => item?.stringValue)
    .filter((value) => typeof value === 'string' && value && value.length <= 128 && !value.includes('/')))]
}

function readMillis(fields, key) {
  const value = fields?.[key]
  if (typeof value?.timestampValue === 'string') {
    const parsed = Date.parse(value.timestampValue)
    return Number.isFinite(parsed) ? parsed : null
  }
  const numeric = Number(value?.integerValue ?? value?.doubleValue)
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null
}

function isoTime(value) {
  return Number.isFinite(value) ? new Date(value).toISOString() : null
}

function parseProfile(document) {
  if (!document?.fields) return null
  const fields = document.fields
  return {
    username: readString(fields, 'username', 'player'),
    displayName: readString(fields, 'displayName', ''),
    friendIds: readFriendIds(fields),
    avatarColor: readString(fields, 'avatarColor', '#7CF35A'),
    online: readBoolean(fields, 'online'),
    lastSeen: readMillis(fields, 'lastSeen'),
    banned: readBoolean(fields, 'banned'),
  }
}

async function lookupFirebaseIdentity(idToken, env, fetcher) {
  if (!env.FIREBASE_WEB_API_KEY) throw new Error('firebase-auth-not-configured')
  const response = await fetcher(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_WEB_API_KEY)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    },
  )
  if (!response.ok) return null
  const payload = await response.json().catch(() => null)
  const user = payload?.users?.[0]
  if (!user?.localId || user.disabled === true) return null
  return { uid: String(user.localId) }
}

function projectId(env) {
  const id = String(env.FIREBASE_PROJECT_ID || '')
  return /^[a-z0-9][a-z0-9-]{3,62}$/i.test(id) ? id : ''
}

async function fetchProfile(uid, token, project, fetcher) {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(project)}/databases/(default)/documents/users/${encodeURIComponent(uid)}`
  const response = await fetcher(url, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error('firestore-profile-read-failed')
  return parseProfile(await response.json().catch(() => null))
}

function displayName(profile) {
  return cleanDisplayName(profile.displayName) || cleanDisplayName(profile.username) || 'Arcade Player'
}

function profilePayload(profile) {
  const parts = displayName(profile).trim().split(/\s+/).filter(Boolean)
  return {
    username: profile.username,
    firstName: parts[0] || profile.username,
    lastName: parts.slice(1).join(' ').slice(0, 24),
    nameVisibility: 'everyone',
    avatarUrl: null,
    usernameChangeAvailableAtMs: null,
  }
}

async function readJsonBody(request) {
  const maxBytes = 4096
  const contentLength = Number(request.headers.get('Content-Length') || 0)
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, status: 413, body: { error: 'PAYLOAD_TOO_LARGE' } }
  }
  const reader = request.body?.getReader()
  if (!reader) return { ok: false, status: 400, body: { error: 'BAD_REQUEST' } }
  const chunks = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) {
        await reader.cancel()
        return { ok: false, status: 413, body: { error: 'PAYLOAD_TOO_LARGE' } }
      }
      chunks.push(value)
    }
  } catch {
    return { ok: false, status: 400, body: { error: 'BAD_REQUEST' } }
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  } catch {
    return { ok: false, status: 400, body: { error: 'BAD_REQUEST' } }
  }
}

function cleanDisplayName(value) {
  return [...String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim()]
    .slice(0, 32)
    .join('')
}

async function writeDisplayName(uid, value, token, project, fetcher) {
  const nextName = cleanDisplayName(value)
  if ([...nextName].length < 2) return { status: 400, body: { error: 'NAME_TOO_SHORT', field: 'name' } }
  const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(project)}/databases/(default)/documents/users/${encodeURIComponent(uid)}?updateMask.fieldPaths=displayName`
  const response = await fetcher(endpoint, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields: { displayName: { stringValue: nextName } } }),
    cache: 'no-store',
  })
  if (!response.ok) return { status: 403, body: { error: 'PROFILE_UPDATE_DENIED' } }
  return { status: 200, body: { status: 'success' } }
}

async function updateNativeProfile(request, uid, profile, token, project, fetcher) {
  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed
  const body = parsed.value
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { status: 400, body: { error: 'BAD_REQUEST' } }
  }
  const keys = Object.keys(body)
  const allowed = new Set(['displayName', 'firstName', 'lastName', 'nameVisibility'])
  if (!keys.length || keys.some((key) => !allowed.has(key))) {
    return { status: 400, body: { error: 'PROFILE_FIELD_NOT_EDITABLE' } }
  }
  if (Object.hasOwn(body, 'nameVisibility') && body.nameVisibility !== 'everyone') {
    return { status: 400, body: { error: 'NAME_VISIBILITY_UNSUPPORTED', field: 'nameVisibility' } }
  }
  if (Object.hasOwn(body, 'displayName')) {
    if (keys.length !== 1 || typeof body.displayName !== 'string') {
      return { status: 400, body: { error: 'BAD_REQUEST' } }
    }
    return writeDisplayName(uid, body.displayName, token, project, fetcher)
  }
  if (['firstName', 'lastName'].some((key) => Object.hasOwn(body, key)
      && (typeof body[key] !== 'string' || [...body[key]].length > 32))) {
    return { status: 400, body: { error: 'BAD_REQUEST' } }
  }
  const current = profilePayload(profile)
  const firstName = Object.hasOwn(body, 'firstName') ? body.firstName : current.firstName
  const lastName = Object.hasOwn(body, 'lastName') ? body.lastName : current.lastName
  if (!Object.hasOwn(body, 'firstName') && !Object.hasOwn(body, 'lastName')) {
    return { status: 200, body: { status: 'success' } }
  }
  return writeDisplayName(uid, `${firstName} ${lastName}`.trim(), token, project, fetcher)
}

async function getNativeFriends(uid, ownProfile, token, project, fetcher) {
  const ids = ownProfile.friendIds.filter((friendUid) => friendUid !== uid).slice(0, MAX_NATIVE_FRIENDS)
  const peers = await Promise.all(ids.map(async (friendUid) => {
    try { return [friendUid, await fetchProfile(friendUid, token, project, fetcher)] }
    catch { return [friendUid, null] }
  }))
  const friends = []
  for (const [friendUid, peer] of peers) {
    if (!peer || peer.banned || !peer.friendIds.includes(uid)) continue
    friends.push({
      person: {
        userId: friendUid,
        username: peer.username,
        name: String(peer.displayName || peer.username).slice(0, 32),
        avatarUrl: null,
        hasProfile: true,
        presence: {
          status: peer.online ? 'online' : 'offline',
          lastSeenAt: peer.online ? null : isoTime(peer.lastSeen),
          server: null,
          singleplayer: false,
        },
      },
    })
  }
  return { friends, truncated: ownProfile.friendIds.length > MAX_NATIVE_FRIENDS }
}

export async function handleRequest(request, env = {}, fetcher = globalThis.fetch) {
  const url = new URL(request.url)
  const headers = corsHeaders(request, env)
  const origin = request.headers.get('Origin')
  if (origin && !headers['Access-Control-Allow-Origin']) {
    return failure(403, 'ORIGIN_NOT_ALLOWED', { Vary: 'Origin' })
  }
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers })
  }
  if (url.pathname === '/health' || url.pathname === '/v1/health') {
    return jsonResponse({ status: 'ok', service: 'arcade-hub-eagler-zeus' }, 200, headers)
  }

  const path = url.pathname.replace(/^\/v1\//, '').replace(/^\/+|\/+$/g, '')
  const routeMethods = {
    account: ['GET'],
    'social/profile': ['GET', 'PATCH', 'POST', 'DELETE'],
    'social/profile/username': ['PUT'],
    'social/me/name': ['PUT'],
    'social/profile/avatar': ['PUT', 'DELETE'],
    'social/me/avatar': ['PUT', 'DELETE'],
    'social/settings': ['PUT'],
    'social/presence': ['PUT'],
    'social/friends': ['GET'],
  }
  if (!Object.hasOwn(routeMethods, path)) return failure(404, 'NOT_FOUND', headers)
  if (!routeMethods[path].includes(request.method)) return failure(405, 'METHOD_NOT_ALLOWED', headers)

  const token = bearerToken(request)
  if (!token) return failure(401, 'UNAUTHORIZED', headers)
  const project = projectId(env)
  if (!project || !env.FIREBASE_WEB_API_KEY) return failure(503, 'WORKER_NOT_CONFIGURED', headers)

  try {
    const identity = await lookupFirebaseIdentity(token, env, fetcher)
    if (!identity) return failure(401, 'UNAUTHORIZED', headers)
    const ownProfile = await fetchProfile(identity.uid, token, project, fetcher)
    if (!ownProfile) return failure(404, 'PROFILE_NOT_FOUND', headers)
    if (ownProfile.banned) return failure(403, 'ACCOUNT_RESTRICTED', headers)

    if (path === 'account') {
      return jsonResponse({ account: { id: identity.uid, name: displayName(ownProfile), username: ownProfile.username } }, 200, headers)
    }
    if (path === 'social/profile' && request.method === 'PATCH') {
      const result = await updateNativeProfile(request, identity.uid, ownProfile, token, project, fetcher)
      return jsonResponse(result.body, result.status, headers)
    }
    if (path === 'social/me/name' && request.method === 'PUT') {
      const parsed = await readJsonBody(request)
      if (!parsed.ok) return jsonResponse(parsed.body, parsed.status, headers)
      const body = parsed.value
      if (!body || typeof body !== 'object' || Array.isArray(body)
        || Object.keys(body).length !== 1 || typeof body.name !== 'string') {
        return failure(400, 'BAD_REQUEST', headers)
      }
      const result = await writeDisplayName(identity.uid, body.name, token, project, fetcher)
      return jsonResponse(result.body, result.status, headers)
    }
    if (path === 'social/profile/username') return failure(403, 'USERNAME_MANAGED_BY_ARCADE_HUB', headers)
    if (path === 'social/profile' && request.method === 'GET') {
      return jsonResponse(profilePayload(ownProfile), 200, headers)
    }
    if (path === 'social/profile' && request.method === 'POST') {
      return failure(409, 'ARCADE_HUB_PROFILE_ALREADY_EXISTS', headers)
    }
    if (path === 'social/profile' && request.method === 'DELETE') {
      return failure(403, 'PROFILE_DELETION_NOT_SUPPORTED', headers)
    }
    if (path === 'social/profile/avatar' || path === 'social/me/avatar') {
      return failure(403, 'AVATAR_UPDATE_NOT_SUPPORTED', headers)
    }
    if (path === 'social/settings') return failure(403, 'NATIVE_SETTINGS_NOT_SUPPORTED', headers)
    if (path === 'social/presence') return failure(403, 'USE_ARCADE_HUB_PRESENCE', headers)
    const result = await getNativeFriends(identity.uid, ownProfile, token, project, fetcher)
    return jsonResponse(result, 200, headers)
  } catch (error) {
    if (error?.message === 'firebase-auth-not-configured') return failure(503, 'WORKER_NOT_CONFIGURED', headers)
    return failure(502, 'UPSTREAM_UNAVAILABLE', headers)
  }
}

export default {
  fetch(request, env) {
    return handleRequest(request, env)
  },
}
