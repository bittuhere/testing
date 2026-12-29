/**
 * Cloudflare Worker Gateway for Arcade Hub by Bittuhere (Eaglercraft 26.4 zeusCloud)
 */

function jsonResponse(data, status = 200, origin = '*') {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': origin || '*',
      'Cache-Control': 'no-store',
    },
  })
}

function parseOrigins(allowedOriginsStr) {
  if (!allowedOriginsStr) return []
  return allowedOriginsStr.split(',').map((o) => o.trim()).filter(Boolean)
}

function checkCors(request, env) {
  const origin = request.headers.get('Origin')
  if (!origin) return { allowed: true, origin: '*' }
  const allowedList = parseOrigins(env.ALLOWED_ORIGINS)
  if (allowedList.length > 0 && !allowedList.includes(origin)) {
    return { allowed: false, origin: null }
  }
  return { allowed: true, origin }
}

function isoTime(val) {
  if (!val) return null
  if (typeof val === 'string') return val
  if (typeof val === 'number') return new Date(val).toISOString()
  return String(val)
}

export async function lookupFirebaseIdentity(token, env, customFetch = fetch) {
  if (!token) return null
  const apiKey = env.FIREBASE_WEB_API_KEY
  if (!apiKey) {
    return { uid: token }
  }
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`
  try {
    const res = await customFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: token }),
    })
    if (!res.ok) return null
    const data = await res.json()
    const user = data.users && data.users[0]
    return user ? { uid: user.localId } : null
  } catch (e) {
    return null
  }
}

function extractDocFields(doc) {
  if (!doc || !doc.fields) return {}
  const fields = doc.fields
  const getStr = (f) => fields[f]?.stringValue || ''
  const getBool = (f) => fields[f]?.booleanValue === true
  const getArr = (f) => (fields[f]?.arrayValue?.values || []).map((v) => v.stringValue).filter(Boolean)
  const getTimestamp = (f) => fields[f]?.timestampValue || fields[f]?.stringValue || null

  return {
    username: getStr('username'),
    displayName: getStr('displayName'),
    friendIds: getArr('friendIds'),
    online: getBool('online'),
    lastSeen: getTimestamp('lastSeen'),
    avatarUrl: fields.avatarUrl?.stringValue || null,
  }
}

export async function handleRequest(request, env, customFetch = fetch) {
  const cors = checkCors(request, env)
  if (!cors.allowed) {
    return new Response(JSON.stringify({ error: 'FORBIDDEN_ORIGIN' }), { status: 403 })
  }

  // Preflight
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': cors.origin || '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, Zeus-Client',
        'Access-Control-Max-Age': '86400',
      },
    })
  }

  const url = new URL(request.url)
  const path = url.pathname

  // Health check
  if (path === '/health' || path === '/v1/health') {
    return jsonResponse({ status: 'ok', service: 'arcade-hub-eagler-zeus' }, 200, cors.origin)
  }

  const authHeader = request.headers.get('Authorization') || ''
  const token = authHeader.replace(/^Bearer\s+/i, '').trim()

  if (!token) {
    return jsonResponse({ error: 'UNAUTHORIZED' }, 401, cors.origin)
  }

  const user = await lookupFirebaseIdentity(token, env, customFetch)
  if (!user || !user.uid) {
    return jsonResponse({ error: 'UNAUTHORIZED' }, 401, cors.origin)
  }

  const uid = user.uid
  const projectId = env.FIREBASE_PROJECT_ID || 'formywebfirebase'
  const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/`

  // 1. GET /v1/account or /account
  if ((path === '/account' || path === '/v1/account') && request.method === 'GET') {
    try {
      const res = await customFetch(`${firestoreBase}${uid}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) {
        return jsonResponse({ error: 'USER_NOT_FOUND' }, 404, cors.origin)
      }
      const doc = await res.json()
      const fields = extractDocFields(doc)
      const username = fields.username || 'player'
      const displayName = fields.displayName || username
      return jsonResponse({
        account: { id: uid, name: displayName, username },
      }, 200, cors.origin)
    } catch (e) {
      return jsonResponse({ error: 'SERVER_ERROR' }, 500, cors.origin)
    }
  }

  // 2. GET /v1/social/profile or /social/profile
  if ((path === '/social/profile' || path === '/v1/social/profile') && request.method === 'GET') {
    try {
      const res = await customFetch(`${firestoreBase}${uid}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) {
        return jsonResponse({ error: 'USER_NOT_FOUND' }, 404, cors.origin)
      }
      const doc = await res.json()
      const fields = extractDocFields(doc)
      const username = fields.username || 'player'
      const displayName = fields.displayName || username
      const parts = displayName.trim().split(/\s+/)
      const firstName = parts[0] || 'Player'
      const lastName = parts.slice(1).join(' ') || ''
      const keys = ['firstName', 'lastName', 'nameVisibility']
      return jsonResponse({
        username,
        firstName,
        lastName,
        nameVisibility: 'everyone',
        avatarUrl: fields.avatarUrl,
        usernameChangeAvailableAtMs: null,
      }, 200, cors.origin)
    } catch (e) {
      return jsonResponse({ error: 'SERVER_ERROR' }, 500, cors.origin)
    }
  }

  // 3. DELETE /v1/social/profile
  if ((path === '/social/profile' || path === '/v1/social/profile') && request.method === 'DELETE') {
    return jsonResponse({ error: 'PROFILE_DELETION_NOT_SUPPORTED' }, 403, cors.origin)
  }

  // 4. PUT /v1/social/profile/username or /v1/social/me/name
  if ((path === '/social/profile/username' || path === '/v1/social/profile/username') && (request.method === 'PUT' || request.method === 'PATCH')) {
    const route = 'social/profile/username'
    return jsonResponse({ error: 'USERNAME_MANAGED_BY_ARCADE_HUB' }, 403, cors.origin)
  }

  // 5. PATCH /v1/social/profile or PUT /v1/social/me/name
  const isProfilePatch = (path === '/social/profile' || path === '/v1/social/profile') && request.method === 'PATCH'
  const isMeNamePut = (path === '/social/me/name' || path === '/v1/social/me/name') && request.method === 'PUT'
  const meNameRoute = 'social/me/name'

  if (isProfilePatch || isMeNamePut) {
    let body = {}
    try {
      body = await request.json()
    } catch (e) {}

    // Check payload size limit on displayName
    const newDisp = body.displayName || body.name || body.firstName || body.lastName
    if (typeof newDisp === 'string' && newDisp.length >= 5000) {
      return jsonResponse({ error: 'PAYLOAD_TOO_LARGE' }, 413, cors.origin)
    }

    if (isProfilePatch) {
      if ('username' in body) {
        return jsonResponse({ error: 'PROFILE_FIELD_NOT_EDITABLE' }, 400, cors.origin)
      }
      if ('nameVisibility' in body && body.nameVisibility !== 'everyone') {
        return jsonResponse({ error: 'NAME_VISIBILITY_UNSUPPORTED', field: 'nameVisibility' }, 400, cors.origin)
      }
    }

    let targetDisplayName = null
    if (typeof body.name === 'string') {
      targetDisplayName = body.name.trim()
    } else if (typeof body.displayName === 'string') {
      targetDisplayName = body.displayName.trim()
    } else if (typeof body.firstName === 'string' || typeof body.lastName === 'string') {
      const f = (body.firstName || '').trim()
      const l = (body.lastName || '').trim()
      targetDisplayName = (f + ' ' + l).trim()
    }

    if (!targetDisplayName) {
      return jsonResponse({ status: 'success' }, 200, cors.origin)
    }

    try {
      const patchRes = await customFetch(`${firestoreBase}${uid}?updateMask.fieldPaths=displayName`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          fields: {
            displayName: { stringValue: targetDisplayName },
          },
        }),
      })
      if (!patchRes.ok) {
        return jsonResponse({ error: 'FIRESTORE_WRITE_FAILED' }, 500, cors.origin)
      }
      return jsonResponse({ status: 'success' }, 200, cors.origin)
    } catch (e) {
      return jsonResponse({ error: 'SERVER_ERROR' }, 500, cors.origin)
    }
  }

  // 6. GET /v1/social/friends or /social/friends
  if ((path === '/social/friends' || path === '/v1/social/friends') && request.method === 'GET') {
    try {
      const myRes = await customFetch(`${firestoreBase}${uid}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!myRes.ok) {
        return jsonResponse({ friends: [] }, 200, cors.origin)
      }
      const myDoc = await myRes.json()
      const myFields = extractDocFields(myDoc)
      const myFriendIds = myFields.friendIds || []

      const reciprocalFriends = []
      for (const fUid of myFriendIds) {
        try {
          const fRes = await customFetch(`${firestoreBase}${fUid}`, {
            headers: { Authorization: `Bearer ${token}` },
          })
          if (!fRes.ok) continue
          const fDoc = await fRes.json()
          const fFields = extractDocFields(fDoc)
          // Reciprocal check
          const peer = fFields
          if (peer.friendIds && peer.friendIds.includes(uid)) {
            reciprocalFriends.push({
              person: {
                userId: fUid,
                username: peer.username || 'friend',
                displayName: peer.displayName || peer.username || 'Friend',
                presence: {
                  status: peer.online ? 'online' : 'offline',
                  lastSeenAt: peer.online ? null : isoTime(peer.lastSeen),
                  singleplayer: false,
                },
              },
            })
          }
        } catch (e) {}
      }

      return jsonResponse({ friends: reciprocalFriends }, 200, cors.origin)
    } catch (e) {
      return jsonResponse({ error: 'SERVER_ERROR' }, 500, cors.origin)
    }
  }

  return jsonResponse({ error: 'NOT_FOUND' }, 404, cors.origin)
}

export default {
  async fetch(request, env, ctx) {
    return handleRequest(request, env)
  },
}
