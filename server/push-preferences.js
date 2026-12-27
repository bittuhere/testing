'use strict'

const MAX_MUTED_DIRECT_MESSAGE_SENDERS = 200

class PushPreferenceError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'PushPreferenceError'
    this.status = status
    this.code = code
  }
}

function fail(status, code, message) {
  throw new PushPreferenceError(status, code, message)
}

function validUid(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && !value.includes('/')
}

function normalizeMutedDirectMessageSenders(data) {
  return [...new Set((Array.isArray(data?.mutedDirectMessageSenders) ? data.mutedDirectMessageSenders : [])
    .filter(validUid))].slice(0, MAX_MUTED_DIRECT_MESSAGE_SENDERS)
}

function isDirectMessagePushMuted(preferences, senderUid) {
  const sender = String(senderUid || '')
  return !!sender && normalizeMutedDirectMessageSenders(preferences).includes(sender)
}

function shouldSuppressPushForMute(data, preferences) {
  return data?.type === 'direct-message' && isDirectMessagePushMuted(preferences, data.fromUid)
}

function createPushPreferenceService({ store, now = Date.now } = {}) {
  if (!store) throw new TypeError('A Firestore store is required for push preferences.')

  async function listMutedDirectMessageSenders(uid) {
    if (!validUid(uid)) fail(400, 'invalid-user', 'The signed-in account reference is invalid.')
    const profileSnap = await store.doc(`users/${uid}`).get()
    if (!profileSnap.exists) fail(404, 'profile-required', 'An Arcade Hub profile is required for this action.')
    if (profileSnap.data()?.banned) fail(403, 'banned', 'This account cannot manage push preferences.')
    const preferencesSnap = await store.doc(`pushPreferences/${uid}`).get()
    return { mutedDirectMessageSenders: normalizeMutedDirectMessageSenders(preferencesSnap.exists ? preferencesSnap.data() : null) }
  }

  async function setMutedDirectMessageSender({ uid, friendUid, muted } = {}) {
    if (!validUid(uid) || !validUid(friendUid) || uid === friendUid) {
      fail(400, 'invalid-friend', 'Choose a valid friend to mute or unmute.')
    }
    if (typeof muted !== 'boolean') fail(400, 'invalid-preference', 'Choose whether to mute or unmute this friend.')

    const profileRef = store.doc(`users/${uid}`)
    const friendRef = store.doc(`users/${friendUid}`)
    const preferencesRef = store.doc(`pushPreferences/${uid}`)
    return store.runTransaction(async (tx) => {
      const [profileSnap, friendSnap, preferencesSnap] = await Promise.all([
        tx.get(profileRef), tx.get(friendRef), tx.get(preferencesRef),
      ])
      if (!profileSnap.exists) fail(404, 'profile-required', 'An Arcade Hub profile is required for this action.')
      if (profileSnap.data()?.banned) fail(403, 'banned', 'This account cannot manage push preferences.')
      if (!friendSnap.exists) fail(404, 'friend-not-found', 'That friend could not be found.')
      const profile = profileSnap.data() || {}
      const friend = friendSnap.data() || {}
      if (!(Array.isArray(profile.friendIds) && profile.friendIds.includes(friendUid)
        && Array.isArray(friend.friendIds) && friend.friendIds.includes(uid))) {
        fail(403, 'not-friends', 'Direct-message push preferences are only available for accepted friends.')
      }

      const data = preferencesSnap.exists ? preferencesSnap.data() : null
      const current = normalizeMutedDirectMessageSenders(data)
      const next = new Set(current)
      if (muted) {
        if (!next.has(friendUid) && next.size >= MAX_MUTED_DIRECT_MESSAGE_SENDERS) {
          fail(409, 'mute-limit', 'You have reached the direct-message mute limit. Unmute someone before adding another.')
        }
        next.add(friendUid)
      } else {
        next.delete(friendUid)
      }
      const mutedDirectMessageSenders = [...next]
      tx.set(preferencesRef, { mutedDirectMessageSenders, updatedAt: now() }, { merge: true })
      return { friendUid, muted, mutedDirectMessageSenders }
    })
  }

  return { listMutedDirectMessageSenders, setMutedDirectMessageSender }
}

module.exports = {
  MAX_MUTED_DIRECT_MESSAGE_SENDERS,
  PushPreferenceError,
  createPushPreferenceService,
  isDirectMessagePushMuted,
  normalizeMutedDirectMessageSenders,
  shouldSuppressPushForMute,
}
