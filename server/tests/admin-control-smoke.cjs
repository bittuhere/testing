'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createAdminControl } = require('../admin-control')

class Snapshot {
  constructor(ref, data) { this.ref = ref; this.id = ref.id; this.exists = data !== undefined; this._data = data }
  data() { return this._data }
}

class FakeQuery {
  constructor(store, collectionPath, filters = [], max = Infinity, sort = null, afterId = null) {
    Object.assign(this, { store, collectionPath, filters, max, sort, afterId })
  }
  where(field, op, value) { return new FakeQuery(this.store, this.collectionPath, [...this.filters, [field, op, value]], this.max, this.sort, this.afterId) }
  limit(max) { return new FakeQuery(this.store, this.collectionPath, this.filters, max, this.sort, this.afterId) }
  orderBy(field, direction = 'asc') { return new FakeQuery(this.store, this.collectionPath, this.filters, this.max, [field, direction], this.afterId) }
  startAfter(snapshot) { return new FakeQuery(this.store, this.collectionPath, this.filters, this.max, this.sort, snapshot?.id || null) }
  async get() {
    const prefix = `${this.collectionPath}/`
    const depth = this.collectionPath.split('/').length + 1
    let rows = [...this.store.docs.entries()]
      .filter(([id]) => id.startsWith(prefix) && id.split('/').length === depth)
      .map(([id, data]) => ({ id, data, ref: this.store.doc(id) }))
    for (const [field, op, value] of this.filters) {
      rows = rows.filter((row) => {
        const actual = field === '__name__' ? row.id.split('/').at(-1) : row.data?.[field]
        if (op === '==') return actual === value
        if (op === '>=') return actual >= value
        if (op === '<=') return actual <= value
        if (op === 'array-contains') return Array.isArray(actual) && actual.includes(value)
        return false
      })
    }
    if (this.sort) {
      const [field, direction] = this.sort
      rows.sort((a, b) => (Number(a.data?.[field] || 0) - Number(b.data?.[field] || 0)) * (direction === 'desc' ? -1 : 1))
    }
    if (this.afterId) {
      const index = rows.findIndex((row) => row.id.split('/').at(-1) === this.afterId)
      if (index >= 0) rows = rows.slice(index + 1)
    }
    rows = rows.slice(0, this.max)
    const docs = rows.map((row) => new Snapshot(row.ref, structuredClone(row.data)))
    return { docs, size: docs.length, empty: docs.length === 0 }
  }
}

class FakeRef {
  constructor(store, path) { this.store = store; this.path = path; this.id = path.split('/').at(-1) }
  async get() { const value = this.store.docs.get(this.path); return new Snapshot(this, value === undefined ? undefined : structuredClone(value)) }
  async set(data, options = {}) {
    const previous = this.store.docs.get(this.path) || {}
    this.store.docs.set(this.path, options.merge ? { ...previous, ...structuredClone(data) } : structuredClone(data))
  }
  async delete() { this.store.docs.delete(this.path) }
}

class FakeCollection extends FakeQuery {
  constructor(store, path) { super(store, path) }
  doc(id) { return this.store.doc(`${this.collectionPath}/${id}`) }
}

class FakeStore {
  constructor() { this.docs = new Map(); this.tail = Promise.resolve() }
  doc(path) { return new FakeRef(this, path) }
  collection(path) { return new FakeCollection(this, path) }
  async runTransaction(callback) {
    let release
    const prior = this.tail
    this.tail = new Promise((resolve) => { release = resolve })
    await prior
    const writes = []
    const tx = {
      get: (ref) => ref.get(),
      create: (ref, data) => writes.push({ type: 'create', ref, data }),
      set: (ref, data, options) => writes.push({ type: 'set', ref, data, options }),
      delete: (ref) => writes.push({ type: 'delete', ref }),
    }
    try {
      const result = await callback(tx)
      for (const write of writes) {
        if (write.type === 'create') {
          if (this.docs.has(write.ref.path)) throw Object.assign(new Error('already exists'), { code: 'already-exists' })
          this.docs.set(write.ref.path, structuredClone(write.data))
        } else if (write.type === 'set') {
          const priorData = this.docs.get(write.ref.path) || {}
          this.docs.set(write.ref.path, write.options?.merge ? { ...priorData, ...structuredClone(write.data) } : structuredClone(write.data))
        } else this.docs.delete(write.ref.path)
      }
      return result
    } finally { release() }
  }
  batch() {
    const deletions = []
    return {
      delete: (ref) => deletions.push(ref),
      commit: async () => { for (const ref of deletions) this.docs.delete(ref.path) },
    }
  }
}

const BOOTSTRAP_TEST_CODE = '0123456789abcdef0123456789abcdef01234567'

function fixture({ operatorCode = BOOTSTRAP_TEST_CODE } = {}) {
  const store = new FakeStore()
  const authUsers = new Map()
  let generated = 0
  const auth = {
    async getUser(uid) { const user = authUsers.get(uid); if (!user) throw Object.assign(new Error('missing'), { code: 'auth/user-not-found' }); return user },
    async getUserByEmail(email) {
      const user = [...authUsers.values()].find((item) => item.email.toLowerCase() === email.toLowerCase())
      if (!user) throw Object.assign(new Error('missing'), { code: 'auth/user-not-found' })
      return user
    },
    async createUser(input) {
      const user = { uid: `generated-${++generated}`, providerData: [], ...input }
      authUsers.set(user.uid, user)
      return user
    },
    async deleteUser(uid) { authUsers.delete(uid) },
  }
  const admin = { firestore: () => store, auth: () => auth }
  const control = createAdminControl({ admin, operatorCode, now: () => 1_800_000_000_000 })
  return { store, auth, authUsers, control }
}

async function rejectsCode(promise, code) {
  await assert.rejects(promise, (error) => error.code === code, `expected error code ${code}`)
}

async function main() {
  // The one-time code remains claimable when existing Arcade Hub profiles are
  // present. A normal signup does not consume it; the first signup that submits
  // the valid 40-character code becomes the protected bootstrap operator.
  assert.equal(BOOTSTRAP_TEST_CODE.length, 40)
  const gate = fixture()
  gate.authUsers.set('orphan-auth', { uid: 'orphan-auth', email: 'orphan@example.com', emailVerified: true })
  gate.authUsers.set('existing-member-auth', { uid: 'existing-member-auth', email: 'member@example.com', emailVerified: true })
  assert.deepEqual(await gate.control.registrationStatus(), { needsOperatorCode: true, operatorCodeConfigured: true })
  await rejectsCode(gate.control.completeRegistration({ uid: 'orphan-auth', email: 'orphan@example.com', username: 'first_player', operatorCode: 'wrong' }), 'invalid-operator-code')
  assert.equal(gate.store.docs.has('users/orphan-auth'), false)
  const regularSignup = await gate.control.completeRegistration({ uid: 'existing-member-auth', email: 'member@example.com', username: 'existing_member', operatorCode: '' })
  assert.equal(regularSignup.role, 'member')
  assert.equal((await gate.control.registrationStatus()).needsOperatorCode, true, 'a standard signup must not consume the bootstrap code')
  const first = await gate.control.completeRegistration({ uid: 'orphan-auth', email: 'orphan@example.com', username: 'first_player', operatorCode: BOOTSTRAP_TEST_CODE })
  assert.equal(first.role, 'operator')
  assert.equal(gate.store.docs.get('users/orphan-auth').role, 'operator')
  assert.equal(JSON.stringify(first).includes(BOOTSTRAP_TEST_CODE), false)
  assert.deepEqual(await gate.control.registrationStatus(), { needsOperatorCode: false, operatorCodeConfigured: true })

  gate.authUsers.set('second-auth', { uid: 'second-auth', email: 'second@example.com', emailVerified: true })
  await rejectsCode(gate.control.completeRegistration({ uid: 'second-auth', email: 'second@example.com', username: 'second_player', operatorCode: BOOTSTRAP_TEST_CODE }), 'operator-code-used')
  const second = await gate.control.completeRegistration({ uid: 'second-auth', email: 'second@example.com', username: 'second_player', operatorCode: '' })
  assert.equal(second.role, 'member')

  // A legacy username is ordinary text in both role resolution and signup.
  const usernames = fixture()
  assert.equal(usernames.control.roleOf({ username: 'anurag' }), 'member')
  usernames.authUsers.set('legacy-name-auth', { uid: 'legacy-name-auth', email: 'name@example.com' })
  const legacyNamedSignup = await usernames.control.completeRegistration({ uid: 'legacy-name-auth', email: 'name@example.com', username: 'bittuhere', operatorCode: '' })
  assert.equal(legacyNamedSignup.role, 'member')

  // A legacy marker written by the former migration path does not block the
  // new first-code claimant when the old marker never identified an operator.
  const migrated = fixture()
  migrated.store.docs.set('system/registrationBootstrap', { state: 'complete', claimedUid: 'legacy-existing-users' })
  migrated.store.docs.set('users/old-profile', { uid: 'old-profile', username: 'old_player', role: 'member' })
  migrated.authUsers.set('new-claimant', { uid: 'new-claimant', email: 'claim@example.com' })
  assert.equal((await migrated.control.registrationStatus()).needsOperatorCode, true)
  const migratedClaim = await migrated.control.completeRegistration({ uid: 'new-claimant', email: 'claim@example.com', username: 'new_claimant', operatorCode: BOOTSTRAP_TEST_CODE })
  assert.equal(migratedClaim.role, 'operator')

  // Simultaneous code submissions can only establish one permanent operator.
  const concurrent = fixture()
  concurrent.authUsers.set('race-a', { uid: 'race-a', email: 'a@example.com' })
  concurrent.authUsers.set('race-b', { uid: 'race-b', email: 'b@example.com' })
  const race = await Promise.allSettled([
    concurrent.control.completeRegistration({ uid: 'race-a', email: 'a@example.com', username: 'racer_one', operatorCode: BOOTSTRAP_TEST_CODE }),
    concurrent.control.completeRegistration({ uid: 'race-b', email: 'b@example.com', username: 'racer_two', operatorCode: BOOTSTRAP_TEST_CODE }),
  ])
  assert.equal([...concurrent.store.docs.entries()].filter(([key, value]) => key.startsWith('users/') && value.role === 'operator').length, 1)
  assert.equal(race.filter((result) => result.status === 'fulfilled').length, 1)
  assert.equal(race.filter((result) => result.status === 'rejected').length, 1)

  // Admin rank: can moderate/assign lower roles, cannot control peer or higher roles.
  const roles = fixture()
  roles.store.docs.set('users/op', { uid: 'op', username: 'root_operator', role: 'operator' })
  roles.store.docs.set('users/admin', { uid: 'admin', username: 'console_admin', role: 'admin' })
  roles.store.docs.set('users/viewer', { uid: 'viewer', username: 'observer', role: 'viewer' })
  roles.store.docs.set('users/member', { uid: 'member', username: 'player_one', role: 'member' })
  roles.store.docs.set('users/peer-admin', { uid: 'peer-admin', username: 'other_admin', role: 'admin' })
  roles.store.docs.set('system/registrationBootstrap', { state: 'complete', claimedUid: 'op', claimedUsername: 'root_operator' })
  roles.store.docs.set('usernames/root_operator', { uid: 'op' })
  const promoted = await roles.control.setRole({ actorUid: 'admin', targetUid: 'member', role: 'viewer' })
  assert.equal(promoted.role, 'viewer')
  await rejectsCode(roles.control.setRole({ actorUid: 'admin', targetUid: 'member', role: 'admin' }), 'role-hierarchy')
  await rejectsCode(roles.control.setRole({ actorUid: 'admin', targetUid: 'peer-admin', role: 'member' }), 'role-hierarchy')
  await rejectsCode(roles.control.setBanned({ actorUid: 'admin', targetUid: 'peer-admin', banned: true }), 'role-hierarchy')
  await rejectsCode(roles.control.setRole({ actorUid: 'admin', targetUid: 'op', role: 'member' }), 'bootstrap-operator-protected')
  await rejectsCode(roles.control.deleteUser({ actorUid: 'op', targetUid: 'op' }), 'bootstrap-operator-protected')

  // Timestamp edits change visible ts, while immutable createdAt and read receipts remain intact.
  roles.store.docs.set('notifications/n1', { scope: 'private', targets: ['member'], ts: 2000, createdAt: 1000, expiresAt: 9000, deliveryAgeAnchor: 1000, readBy: ['member'] })
  const edited = await roles.control.updateNotificationTimestamp({ actorUid: 'admin', notificationId: 'n1', ts: 9_999_999 })
  const after = roles.store.docs.get('notifications/n1')
  assert.equal(edited.ts, 9_999_999)
  assert.equal(after.createdAt, 1000)
  assert.equal(after.expiresAt, 9000)
  assert.equal(after.deliveryAgeAnchor, 1000)
  assert.deepEqual(after.readBy, ['member'])
  after.title = 'Old private title'
  after.body = 'Old private body'
  roles.store.docs.set('notifications/n1', after)
  roles.store.docs.set('notifications/global-note', { scope: 'global', type: 'global', title: 'Old global title', body: 'Old global body', ts: 3000, createdAt: 2500, readBy: [] })
  roles.store.docs.set('notifications/invite-note', { scope: 'private', type: 'invite', title: 'Game invite', body: 'Join', ts: 4000, createdAt: 3900, targets: ['member'], readBy: [] })
  const history = await roles.control.listNotifications({ actorUid: 'viewer', limit: 50 })
  assert.deepEqual(history.items.map((item) => item.id).sort(), ['global-note', 'n1'], 'admin history omits game invites')
  const editedContent = await roles.control.updateNotificationContent({ actorUid: 'admin', notificationId: 'n1', title: 'Updated private title', body: 'Updated private message' })
  assert.equal(editedContent.title, 'Updated private title')
  const contentAfter = roles.store.docs.get('notifications/n1')
  assert.equal(contentAfter.title, 'Updated private title')
  assert.equal(contentAfter.body, 'Updated private message')
  assert.equal(contentAfter.ts, 9_999_999, 'content edits preserve display/order time')
  assert.equal(contentAfter.createdAt, 1000, 'content edits preserve immutable creation time')
  assert.equal(contentAfter.expiresAt, 9000)
  assert.equal(contentAfter.deliveryAgeAnchor, 1000)
  assert.deepEqual(contentAfter.readBy, ['member'])
  await roles.control.updateNotificationContent({ actorUid: 'op', notificationId: 'global-note', title: 'Updated global title', body: 'Updated global message' })
  await rejectsCode(roles.control.updateNotificationContent({ actorUid: 'viewer', notificationId: 'n1', title: 'No', body: 'No' }), 'forbidden')
  await rejectsCode(roles.control.updateNotificationContent({ actorUid: 'admin', notificationId: 'invite-note', title: 'No', body: 'No' }), 'notification-not-editable')
  await rejectsCode(roles.control.updateNotificationContent({ actorUid: 'admin', notificationId: 'n1', title: '', body: 'No' }), 'invalid-notification-content')

  // Restore resolves the Auth record by email, stores the SHA-1 only in server-only secrets,
  // and creates a new UID only when no Auth record exists (without recovering plaintext).
  roles.authUsers.set('legacy-uid', { uid: 'legacy-uid', email: 'legacy@example.com', emailVerified: true, providerData: [{ providerId: 'password' }] })
  const sha1 = 'a'.repeat(40)
  const restored = await roles.control.restoreOldAccount({ actorUid: 'op', username: 'legacy_player', email: 'legacy@example.com', createdAt: 1234, lastSeen: 5678, sha1Hash: sha1 })
  assert.equal(restored.uid, 'legacy-uid')
  assert.equal(roles.store.docs.get('secrets/legacy-uid').appHash, sha1)
  assert.equal(roles.store.docs.get('users/legacy-uid').createdAt, 1234, 'legacy join time must be preserved')
  assert.equal(roles.store.docs.get('users/legacy-uid').lastSeen, 5678, 'legacy last-seen time must be preserved')
  assert.equal(JSON.stringify(restored).includes(sha1), false, 'the hash must not be returned to the client')
  const generated = await roles.control.restoreOldAccount({ actorUid: 'op', username: 'lostauth_player', email: 'lost@example.com', createdAt: 1234, lastSeen: 0, sha1Hash: sha1 })
  assert.equal(generated.authAccountCreated, true)
  assert.equal(generated.passwordResetRequired, true)
  assert.equal(generated.uid.startsWith('generated-'), true)

  // Static policy checks ensure sensitive client paths stay closed.
  const rules = fs.readFileSync(path.join(__dirname, '../../firestore.rules'), 'utf8')
  assert.match(rules, /match \/secrets\/\{uid\}[\s\S]*?allow read, write: if false/)
  assert.match(rules, /match \/users\/\{uid\}[\s\S]*?allow create: if false/)
  assert.match(rules, /function roleRank\(role\)/)
  assert.doesNotMatch(rules, /legacyOperatorUid|usernames\/anurag|usernames\/bittuhere/)
  const serverAdminSource = fs.readFileSync(path.join(__dirname, '..', 'admin-control.js'), 'utf8')
  assert.doesNotMatch(serverAdminSource, /legacyOperatorSet|DEFAULT_LEGACY_OPERATORS|process\.env\.OPERATOR_CODE/)
  const serverEntrypoint = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8')
  assert.match(serverEntrypoint, /crypto\.randomBytes\(20\)\.toString\('hex'\)/, 'the server generates a 40-character one-time bootstrap code')
  assert.ok(serverEntrypoint.includes('One-time operator signup code (40 characters; enter during signup)'), 'the unclaimed bootstrap code is written to server logs')
  const registrationStatusRoute = serverEntrypoint.match(/app\.get\('\/registration\/status',[\s\S]*?\n\}\)/)?.[0] || ''
  assert.ok(registrationStatusRoute, 'registration status route must exist')
  assert.doesNotMatch(registrationStatusRoute, /OPERATOR_BOOTSTRAP_CODE/, 'the one-time secret must not be returned by a client endpoint')
  assert.match(rules, /contentEditedAt/)
  assert.match(rules, /resource\.data\.get\('type', ''\) != 'invite'/)
  console.log('Admin-control smoke passed: optional one-time bootstrap-code claim with existing users, server-generated/logged 40-character code, username-neutral roles, concurrent claims, immutable bootstrap operator, rank checks, notification protections, legacy restore, and sensitive-rule guards.')
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
