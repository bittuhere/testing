'use strict'

const assert = require('node:assert/strict')
const {
  sha1Hex,
  sha256Hex,
  isRecentPasswordAuth,
  migrateSha1AfterPasswordLogin,
  storePasswordResetHash,
} = require('../password-hash')

class MemoryStore {
  constructor() { this.docs = new Map() }
  doc(path) {
    return {
      path,
      get: async () => {
        const value = this.docs.get(path)
        return { exists: value !== undefined, data: () => value === undefined ? undefined : structuredClone(value) }
      },
      set: async (data, options = {}) => {
        const previous = this.docs.get(path) || {}
        this.docs.set(path, options.merge ? { ...previous, ...structuredClone(data) } : structuredClone(data))
      },
    }
  }
  async runTransaction(callback) {
    const writes = []
    const tx = {
      get: (ref) => ref.get(),
      set: (ref, data, options) => writes.push({ ref, data, options }),
    }
    const result = await callback(tx)
    for (const write of writes) await write.ref.set(write.data, write.options)
    return result
  }
}

async function main() {
  const store = new MemoryStore()
  const uid = 'legacy-player'
  const legacyPassword = 'old-password-that-is-not-recovered'
  const newPassword = 'new-password-after-reset'
  store.docs.set(`secrets/${uid}`, {
    appHash: sha1Hex(legacyPassword),
    importedAt: 123,
    updatedAt: 456,
  })

  const old = await migrateSha1AfterPasswordLogin({ store, uid, password: 'wrong-password', now: () => 700 })
  assert.deepEqual(old, { migrated: false, reason: 'hash-mismatch' })
  assert.equal(store.docs.get(`secrets/${uid}`).appHash, sha1Hex(legacyPassword), 'bad password must not mutate the SHA-1 hash')

  const migrated = await migrateSha1AfterPasswordLogin({ store, uid, password: legacyPassword, now: () => 800 })
  assert.deepEqual(migrated, { migrated: true })
  assert.equal(store.docs.get(`secrets/${uid}`).appHash, sha256Hex(legacyPassword))
  assert.equal(store.docs.get(`secrets/${uid}`).importedAt, 123, 'unrelated legacy metadata should survive merge')
  assert.deepEqual(await migrateSha1AfterPasswordLogin({ store, uid, password: legacyPassword, now: () => 900 }), {
    migrated: false,
    reason: 'already-current',
  })

  const absent = await migrateSha1AfterPasswordLogin({ store, uid: 'no-secret', password: legacyPassword })
  assert.deepEqual(absent, { migrated: false, reason: 'no-legacy-hash' })

  await storePasswordResetHash({ store, uid, password: newPassword, now: () => 1_000 })
  assert.equal(store.docs.get(`secrets/${uid}`).appHash, sha256Hex(newPassword), 'password reset should sync the new Auth credential digest')
  assert.equal(JSON.stringify(store.docs.get(`secrets/${uid}`)).includes(newPassword), false, 'plaintext password must never be persisted')
  assert.equal(store.docs.get(`secrets/${uid}`).migratedFrom, 'password-reset')

  const authUser = {
    providerData: [{ providerId: 'password' }],
    metadata: { passwordUpdatedAt: new Date(10_000).toISOString() },
  }
  assert.equal(isRecentPasswordAuth({ firebase: { sign_in_provider: 'password' }, auth_time: 11 }, authUser), true)
  assert.equal(isRecentPasswordAuth({ firebase: { sign_in_provider: 'google.com' }, auth_time: 11 }, authUser), false)
  assert.equal(isRecentPasswordAuth({ firebase: { sign_in_provider: 'password' }, auth_time: 4 }, authUser), false)
  assert.equal(isRecentPasswordAuth({ firebase: { sign_in_provider: 'password' }, auth_time: 11 }, { providerData: [{ providerId: 'google.com' }] }), false)

  console.log('Password-hash smoke passed: SHA-1 remains untouched until a valid password login, then upgrades to SHA-256; reset sync stores only SHA-256; stale/non-password Auth sessions are rejected.')
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
