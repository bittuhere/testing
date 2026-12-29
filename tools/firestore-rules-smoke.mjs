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
const friendPairRefFor = (firestore, uidA, uidB) => {
  const [first, second] = String(uidA) < String(uidB) ? [String(uidA), String(uidB)] : [String(uidB), String(uidA)]
  return doc(firestore, 'friendRequestPairs', first, 'partners', second)
}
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
      ['legacy_name_member', { username: 'anurag', role: 'member' }],
    ]
    for (const [uid, data] of profiles) await setDoc(doc(db, 'users', uid), { uid, email: `${uid}@example.com`, friendIds: [], ...data })
    await setDoc(doc(db, 'usernames', 'anurag'), { uid: 'legacy_name_member' })
    await setDoc(doc(db, 'friendRequests', 'member-to-private'), {
      from: 'member', fromName: 'player_one', fromRole: 'member', avatarColor: '#FFB400',
      to: 'private_target', toName: 'player_two', toRole: 'member', status: 'pending', ts: 100,
    })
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
  const managedMember = firestoreFor(env.authenticatedContext('managed_member'))
  const legacyNameMember = firestoreFor(env.authenticatedContext('legacy_name_member'))

  // Profiles and username reservations can only be bootstrapped by Render.
  await assertFails(setDoc(doc(member, 'users', 'forged'), { username: 'forged', friendIds: [] }))
  await assertFails(setDoc(doc(member, 'usernames', 'forged'), { uid: 'member', createdAt: 1 }))
  await assertFails(getDoc(doc(member, 'secrets', 'legacy')))
  await assertFails(getDoc(doc(anon, 'users', 'member')))

  // Friend requests are participant-only. New requests and their unordered-pair
  // locks must be created together, with role snapshots from trusted profiles.
  await assertSucceeds(getDoc(doc(member, 'friendRequests', 'member-to-private')))
  await assertSucceeds(getDoc(doc(privateTarget, 'friendRequests', 'member-to-private')))
  await assertFails(getDoc(doc(viewer, 'friendRequests', 'member-to-private')))
  await assertSucceeds(member.collection('friendRequests').where('from', '==', 'member').where('status', '==', 'pending').limit(50).get())
  await assertSucceeds(privateTarget.collection('friendRequests').where('to', '==', 'private_target').where('status', '==', 'pending').limit(50).get())
  await assertFails(viewer.collection('friendRequests').where('status', '==', 'pending').limit(50).get())

  const memberManagedRequest = {
    from: 'member', fromName: 'player_one', fromRole: 'member', avatarColor: '#FFB400',
    to: 'managed_member', toName: 'managed_player', toRole: 'member', status: 'pending', ts: 101,
  }
  const memberManagedReqRef = doc(member, 'friendRequests', 'member-managed-request')
  const memberManagedPairRef = friendPairRefFor(member, 'member', 'managed_member')
  await assertFails(setDoc(doc(member, 'friendRequests', 'member-request-without-lock'), memberManagedRequest))
  const forgedRoleBatch = member.batch()
  forgedRoleBatch.set(doc(member, 'friendRequests', 'member-forged-role'), {
    ...memberManagedRequest, fromRole: 'operator',
  })
  forgedRoleBatch.set(memberManagedPairRef, {
    from: 'member', to: 'managed_member', status: 'pending', requestId: 'member-forged-role', ts: 102,
  })
  await assertFails(forgedRoleBatch.commit())

  const createPairBatch = member.batch()
  createPairBatch.set(memberManagedReqRef, memberManagedRequest)
  createPairBatch.set(memberManagedPairRef, {
    from: 'member', to: 'managed_member', status: 'pending', requestId: 'member-managed-request', ts: 101,
  })
  await assertSucceeds(createPairBatch.commit())

  // An opposite-direction request contends on the same pair lock and cannot
  // replace a pending request with a second pending record.
  const duplicateBatch = managedMember.batch()
  duplicateBatch.set(doc(managedMember, 'friendRequests', 'managed-to-member-duplicate'), {
    from: 'managed_member', fromName: 'managed_player', fromRole: 'member', avatarColor: '#3BD6FF',
    to: 'member', toName: 'player_one', toRole: 'member', status: 'pending', ts: 102,
  })
  duplicateBatch.set(friendPairRefFor(managedMember, 'member', 'managed_member'), {
    from: 'managed_member', to: 'member', status: 'pending', requestId: 'managed-to-member-duplicate', ts: 102,
  })
  await assertFails(duplicateBatch.commit())
  await assertFails(updateDoc(doc(member, 'friendRequests', 'member-to-private'), { fromRole: 'admin' }))

  // Neither resolving a request alone nor accepting without both reciprocal
  // profile writes is authorized. The whole operation must be atomic.
  await assertFails(updateDoc(doc(managedMember, 'friendRequests', 'member-managed-request'), {
    status: 'accepted', resolvedAt: 201,
  }))
  await assertFails(managedMember.runTransaction(async (tx) => {
    const reqRef = doc(managedMember, 'friendRequests', 'member-managed-request')
    const pairRef = friendPairRefFor(managedMember, 'member', 'managed_member')
    await Promise.all([tx.get(reqRef), tx.get(pairRef)])
    tx.update(reqRef, { status: 'accepted', resolvedAt: 202 })
    tx.update(pairRef, { status: 'accepted', resolvedAt: 202 })
  }))
  await assertSucceeds(managedMember.runTransaction(async (tx) => {
    const reqRef = doc(managedMember, 'friendRequests', 'member-managed-request')
    const pairRef = friendPairRefFor(managedMember, 'member', 'managed_member')
    const recipientRef = doc(managedMember, 'users', 'managed_member')
    const senderRef = doc(managedMember, 'users', 'member')
    const [reqSnap, pairSnap, recipientSnap, senderSnap] = await Promise.all([
      tx.get(reqRef), tx.get(pairRef), tx.get(recipientRef), tx.get(senderRef),
    ])
    assert.equal(reqSnap.data().status, 'pending')
    assert.equal(pairSnap.data().status, 'pending')
    const resolvedAt = 203
    tx.update(reqRef, { status: 'accepted', resolvedAt })
    tx.update(pairRef, { status: 'accepted', resolvedAt })
    if (!(recipientSnap.data().friendIds || []).includes('member')) {
      tx.update(recipientRef, { friendIds: firebase.firestore.FieldValue.arrayUnion('member') })
    }
    if (!(senderSnap.data().friendIds || []).includes('managed_member')) {
      tx.update(senderRef, { friendIds: firebase.firestore.FieldValue.arrayUnion('managed_member') })
    }
  }))
  const acceptedRecipient = await getDoc(doc(managedMember, 'users', 'managed_member'))
  const acceptedSender = await getDoc(doc(managedMember, 'users', 'member'))
  assert.ok(acceptedRecipient.data().friendIds.includes('member'))
  assert.ok(acceptedSender.data().friendIds.includes('managed_member'))

  // A pending request from the older random-ID scheme can still be accepted;
  // acceptance backfills its pair lock in the same transaction.
  await assertFails(updateDoc(doc(privateTarget, 'friendRequests', 'member-to-private'), {
    status: 'accepted', resolvedAt: 204,
  }))
  await assertFails(privateTarget.runTransaction(async (tx) => {
    const reqRef = doc(privateTarget, 'friendRequests', 'member-to-private')
    const pairRef = friendPairRefFor(privateTarget, 'member', 'private_target')
    await Promise.all([tx.get(reqRef), tx.get(pairRef)])
    tx.update(reqRef, { status: 'accepted', resolvedAt: 205 })
    tx.set(pairRef, {
      from: 'member', to: 'private_target', status: 'accepted', requestId: 'member-to-private', ts: 100, resolvedAt: 205,
    })
  }))
  await assertSucceeds(privateTarget.runTransaction(async (tx) => {
    const reqRef = doc(privateTarget, 'friendRequests', 'member-to-private')
    const pairRef = friendPairRefFor(privateTarget, 'member', 'private_target')
    const recipientRef = doc(privateTarget, 'users', 'private_target')
    const senderRef = doc(privateTarget, 'users', 'member')
    const [reqSnap, pairSnap, recipientSnap, senderSnap] = await Promise.all([
      tx.get(reqRef), tx.get(pairRef), tx.get(recipientRef), tx.get(senderRef),
    ])
    assert.equal(reqSnap.data().status, 'pending')
    assert.equal(pairSnap.exists, false)
    const resolvedAt = 206
    tx.update(reqRef, { status: 'accepted', resolvedAt })
    tx.set(pairRef, {
      from: 'member', to: 'private_target', status: 'accepted', requestId: 'member-to-private', ts: 100, resolvedAt,
    })
    tx.update(recipientRef, { friendIds: firebase.firestore.FieldValue.arrayUnion('member') })
    tx.update(senderRef, { friendIds: firebase.firestore.FieldValue.arrayUnion('private_target') })
  }))

  // Public/Admin leaderboard role hydration reads current role profiles in
  // document-ID batches (the same query shape used by getLeaderboard).
  const roleBatch = await member.collection('users')
    .where(firebase.firestore.FieldPath.documentId(), 'in', ['member', 'admin', 'viewer'])
    .get()
  const currentRoles = new Map(roleBatch.docs.map((profile) => [profile.id, profile.data().role]))
  assert.equal(currentRoles.get('member'), 'member')
  assert.equal(currentRoles.get('admin'), 'admin')
  assert.equal(currentRoles.get('viewer'), 'viewer')

  // Score writes must follow the app's transactional counter model, preserve or
  // improve best scores, and use the caller's actual role snapshot.
  const memberFlappy = doc(member, 'leaderboards', 'flappy', 'entries', 'member')
  await assertSucceeds(setDoc(memberFlappy, {
    username: 'player_one', avatarColor: '#FFB400', role: 'member', best: 100, plays: 1, ts: 100, bestTs: 100,
  }))
  await assertSucceeds(updateDoc(memberFlappy, { best: 120, plays: 2, ts: 101, bestTs: 101 }))
  await assertFails(updateDoc(memberFlappy, { best: 90, plays: 3, ts: 102 }))
  await assertFails(updateDoc(memberFlappy, { best: 130, plays: 20, ts: 102 }))
  await assertFails(updateDoc(memberFlappy, { role: 'admin', best: 130, plays: 3, ts: 102 }))
  const legacyNamedOwnScore = doc(legacyNameMember, 'leaderboards', 'flappy', 'entries', 'legacy_name_member')
  await assertSucceeds(setDoc(legacyNamedOwnScore, {
    username: 'anurag', avatarColor: '#FFB400', role: 'member', best: 100, plays: 1, ts: 100, bestTs: 100,
  }))
  await assertFails(deleteDoc(legacyNamedOwnScore), 'a legacy operator username must not bypass the profile role')
  await assertFails(setDoc(doc(member, 'leaderboards', 'snake', 'entries', 'member'), {
    username: 'player_one', avatarColor: '#FFB400', role: 'admin', best: 100, plays: 1, ts: 100,
  }))
  await assertSucceeds(setDoc(doc(member, 'leaderboards', 'pacman-campaign-normal', 'entries', 'member'), {
    username: 'player_one', avatarColor: '#FFB400', role: 'member', best: 5000, plays: 1, ts: 100, bestTs: 100,
    mode: 'campaign', difficulty: 'normal', startStage: 1, revived: false, ranked: true,
  }))
  await assertFails(setDoc(doc(member, 'leaderboards', 'pacman-campaign-hard', 'entries', 'member'), {
    username: 'player_one', avatarColor: '#FFB400', role: 'member', best: 5000, plays: 1, ts: 100, bestTs: 100,
    mode: 'campaign', difficulty: 'normal', startStage: 1, revived: false, ranked: true,
  }))

  // Owners may edit profile fields, but cannot elevate themselves or change bans.
  await assertSucceeds(updateDoc(doc(member, 'users', 'member'), { bio: 'Hello arcade' }))
  await assertSucceeds(updateDoc(doc(member, 'users', 'member'), { displayName: 'Native profile name' }))
  await assertFails(updateDoc(doc(member, 'users', 'member'), { username: 'unmanaged_name' }))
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
  await assertFails(updateDoc(doc(viewer, 'notifications', 'global-note'), {
    title: 'Nope', body: 'Nope', contentEditedAt: 203, contentEditedByUid: 'viewer',
  }))
  await assertSucceeds(updateDoc(doc(admin, 'notifications', 'global-note'), {
    title: 'Edited update', body: 'Edited message', contentEditedAt: 204, contentEditedByUid: 'admin',
  }))
  await assertFails(updateDoc(doc(admin, 'notifications', 'invite-note'), {
    title: 'Edited invite', body: 'No', contentEditedAt: 205, contentEditedByUid: 'admin',
  }))
  await assertFails(updateDoc(doc(admin, 'notifications', 'global-note'), {
    title: 'Mixed edit', body: 'No', ts: 250, contentEditedAt: 206, contentEditedByUid: 'admin',
  }))

  // Push preferences are private to the authenticated server APIs.
  await assertFails(getDoc(doc(member, 'pushPreferences', 'member')))
  await assertFails(setDoc(doc(member, 'pushPreferences', 'member'), { mutedDirectMessageSenders: ['admin'] }))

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

  console.log('Firestore rules smoke passed: participant-only friend requests, pair-lock duplicate prevention and atomic reciprocal acceptance (including legacy requests), trusted snapshots plus batched current-role leaderboard hydration, monotonic ranked scores, read-only viewers, rank-aware moderation, notification privacy/content/timestamp safety, server-only push preferences, and operator-only settings/deletes.')
} finally {
  await Promise.all(testApps.map((app) => app.delete().catch(() => {})))
  await env.cleanup()
}
