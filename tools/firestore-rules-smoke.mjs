// Start this smoke test through Firebase Emulator, e.g.:
// npx firebase-tools emulators:exec --only firestore --project demo-arcade-hub-security 'npm run test:firestore-rules'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import firebase from '@firebase/app-compat'
import '@firebase/firestore-compat'

const PROJECT_ID = 'demo-arcade-hub-security'
const rules = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8')
const env = await initializeTestEnvironment({ projectId: PROJECT_ID, firestore: { rules } })
const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080'
const [firestoreHost, firestorePortText] = emulatorHost.split(':')
const firestorePort = Number(firestorePortText || 8080)
const testApps = []
let appSequence = 0

function firestoreFor(context) {
  const app = firebase.initializeApp({ projectId: PROJECT_ID }, `rules-smoke-${++appSequence}`)
  testApps.push(app)
  const firestore = app.firestore()
  firestore.useEmulator(firestoreHost, firestorePort, { mockUserToken: context.authToken })
  return firestore
}

const doc = (firestore, ...parts) => firestore.doc(parts.join('/'))
const getDoc = (ref) => ref.get()
const setDoc = (ref, data) => ref.set(data)
const updateDoc = (ref, data) => ref.update(data)
const deleteDoc = (ref) => ref.delete()

try {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = firestoreFor(context)
    const profiles = [
      ['operator', { username: 'root_operator', role: 'operator' }],
      ['admin', { username: 'console_admin', role: 'admin' }],
      ['admin_peer', { username: 'another_admin', role: 'admin' }],
      ['viewer', { username: 'observer', role: 'viewer' }],
      ['member', { username: 'player_one', role: 'member' }],
      ['private_target', { username: 'player_two', role: 'member' }],
      ['managed_member', { username: 'managed_player', role: 'member' }],
    ]
    for (const [uid, data] of profiles) await setDoc(doc(db, 'users', uid), { uid, email: `${uid}@example.com`, friendIds: [], ...data })
    await setDoc(doc(db, 'usernames', 'anurag'), { uid: 'operator' })
    await setDoc(doc(db, 'notifications', 'global-note'), {
      scope: 'global', type: 'global', title: 'Arcade update', body: 'Hello', targets: [],
      createdByUid: 'operator', ts: 100, createdAt: 50, readBy: [],
    })
    await setDoc(doc(db, 'notifications', 'private-note'), {
      scope: 'private', type: 'private', title: 'Private', body: 'Message', targets: ['private_target'],
      createdByUid: 'operator', ts: 100, createdAt: 50, readBy: [],
    })
    await setDoc(doc(db, 'notifications', 'invite-note'), {
      scope: 'private', type: 'invite', title: 'Play', body: 'Join', targets: ['member'],
      createdByUid: 'operator', ts: 100, createdAt: 50, readBy: [],
    })
    await setDoc(doc(db, 'settings', 'global'), { maintenance: false, announcement: '' })
  })

  const anon = firestoreFor(env.unauthenticatedContext())
  const member = firestoreFor(env.authenticatedContext('member'))
  const viewer = firestoreFor(env.authenticatedContext('viewer'))
  const admin = firestoreFor(env.authenticatedContext('admin'))
  const operator = firestoreFor(env.authenticatedContext('operator'))
  const privateTarget = firestoreFor(env.authenticatedContext('private_target'))

  // Profiles and username reservations can only be bootstrapped by Render.
  await assertFails(setDoc(doc(member, 'users', 'forged'), { username: 'forged', friendIds: [] }))
  await assertFails(setDoc(doc(member, 'usernames', 'forged'), { uid: 'member', createdAt: 1 }))
  await assertFails(getDoc(doc(member, 'secrets', 'legacy')))
  await assertFails(getDoc(doc(anon, 'users', 'member')))

  // Owners may edit profile fields, but cannot elevate themselves or change bans.
  await assertSucceeds(updateDoc(doc(member, 'users', 'member'), { bio: 'Hello arcade' }))
  await assertFails(updateDoc(doc(member, 'users', 'member'), { role: 'operator' }))
  await assertFails(updateDoc(doc(member, 'users', 'member'), { banned: true }))

  // Viewers cannot moderate; all role/ban changes are server-only so the API's
  // rank and last-operator checks cannot be bypassed with direct Firestore writes.
  await assertSucceeds(getDoc(doc(viewer, 'users', 'admin_peer')))
  await assertFails(updateDoc(doc(viewer, 'users', 'member'), { banned: true }))
  await assertFails(updateDoc(doc(admin, 'users', 'managed_member'), {
    role: 'viewer', roleUpdatedAt: 123, roleUpdatedBy: 'admin',
  }))
  await assertFails(updateDoc(doc(admin, 'users', 'managed_member'), {
    banned: true, moderationUpdatedAt: 124, moderationUpdatedBy: 'admin',
  }))
  await assertFails(updateDoc(doc(admin, 'users', 'admin_peer'), {
    role: 'member', roleUpdatedAt: 125, roleUpdatedBy: 'admin',
  }))
  await assertFails(updateDoc(doc(admin, 'users', 'admin_peer'), {
    banned: true, moderationUpdatedAt: 126, moderationUpdatedBy: 'admin',
  }))
  await assertFails(updateDoc(doc(operator, 'users', 'admin_peer'), {
    role: 'viewer', roleUpdatedAt: 127, roleUpdatedBy: 'operator',
  }))
  await assertFails(updateDoc(doc(operator, 'users', 'managed_member'), {
    banned: true, moderationUpdatedAt: 128, moderationUpdatedBy: 'operator',
  }))
  await assertFails(deleteDoc(doc(operator, 'users', 'managed_member')))

  // Viewers inspect notifications; members remain recipient-scoped.
  await assertSucceeds(getDoc(doc(viewer, 'notifications', 'private-note')))
  await assertFails(getDoc(doc(member, 'notifications', 'private-note')))
  await assertSucceeds(getDoc(doc(privateTarget, 'notifications', 'private-note')))
  // The bounded index-free fallback queries used when a composite ts index is
  // still building remain authorized for the global feed and recipient inbox.
  await assertSucceeds(member.collection('notifications').where('scope', '==', 'global').limit(10).get())
  await assertSucceeds(privateTarget.collection('notifications').where('targets', 'array-contains', 'private_target').limit(10).get())
  await assertSucceeds(getDoc(doc(member, 'notifications', 'invite-note')))
  await assertSucceeds(updateDoc(doc(member, 'notifications', 'invite-note'), { readBy: ['member'] }))
  await assertFails(updateDoc(doc(member, 'notifications', 'private-note'), { readBy: ['member'] }))
  await assertFails(updateDoc(doc(member, 'notifications', 'invite-note'), { ts: 999 }))

  // Admin/operator may alter display ordering, but cannot rewrite immutable creation time.
  await assertFails(updateDoc(doc(viewer, 'notifications', 'global-note'), { ts: 200, editedAt: 200, editedByUid: 'viewer' }))
  await assertSucceeds(updateDoc(doc(admin, 'notifications', 'global-note'), { ts: 200, editedAt: 201, editedByUid: 'admin' }))
  await assertFails(updateDoc(doc(admin, 'notifications', 'global-note'), { createdAt: 1, ts: 201, editedAt: 202, editedByUid: 'admin' }))

  // Members can issue only one-recipient game invites. Admin notices and broadcasts
  // are routed through the authenticated server API, not direct client writes.
  await assertSucceeds(setDoc(doc(member, 'notifications', 'member-invite'), {
    scope: 'private', type: 'invite', title: 'Game invite', body: 'Join me', targets: ['private_target'],
    createdByUid: 'member', ts: 300, createdAt: 300, readBy: [],
  }))
  await assertFails(setDoc(doc(member, 'notifications', 'fake-global'), {
    scope: 'global', type: 'global', title: 'Nope', body: 'Nope', targets: [],
    createdByUid: 'member', ts: 300, createdAt: 300, readBy: [],
  }))
  await assertFails(setDoc(doc(admin, 'notifications', 'direct-admin-private'), {
    scope: 'private', type: 'private', title: 'Nope', body: 'Nope', targets: ['admin_peer'],
    createdByUid: 'admin', ts: 300, createdAt: 300, readBy: [],
  }))
  await assertSucceeds(setDoc(doc(operator, 'notifications', 'operator-global'), {
    scope: 'global', type: 'global', title: 'Update', body: 'Open', targets: [],
    createdByUid: 'operator', ts: 300, createdAt: 300, readBy: [],
  }))

  // Site settings and leaderboard deletion are operator-only.
  await assertFails(updateDoc(doc(admin, 'settings', 'global'), { maintenance: true }))
  await assertSucceeds(updateDoc(doc(operator, 'settings', 'global'), { maintenance: true }))
  await assertFails(deleteDoc(doc(admin, 'leaderboards', 'flappy', 'entries', 'member')))

  console.log('Firestore rules smoke passed: server-only registration/secrets, read-only viewers, rank-aware moderation, notification privacy/timestamp safety, and operator-only settings/deletes.')
} finally {
  await Promise.all(testApps.map((app) => app.delete().catch(() => {})))
  await env.cleanup()
}
