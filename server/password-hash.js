'use strict'

const crypto = require('node:crypto')

const sha1Hex = (value) => crypto.createHash('sha1').update(String(value), 'utf8').digest('hex')
const sha256Hex = (value) => crypto.createHash('sha256').update(String(value), 'utf8').digest('hex')
const validPassword = (value) => typeof value === 'string' && value.length > 0 && value.length <= 128

function isRecentPasswordAuth(decoded, authUser, toleranceMs = 5_000) {
  if (decoded?.firebase?.sign_in_provider !== 'password') return false
  if (!(authUser?.providerData || []).some((provider) => provider.providerId === 'password')) return false
  const authTimeMs = Number(decoded.auth_time) * 1000
  if (!Number.isFinite(authTimeMs) || authTimeMs <= 0) return false
  const passwordUpdatedAt = Date.parse(authUser.metadata?.passwordUpdatedAt || '')
  return !Number.isFinite(passwordUpdatedAt) || passwordUpdatedAt <= 0 || authTimeMs + toleranceMs >= passwordUpdatedAt
}

async function migrateSha1AfterPasswordLogin({ store, uid, password, now = Date.now } = {}) {
  if (!store || !uid || !validPassword(password)) throw new TypeError('A store, UID, and valid password are required.')
  const ref = store.doc(`secrets/${uid}`)
  return store.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists) return { migrated: false, reason: 'no-legacy-hash' }
    const currentHash = String(snap.data()?.appHash || '').toLowerCase()
    const nextHash = sha256Hex(password)
    if (currentHash === nextHash) return { migrated: false, reason: 'already-current' }
    if (currentHash !== sha1Hex(password)) return { migrated: false, reason: 'hash-mismatch' }
    tx.set(ref, { appHash: nextHash, migratedFrom: 'sha1', updatedAt: now() }, { merge: true })
    return { migrated: true }
  })
}

// A password reset is independently completed by Firebase Auth. The signed-in
// password-reset flow calls this only after Firebase accepts the newly chosen
// password, so a restored legacy account can replace its old SHA-1 digest with
// the new Firebase credential's SHA-256 digest without recovering the old one.
async function storePasswordResetHash({ store, uid, password, now = Date.now } = {}) {
  if (!store || !uid || !validPassword(password)) throw new TypeError('A store, UID, and valid password are required.')
  const ref = store.doc(`secrets/${uid}`)
  return store.runTransaction(async (tx) => {
    await tx.get(ref)
    tx.set(ref, { appHash: sha256Hex(password), migratedFrom: 'password-reset', updatedAt: now() }, { merge: true })
    return { stored: true }
  })
}

module.exports = { sha1Hex, sha256Hex, isRecentPasswordAuth, migrateSha1AfterPasswordLogin, storePasswordResetHash }
