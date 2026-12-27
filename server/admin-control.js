'use strict'

const ROLE_LEVEL = Object.freeze({ member: 0, viewer: 1, admin: 2, operator: 3 })
const VALID_ROLES = new Set(Object.keys(ROLE_LEVEL))
const DEFAULT_LEGACY_OPERATORS = ['anurag', 'bittuhere']
const USERNAME_RE = /^(?=.{3,20}$)[a-z0-9]+(?:_[a-z0-9]+)?$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_DATE_MS = 8.64e15

class AdminControlError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'AdminControlError'
    this.status = status
    this.code = code
  }
}

const fail = (status, code, message) => { throw new AdminControlError(status, code, message) }
const normalizeRole = (value) => VALID_ROLES.has(String(value || '').toLowerCase()) ? String(value).toLowerCase() : 'member'
const normalizeUsername = (value) => String(value || '').trim().toLowerCase()
const isSha1Hex = (value) => /^[a-f0-9]{40}$/i.test(String(value || ''))
const isSha256Hex = (value) => /^[a-f0-9]{64}$/i.test(String(value || ''))
const timestampMillis = (value) => {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (value && typeof value.toMillis === 'function') return value.toMillis()
  if (value instanceof Date) return value.getTime()
  return 0
}

function createAdminControl({ admin, operatorCode = process.env.OPERATOR_CODE || '', legacyOperators = DEFAULT_LEGACY_OPERATORS, now = Date.now } = {}) {
  if (!admin) throw new TypeError('Firebase Admin is required for admin control.')
  const store = admin.firestore()
  const auth = admin.auth()
  const bootstrapRef = store.doc('system/registrationBootstrap')
  const legacyOperatorSet = new Set(legacyOperators.map(normalizeUsername))

  function roleOf(profile) {
    const username = normalizeUsername(profile?.username)
    if (legacyOperatorSet.has(username)) return 'operator'
    return normalizeRole(profile?.role)
  }

  async function profileFor(uid) {
    if (!uid) return null
    const snap = await store.doc(`users/${uid}`).get()
    return snap.exists ? { uid: snap.id, ...snap.data() } : null
  }

  async function requireRole(uid, minimumRole = 'viewer') {
    const profile = await profileFor(uid)
    if (!profile) fail(403, 'profile-required', 'An Arcade Hub profile is required for this action.')
    const role = roleOf(profile)
    if (ROLE_LEVEL[role] < ROLE_LEVEL[minimumRole]) {
      fail(403, 'forbidden', 'Your Arcade Hub role does not allow this action.')
    }
    return { profile, role }
  }

  function rankAllows(callerRole, targetRole) {
    if (callerRole === 'operator') return true
    return callerRole === 'admin' && ROLE_LEVEL[targetRole] < ROLE_LEVEL.admin
  }

  async function registrationStatus() {
    const [marker, firstUser] = await Promise.all([
      bootstrapRef.get(),
      store.collection('users').limit(1).get(),
    ])
    const complete = marker.exists && marker.data()?.state === 'complete'
    return {
      needsOperatorCode: !complete && firstUser.empty,
      operatorCodeConfigured: !!operatorCode,
    }
  }

  async function completeRegistration({ uid, email, username, provider = 'password', operatorCode: submittedCode } = {}) {
    const cleanUsername = normalizeUsername(username)
    const cleanEmail = String(email || '').trim().toLowerCase()
    const cleanProvider = provider === 'google' ? 'google' : 'password'
    if (!uid || uid.length > 128 || !cleanEmail || cleanEmail.length > 320 || !EMAIL_RE.test(cleanEmail)) {
      fail(400, 'invalid-account', 'The signed-in account details are incomplete.')
    }
    if (!USERNAME_RE.test(cleanUsername)) fail(400, 'invalid-username', 'Choose a valid Arcade Hub username first.')
    const authUser = await auth.getUser(uid).catch(() => null)
    if (!authUser || String(authUser.email || '').trim().toLowerCase() !== cleanEmail) {
      fail(401, 'auth-email-mismatch', 'The signed-in account email could not be verified.')
    }
    if (authUser.disabled) fail(403, 'auth-user-disabled', 'This Firebase Authentication account is disabled.')

    const userRef = store.doc(`users/${uid}`)
    const usernameRef = store.doc(`usernames/${cleanUsername}`)
    return store.runTransaction(async (tx) => {
      const [marker, existingProfile, existingUsername] = await Promise.all([
        tx.get(bootstrapRef), tx.get(userRef), tx.get(usernameRef),
      ])
      if (existingProfile.exists) {
        const existing = existingProfile.data() || {}
        if (String(existing.username || '').toLowerCase() !== cleanUsername) {
          fail(409, 'profile-exists', 'This Firebase account already has an Arcade Hub profile.')
        }
        return { created: false, uid, username: cleanUsername, role: roleOf(existing) }
      }
      if (existingUsername.exists && existingUsername.data()?.uid !== uid) {
        fail(409, 'username-taken', 'That username is already linked to another account.')
      }

      let firstProfile = false
      if (!marker.exists || marker.data()?.state !== 'complete') {
        const anyProfile = await tx.get(store.collection('users').limit(1))
        firstProfile = anyProfile.empty
        if (!firstProfile) {
          tx.set(bootstrapRef, {
            state: 'complete',
            claimedUid: 'legacy-existing-users',
            completedAt: now(),
            migration: 'existing-project',
          }, { merge: true })
        }
      }

      if (firstProfile) {
        if (!operatorCode) fail(503, 'bootstrap-unconfigured', 'First-account setup is not configured on the server. Contact the operator.')
        if (String(submittedCode || '') !== String(operatorCode)) {
          fail(403, 'invalid-operator-code', 'The operator setup code is incorrect.')
        }
      } else if (legacyOperatorSet.has(cleanUsername)) {
        fail(409, 'reserved-username', 'That reserved operator username cannot be claimed through standard registration.')
      }

      const createdAt = now()
      const role = firstProfile ? 'operator' : 'member'
      const profile = {
        uid,
        username: cleanUsername,
        email: cleanEmail,
        bio: '',
        favoriteGame: '',
        avatarColor: '#FFB400',
        provider: cleanProvider,
        createdAt,
        friendIds: [],
        stats: { plays: 0, totalScore: 0 },
        role,
        verified: !!authUser.emailVerified,
        banned: false,
        online: false,
        lastSeen: createdAt,
      }
      tx.create(userRef, profile)
      if (!existingUsername.exists) tx.create(usernameRef, { uid, createdAt })
      if (firstProfile) {
        const bootstrap = {
          state: 'complete',
          claimedUid: uid,
          claimedUsername: cleanUsername,
          completedAt: createdAt,
        }
        if (marker.exists) tx.set(bootstrapRef, bootstrap, { merge: true })
        else tx.create(bootstrapRef, bootstrap)
      }
      return { created: true, uid, username: cleanUsername, role }
    })
  }

  async function setRole({ actorUid, targetUid, role: requestedRole } = {}) {
    const cleanRequestedRole = String(requestedRole || '').toLowerCase()
    if (!VALID_ROLES.has(cleanRequestedRole)) fail(400, 'invalid-role', 'Choose member, viewer, admin, or operator.')
    if (!targetUid || targetUid.length > 128) fail(400, 'invalid-target', 'The target account is invalid.')
    const actorRef = store.doc(`users/${actorUid}`)
    const targetRef = store.doc(`users/${targetUid}`)

    return store.runTransaction(async (tx) => {
      const [actorSnap, targetSnap] = await Promise.all([tx.get(actorRef), tx.get(targetRef)])
      if (!actorSnap.exists) fail(403, 'profile-required', 'An Arcade Hub profile is required for this action.')
      if (!targetSnap.exists) fail(404, 'user-not-found', 'That player profile was not found.')
      const actorRole = roleOf(actorSnap.data())
      const targetRole = roleOf(targetSnap.data())
      if (ROLE_LEVEL[actorRole] < ROLE_LEVEL.admin) fail(403, 'forbidden', 'Your Arcade Hub role does not allow this action.')
      if (actorRole !== 'operator' && (!rankAllows(actorRole, targetRole) || ROLE_LEVEL[cleanRequestedRole] >= ROLE_LEVEL.admin)) {
        fail(403, 'role-hierarchy', 'Admins can assign member or viewer only to members and viewers.')
      }
      if (actorUid === targetUid && targetRole === 'operator' && cleanRequestedRole !== 'operator') {
        fail(409, 'last-operator-guard', 'You cannot remove your own operator access here.')
      }

      if (targetRole === 'operator' && cleanRequestedRole !== 'operator') {
        const [roleOperators, legacyRefs] = await Promise.all([
          tx.get(store.collection('users').where('role', '==', 'operator').limit(10)),
          Promise.all([...legacyOperatorSet].map((username) => tx.get(store.doc(`usernames/${username}`)))),
        ])
        const anotherRoleOperator = roleOperators.docs.some((item) => item.id !== targetUid)
        const anotherLegacyOperator = legacyRefs.some((item) => item.exists && item.data()?.uid !== targetUid)
        if (!anotherRoleOperator && !anotherLegacyOperator) {
          fail(409, 'last-operator-guard', 'At least one operator must remain. Promote another operator first.')
        }
      }

      tx.set(targetRef, { role: cleanRequestedRole, roleUpdatedAt: now(), roleUpdatedBy: actorUid }, { merge: true })
      return { uid: targetUid, role: cleanRequestedRole }
    })
  }

  async function setBanned({ actorUid, targetUid, banned } = {}) {
    const value = banned === true
    const actorRef = store.doc(`users/${actorUid}`)
    const targetRef = store.doc(`users/${targetUid}`)
    return store.runTransaction(async (tx) => {
      const [actorSnap, targetSnap] = await Promise.all([tx.get(actorRef), tx.get(targetRef)])
      if (!actorSnap.exists) fail(403, 'profile-required', 'An Arcade Hub profile is required for this action.')
      if (!targetSnap.exists) fail(404, 'user-not-found', 'That player profile was not found.')
      const actorRole = roleOf(actorSnap.data())
      const targetRole = roleOf(targetSnap.data())
      if (ROLE_LEVEL[actorRole] < ROLE_LEVEL.admin) fail(403, 'forbidden', 'Your Arcade Hub role does not allow this action.')
      if (actorUid === targetUid) fail(409, 'self-ban', 'You cannot ban your own account.')
      if (!rankAllows(actorRole, targetRole)) {
        fail(403, 'role-hierarchy', 'Admins can manage only members and viewers; lower roles cannot act on equal or higher roles.')
      }
      if (value && targetRole === 'operator') {
        const [roleOperators, legacyRefs] = await Promise.all([
          tx.get(store.collection('users').where('role', '==', 'operator').limit(10)),
          Promise.all([...legacyOperatorSet].map((username) => tx.get(store.doc(`usernames/${username}`)))),
        ])
        const anotherRoleOperator = roleOperators.docs.some((item) => item.id !== targetUid)
        const anotherLegacyOperator = legacyRefs.some((item) => item.exists && item.data()?.uid !== targetUid)
        if (!anotherRoleOperator && !anotherLegacyOperator) fail(409, 'last-operator-guard', 'At least one operator must remain active.')
      }
      tx.set(targetRef, {
        banned: value,
        ...(value ? { online: false, lastSeen: now() } : {}),
        moderationUpdatedAt: now(),
        moderationUpdatedBy: actorUid,
      }, { merge: true })
      return { uid: targetUid, banned: value }
    })
  }

  async function restoreOldAccount({ actorUid, username, email, createdAt, lastSeen, sha1Hash } = {}) {
    await requireRole(actorUid, 'operator')
    const cleanUsername = normalizeUsername(username)
    const cleanEmail = String(email || '').trim().toLowerCase()
    const joinAt = Number(createdAt)
    const lastAt = Number(lastSeen)
    const hash = String(sha1Hash || '').trim().toLowerCase()
    if (!USERNAME_RE.test(cleanUsername)) fail(400, 'invalid-username', 'Enter a valid 3–20 character username.')
    if (!cleanEmail || cleanEmail.length > 320 || !EMAIL_RE.test(cleanEmail)) fail(400, 'invalid-email', 'Enter a valid email address.')
    if (!Number.isFinite(joinAt) || joinAt <= 0 || Math.abs(joinAt) > MAX_DATE_MS) fail(400, 'invalid-join-date', 'Enter a valid account join date.')
    if (!Number.isFinite(lastAt) || lastAt < 0 || lastAt > MAX_DATE_MS) fail(400, 'invalid-last-seen', 'Enter a valid last-online date or zero for unknown.')
    if (!isSha1Hex(hash)) fail(400, 'invalid-sha1', 'The legacy password must be a 40-character hexadecimal SHA-1 hash. Do not enter a plaintext password.')

    let authUser
    let createdAuthUser = false
    try {
      authUser = await auth.getUserByEmail(cleanEmail)
    } catch (error) {
      if (error?.code !== 'auth/user-not-found') throw error
      // User-selected fallback: if the corresponding Auth account is unexpectedly
      // absent, create a new Auth UID. No password is inferred from the SHA-1 hash;
      // the player must use Firebase's password-reset email to set an Auth password.
      authUser = await auth.createUser({ email: cleanEmail, emailVerified: false, disabled: false })
      createdAuthUser = true
    }
    if (authUser.disabled) fail(409, 'auth-user-disabled', 'That Firebase Authentication account is disabled; re-enable it separately before restoring the profile.')

    const userRef = store.doc(`users/${authUser.uid}`)
    const usernameRef = store.doc(`usernames/${cleanUsername}`)
    const secretRef = store.doc(`secrets/${authUser.uid}`)
    const emailVerified = !!authUser.emailVerified
    const providerIds = (authUser.providerData || []).map((providerData) => providerData.providerId)
    const provider = providerIds.includes('password') ? 'password' : (providerIds[0] || 'password')
    const role = legacyOperatorSet.has(cleanUsername) ? 'operator' : 'member'

    try {
      return await store.runTransaction(async (tx) => {
        const [profileSnap, usernameSnap, secretSnap] = await Promise.all([
          tx.get(userRef), tx.get(usernameRef), tx.get(secretRef),
        ])
        if (profileSnap.exists) fail(409, 'profile-exists', 'This Firebase account already has an Arcade Hub profile; nothing was overwritten.')
        if (usernameSnap.exists && usernameSnap.data()?.uid !== authUser.uid) fail(409, 'username-taken', 'That username is already linked to another player.')

        const createdAtMs = Math.trunc(joinAt)
        const lastSeenMs = Math.trunc(lastAt)
        const oldHash = String(secretSnap.data()?.appHash || '').toLowerCase()
        if (isSha1Hex(oldHash) && oldHash !== hash) {
          fail(409, 'secret-conflict', 'A different legacy password hash is already stored for this account; review it before replacing.')
        }
        const profile = {
          uid: authUser.uid,
          username: cleanUsername,
          email: cleanEmail,
          bio: '',
          favoriteGame: '',
          avatarColor: '#3BD6FF',
          provider,
          createdAt: createdAtMs,
          friendIds: [],
          stats: { plays: 0, totalScore: 0 },
          verified: emailVerified,
          banned: false,
          online: false,
          lastSeen: lastSeenMs || null,
          role,
        }
        tx.create(userRef, profile)
        if (!usernameSnap.exists) tx.create(usernameRef, { uid: authUser.uid, createdAt: createdAtMs })
        if (!isSha256Hex(oldHash)) {
          tx.set(secretRef, {
            appHash: oldHash || hash,
            ...(oldHash ? {} : { migratedFrom: 'legacy-import' }),
            updatedAt: now(),
          }, { merge: true })
        }
        return {
          uid: authUser.uid,
          username: cleanUsername,
          email: cleanEmail,
          role,
          restored: true,
          authAccountCreated: createdAuthUser,
          passwordResetRequired: createdAuthUser,
          migration: isSha256Hex(oldHash) ? 'existing-sha256-retained' : 'sha1-upgrades-on-next-valid-password-login',
        }
      })
    } catch (error) {
      if (createdAuthUser) await auth.deleteUser(authUser.uid).catch(() => {})
      throw error
    }
  }

  async function deleteUser({ actorUid, targetUid } = {}) {
    const actorRef = store.doc(`users/${actorUid}`)
    const targetRef = store.doc(`users/${targetUid}`)
    const usernameRefFor = (value) => store.doc(`usernames/${normalizeUsername(value)}`)

    const target = await store.runTransaction(async (tx) => {
      const [actorSnap, targetSnap] = await Promise.all([tx.get(actorRef), tx.get(targetRef)])
      if (!actorSnap.exists || roleOf(actorSnap.data()) !== 'operator') {
        fail(403, 'forbidden', 'Only an operator can delete player accounts.')
      }
      if (!targetSnap.exists) fail(404, 'user-not-found', 'That player profile was not found.')
      const data = targetSnap.data() || {}
      const targetRole = roleOf(data)
      const usernameRef = usernameRefFor(data.username)
      const usernameSnap = await tx.get(usernameRef)
      if (targetRole === 'operator') {
        const [roleOperators, legacyRefs] = await Promise.all([
          tx.get(store.collection('users').where('role', '==', 'operator').limit(10)),
          Promise.all([...legacyOperatorSet].map((username) => tx.get(store.doc(`usernames/${username}`)))),
        ])
        const anotherRoleOperator = roleOperators.docs.some((item) => item.id !== targetUid)
        const anotherLegacyOperator = legacyRefs.some((item) => item.exists && item.data()?.uid !== targetUid)
        if (!anotherRoleOperator && !anotherLegacyOperator) {
          fail(409, 'last-operator-guard', 'At least one operator must remain. Promote another operator first.')
        }
      }
      tx.delete(targetRef)
      tx.delete(store.doc(`secrets/${targetUid}`))
      tx.delete(store.doc(`pushPreferences/${targetUid}`))
      if (usernameSnap.exists && usernameSnap.data()?.uid === targetUid) tx.delete(usernameRef)
      return { uid: targetSnap.id, username: data.username, role: targetRole }
    })

    const boardIds = [
      'flappy', 'snake', 'dino', 'pacman-campaign-easy', 'pacman-campaign-normal',
      'pacman-campaign-hard', 'pacman-campaign-hardcore', 'pacman-endless-easy',
      'pacman-endless-normal', 'pacman-endless-hard', 'pacman-endless-hardcore',
    ]
    const cleanupQueries = await Promise.all([
      store.collection('friendRequests').where('from', '==', targetUid).get(),
      store.collection('friendRequests').where('to', '==', targetUid).get(),
      store.collection('notifications').where('targets', 'array-contains', targetUid).get(),
      store.collection('pushTokens').where('uid', '==', targetUid).get(),
    ])
    const docs = cleanupQueries.flatMap((snap) => snap.docs)
    for (const boardId of boardIds) {
      const entryRef = store.doc(`leaderboards/${boardId}/entries/${targetUid}`)
      docs.push({ ref: entryRef })
    }
    for (let offset = 0; offset < docs.length; offset += 400) {
      const cleanup = store.batch()
      docs.slice(offset, offset + 400).forEach((item) => cleanup.delete(item.ref))
      await cleanup.commit()
    }
    await auth.deleteUser(targetUid).catch((error) => {
      if (error?.code !== 'auth/user-not-found') throw error
    })
    return { ...target, deleted: true, deletedByRole: 'operator' }
  }

  async function listNotifications({ actorUid, limit = 100, cursor = '' } = {}) {
    await requireRole(actorUid, 'viewer')
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 100))
    const scanLimit = 100
    const scanCap = 500
    let after = null
    if (cursor) {
      const snap = await store.doc(`notifications/${String(cursor).slice(0, 150)}`).get()
      if (snap.exists) after = snap
    }

    const items = []
    let scanned = 0
    let nextCursor = null
    let finished = false
    while (items.length < safeLimit && !finished && scanned < scanCap) {
      let query = store.collection('notifications').orderBy('ts', 'desc').limit(scanLimit)
      if (after) query = query.startAfter(after)
      const result = await query.get()
      if (!result.size) break

      let reachedLimit = false
      for (let index = 0; index < result.docs.length; index += 1) {
        const doc = result.docs[index]
        scanned += 1
        const data = doc.data() || {}
        const scope = data.scope === 'global' ? 'global' : data.scope === 'private' ? 'private' : ''
        const type = String(data.type || (scope === 'global' ? 'global' : 'private'))
        if (scope && type !== 'invite') {
          items.push({
            id: doc.id,
            scope,
            type,
            title: String(data.title || '').slice(0, 120),
            body: String(data.body || '').slice(0, 500),
            targets: Array.isArray(data.targets) ? data.targets : [],
            createdBy: String(data.createdBy || ''),
            ts: timestampMillis(data.ts),
            createdAt: timestampMillis(data.createdAt) || timestampMillis(data.ts),
            readByCount: Array.isArray(data.readBy) ? data.readBy.length : 0,
          })
        }
        after = doc
        if (items.length >= safeLimit || scanned >= scanCap) {
          const moreInBatch = index < result.docs.length - 1
          nextCursor = moreInBatch || result.size === scanLimit ? doc.id : null
          reachedLimit = true
          break
        }
      }
      if (reachedLimit) break
      if (result.size < scanLimit) {
        finished = true
        nextCursor = null
      } else {
        nextCursor = after?.id || null
      }
    }
    return { items, nextCursor }
  }

  async function updateNotificationContent({ actorUid, notificationId, title, body } = {}) {
    const actor = await requireRole(actorUid, 'admin')
    const id = String(notificationId || '')
    const cleanTitle = String(title || '').trim()
    const cleanBody = String(body || '').trim()
    if (!id || id.length > 150) fail(400, 'invalid-notification', 'The notification reference is invalid.')
    if (!cleanTitle || cleanTitle.length > 120 || !cleanBody || cleanBody.length > 500) {
      fail(400, 'invalid-notification-content', 'Provide a title of up to 120 characters and a message of up to 500 characters.')
    }
    const ref = store.doc(`notifications/${id}`)
    return store.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists) fail(404, 'notification-not-found', 'That notification no longer exists.')
      const note = snap.data() || {}
      const scope = note.scope === 'global' || note.scope === 'private' ? note.scope : ''
      const type = String(note.type || (scope === 'global' ? 'global' : 'private'))
      if (!scope || type === 'invite') fail(409, 'notification-not-editable', 'Game invites and other system notifications cannot be edited here.')
      tx.set(ref, {
        title: cleanTitle,
        body: cleanBody,
        contentEditedAt: now(),
        contentEditedByUid: actorUid,
      }, { merge: true })
      return { id, title: cleanTitle, body: cleanBody, updatedByRole: actor.role }
    })
  }

  async function updateNotificationTimestamp({ actorUid, notificationId, ts } = {}) {
    const actor = await requireRole(actorUid, 'admin')
    const id = String(notificationId || '')
    const value = Number(ts)
    if (!id || id.length > 150) fail(400, 'invalid-notification', 'The notification reference is invalid.')
    if (!Number.isFinite(value) || Math.abs(value) > MAX_DATE_MS) fail(400, 'invalid-timestamp', 'Choose a valid date and time.')
    const ref = store.doc(`notifications/${id}`)
    return store.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists) fail(404, 'notification-not-found', 'That notification no longer exists.')
      const note = snap.data() || {}
      const createdAt = timestampMillis(note.createdAt) || timestampMillis(note.ts) || now()
      tx.set(ref, {
        ...(note.createdAt == null ? { createdAt } : {}),
        ts: Math.trunc(value),
        editedAt: now(),
        editedByUid: actorUid,
      }, { merge: true })
      return { id, ts: Math.trunc(value), createdAt, updatedByRole: actor.role }
    })
  }

  return {
    registrationStatus,
    completeRegistration,
    setRole,
    setBanned,
    restoreOldAccount,
    deleteUser,
    listNotifications,
    updateNotificationContent,
    updateNotificationTimestamp,
    profileFor,
    roleOf,
    requireRole,
    AdminControlError,
  }
}

module.exports = { createAdminControl, AdminControlError, ROLE_LEVEL, normalizeRole, isSha1Hex, isSha256Hex }
