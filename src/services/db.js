// Arcade Hub — unified data layer
// ─────────────────────────────────────────────────────────────────────────────
// Every backend operation in the app goes through this module.
//   • Firebase mode  (src/config.js has real credentials): Firestore + Firebase Auth
//   • Local Demo Mode (credentials left as YOUR_*): identical API backed by
//     localStorage, so the production build can be tried end-to-end offline.
// All errors are thrown as Error with a human-friendly `.userMessage`.
// ─────────────────────────────────────────────────────────────────────────────
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  linkWithCredential,
  EmailAuthProvider,
} from 'firebase/auth'
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc,
  query, where, orderBy, limit as qLimit, arrayUnion, runTransaction, increment, writeBatch,
  onSnapshot, serverTimestamp, Timestamp,
} from 'firebase/firestore'

import CONFIG, { isFirebaseConfigured } from '../config.js'
import { isPacmanLeaderboardId, PACMAN_LEGACY_BOARD_ID } from '../data/pacmanLeaderboard.js'
import { auth, db, googleProvider } from '../firebase.js'
import {
  normalizeUsername, sha256, verifyPasswordHash,
  avatarColorFor,
} from '../utils/validation.js'

const err = (userMessage, cause) => {
  const e = new Error(cause || userMessage)
  e.userMessage = userMessage
  return e
}

/** Operator check that also honours CONFIG.operators (covers legacy accounts without role set). */
const isOperatorProfile = (cur) =>
  !!cur && (cur.role === 'operator' || CONFIG.operators.includes(normalizeUsername(cur.username || '')))

export const mode = isFirebaseConfigured ? 'firebase' : 'local'

// ════════════════════════════════════════════════════════════════════════════
// LOCAL DEMO BACKEND (localStorage)
// ════════════════════════════════════════════════════════════════════════════
const LS = {
  session: 'ah.local.session',
  users: 'ah.local.users',
  secrets: 'ah.local.secrets',
  usernames: 'ah.local.usernames',
  scores: 'ah.local.scores',
  friendReqs: 'ah.local.friendReqs',
  notifications: 'ah.local.notifications',
  directChats: 'ah.local.directChats',
  directMessages: 'ah.local.directMessages',
  contact: 'ah.local.contact',
  settings: 'ah.local.settings',
}
const lsRead = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch { return fallback }
}
const lsWrite = (key, value) => localStorage.setItem(key, JSON.stringify(value))
// Clear the retired public-lobby cache from browsers when this version loads.
try { localStorage.removeItem('ah.local.globalChat') } catch { /* storage can be unavailable */ }
const lsUsers = () => lsRead(LS.users, {})
const lsSecrets = () => lsRead(LS.secrets, {})
const lsUsernames = () => lsRead(LS.usernames, {})
const uid = () => 'u_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8)
const now = () => Date.now()

// ════════════════════════════════════════════════════════════════════════════
// AUTH & PROFILES
// ════════════════════════════════════════════════════════════════════════════

function publicProfile(p) {
  if (!p) return null
  const { appHash, password, ...rest } = p
  return rest
}

export async function getProfile(uid_) {
  if (!isFirebaseConfigured) return publicProfile(lsUsers()[uid_] || null)
  const snap = await getDoc(doc(db, 'users', uid_))
  return snap.exists() ? { uid: snap.id, ...snap.data() } : null
}

export async function getProfileByUsername(username) {
  const u = normalizeUsername(username)
  if (!isFirebaseConfigured) {
    const uid_ = lsUsernames()[u]
    return uid_ ? publicProfile(lsUsers()[uid_] || null) : null
  }
  const uname = await getDoc(doc(db, 'usernames', u))
  if (!uname.exists()) return null
  return getProfile(uname.data().uid)
}

export async function usernameAvailable(username) {
  const u = normalizeUsername(username)
  if (!isFirebaseConfigured) return !lsUsernames()[u]
  const uname = await getDoc(doc(db, 'usernames', u))
  return !uname.exists()
}

export async function searchProfiles(rawQuery, max = 8) {
  const qtext = normalizeUsername(rawQuery)
  if (!qtext) return []
  if (!isFirebaseConfigured) {
    return Object.values(lsUsers())
      .filter((p) => p.username.startsWith(qtext))
      .slice(0, max)
      .map(publicProfile)
  }
  const col = collection(db, 'usernames')
  const snap = await getDocs(query(col, where('__name__', '>=', qtext), where('__name__', '<=', qtext + ''), qLimit(max)))
  const results = []
  for (const d of snap.docs) {
    const p = await getProfile(d.data().uid)
    if (p) results.push(p)
  }
  return results
}

function buildProfile({ uid: uid_, username, email, provider }) {
  return {
    uid: uid_,
    username: normalizeUsername(username),
    email: String(email || '').toLowerCase(),
    bio: '',
    favoriteGame: '',
    avatarColor: avatarColorFor(username),
    role: CONFIG.operators.includes(normalizeUsername(username)) ? 'operator' : 'user',
    banned: false,
    verified: true,
    provider: provider || 'password',
    createdAt: now(),
    online: true,
    lastSeen: now(),
    friendIds: [],
    stats: { plays: 0, totalScore: 0 },
  }
}

export async function signUpWithEmail({ username, email, password }) {
  const u = normalizeUsername(username)
  const em = String(email || '').trim().toLowerCase()
  if (!(await usernameAvailable(u))) throw err('That username is already taken. Try another one.')

  if (!isFirebaseConfigured) {
    const users = lsUsers()
    const emailTaken = Object.values(users).some((p) => p.email === em)
    if (emailTaken) throw err('An account with that email already exists. Try signing in.')
    const id = uid()
    const profile = buildProfile({ uid: id, username: u, email: em, provider: 'password' })
    users[id] = profile
    lsWrite(LS.users, users)
    const secrets = lsSecrets()
    secrets[id] = { appHash: sha256(password), provider: 'password' } // SHA-256 from day one
    lsWrite(LS.secrets, secrets)
    const un = lsUsernames(); un[u] = id; lsWrite(LS.usernames, un)
    lsWrite(LS.session, id)
    window.dispatchEvent(new Event('ah:auth'))
    return publicProfile(profile)
  }

  // Real signup — Firebase Auth creates the account, we add our own records
  let cred
  try {
    cred = await createUserWithEmailAndPassword(auth, em, password)
  } catch (e) {
    if (e?.code === 'auth/email-already-in-use') throw err('An account with that email already exists. Try signing in.', e)
    if (e?.code === 'auth/invalid-email') throw err('That email address is not valid.', e)
    if (e?.code === 'auth/weak-password') throw err('Password should be at least 6 characters for Firebase.', e)
    throw err(e?.message || 'Could not create your account. Please try again.', e)
  }
  const profile = buildProfile({ uid: cred.user.uid, username: u, email: em, provider: 'password' })
  try {
    await setDoc(doc(db, 'users', cred.user.uid), profile)
    // No client-side password hash — Firebase Auth is the credential store.
    // Legacy appHash (SHA-1) records are verified/migrated server-side only.
    await setDoc(doc(db, 'usernames', u), { uid: cred.user.uid, createdAt: now() })
    // emailIndex is server-side only — the Render server resolves identifiers via users.email (admin).
  } catch (e) {
    // Roll back the auth account so a dangling auth user doesn't block retries
    try { await cred.user.delete() } catch { /* best effort */ }
    throw err('Could not finish setting up your account (profile write failed). Please try again.', e)
  }
  return publicProfile(profile)
}

/**
 * Resolve an identifier (username or email) to { profile, email } without
 * ever creating or probing accounts. Returns null when unknown.
 */
/** Ask the trusted multiplayer server to resolve the identifier and verify the
 * app-level hash (transparently upgrading SHA-1 → SHA-256 on success).
 * The client never reads the secrets collection directly. */
async function verifyPasswordGate(id, password) {
  if (!CONFIG.socketUrl) return { denied: false, email: null }
  try {
    const res = await fetch(`${CONFIG.socketUrl.replace(/\/+$/, '')}/verify-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: id, password }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return { denied: false, email: null, providers: null } // server trouble — Firebase decides
    if (data?.ok === false) return { denied: true, email: null, providers: null }
    return {
      denied: false,
      email: typeof data?.email === 'string' ? data.email : null,
      providers: Array.isArray(data?.providers) ? data.providers : null,
    }
  } catch {
    return { denied: false, email: null, providers: null } // unreachable — Firebase decides
  }
}

export async function signInWithIdentifier(identifier, password) {
  const id = String(identifier || '').trim().toLowerCase()

  if (!isFirebaseConfigured) {
    const users = lsUsers()
    let profile = null
    if (id.includes('@')) profile = Object.values(users).find((p) => p.email === id) || null
    else {
      const uid_ = lsUsernames()[normalizeUsername(id)]
      profile = uid_ ? users[uid_] : null
    }
    if (!profile) throw err('No account found with that username/email.')
    const secret = lsSecrets()[profile.uid]
    if (!secret?.appHash) throw err('This account has no password set. Use “Continue with Google”.')
    const { ok, migratedHash } = verifyPasswordHash(password, secret.appHash)
    if (!ok) throw err('Incorrect password. Please try again.')
    if (migratedHash) { const s = lsSecrets(); s[profile.uid] = { ...secret, appHash: migratedHash }; lsWrite(LS.secrets, s) }
    const users2 = lsUsers()
    users2[profile.uid] = { ...profile, online: true, lastSeen: now() }
    lsWrite(LS.users, users2)
    lsWrite(LS.session, profile.uid)
    window.dispatchEvent(new Event('ah:auth'))
    return publicProfile(users2[profile.uid])
  }

  // Legacy hash gate: the server resolves the identifier and verifies the
  // app-level SHA-1/SHA-256 hash (migrating SHA-1 → SHA-256 transparently),
  // returning the account's email for Firebase Auth. Secrets stay server-side.
  const gate = await verifyPasswordGate(id, password)
  if (gate.denied) throw err('Incorrect password. Please try again.')

  const emailToUse = gate.email || (id.includes('@') ? id : null)
  if (!emailToUse) {
    throw err('Username sign-in can’t reach the Arcade Hub server right now (it may be waking up — try again in ~30 seconds). Or sign in with your email instead.')
  }
  try {
    const cred = await signInWithEmailAndPassword(auth, emailToUse, password)
    const profile = await getProfile(cred.user.uid)
    if (!profile) {
      try { await signOut(auth) } catch { /* ignore */ }
      throw err('Your login works but your Arcade Hub profile is missing. Contact the operator.')
    }
    await updateDoc(doc(db, 'users', profile.uid), { online: true, lastSeen: now() }).catch(() => {})
    return { ...profile, online: true, lastSeen: now() }
  } catch (e) {
    if (e?.userMessage) throw e
    if (e?.code === 'auth/operation-not-allowed') {
      throw err('Email/password sign-in is not enabled on this Firebase project yet. Use Continue with Google.', e)
    }
    if (e?.code === 'auth/too-many-requests') {
      throw err('Too many attempts — wait a minute and try again.', e)
    }
    if (e?.code === 'auth/user-not-found' || e?.code === 'auth/invalid-credential' || e?.code === 'auth/wrong-password' || e?.code === 'auth/invalid-email') {
      const providers = gate?.providers
      if (Array.isArray(providers) && providers.length > 0 && !providers.includes('password')) {
        throw err('This account was created with Google — no password is set for it yet. Use “Continue with Google” to sign in.', e)
      }
      if (Array.isArray(providers) && providers.includes('password')) {
        throw err('Incorrect password. Please try again — or use “Forgot password” to reset it.', e)
      }
      throw err('We couldn’t sign you in with that password. If this account was created with Google, tap “Continue with Google” — otherwise double-check your password (or use “Forgot password”).', e)
    }
    throw err('Could not sign you in. Please try again.', e)
  }
}

export async function signInWithGoogle() {
  if (!isFirebaseConfigured) {
    // Local demo: simulate a Google session that must still pick a username+password
    const id = 'u_google_demo'
    lsWrite(LS.session, id)
    window.dispatchEvent(new Event('ah:auth'))
    return { profile: publicProfile(lsUsers()[id] || null), needsProfile: !lsUsers()[id] }
  }
  let cred
  try {
    cred = await signInWithPopup(auth, googleProvider)
  } catch (e) {
    if (e?.code === 'auth/popup-closed-by-user') throw err('Google sign-in was cancelled.', e)
    if (e?.code === 'auth/popup-blocked') throw err('The popup was blocked. Allow popups for this site and try again.', e)
    throw err(e?.message || 'Google sign-in failed. Please try again.', e)
  }
  const existing = await getProfile(cred.user.uid)
  if (existing) {
    await updateDoc(doc(db, 'users', cred.user.uid), { online: true, lastSeen: now() }).catch(() => {})
    return { profile: existing, needsProfile: false }
  }
  return { profile: null, needsProfile: true }
}

/** After any first-time Google sign-in, the user must still pick a username + password. */
export async function completeGoogleProfile({ username, password }) {
  const u = normalizeUsername(username)
  if (!(await usernameAvailable(u))) throw err('That username is already taken. Try another one.')

  if (!isFirebaseConfigured) {
    const users = lsUsers()
    const id = 'u_google_demo'
    const profile = buildProfile({ uid: id, username: u, email: 'google.demo@gmail.com', provider: 'google' })
    users[id] = profile
    lsWrite(LS.users, users)
    const s = lsSecrets(); s[id] = { appHash: sha256(password), provider: 'google' }; lsWrite(LS.secrets, s)
    const un = lsUsernames(); un[u] = id; lsWrite(LS.usernames, un)
    lsWrite(LS.session, id)
    window.dispatchEvent(new Event('ah:auth'))
    return publicProfile(profile)
  }

  const user = auth.currentUser
  if (!user) throw err('Your Google session expired. Please sign in again.')
  const email = (user.email || '').toLowerCase()
  const profile = buildProfile({ uid: user.uid, username: u, email, provider: 'google' })
  try {
    await setDoc(doc(db, 'users', user.uid), profile)
    await setDoc(doc(db, 'usernames', u), { uid: user.uid, createdAt: now() })
    // emailIndex is server-side only — the Render server resolves identifiers via users.email (admin).
    // Password is linked into Firebase Auth below (linkWithCredential) — nothing else to store.
  } catch (e) {
    throw err('Could not create your profile. Please try again.', e)
  }
  let passwordLinked = true
  try {
    await linkWithCredential(user, EmailAuthProvider.credential(email, password))
  } catch (e) {
    const code = e?.code || ''
    if (code === 'auth/provider-already-linked' || code === 'auth/credential-already-in-use') {
      // Account already had a password — fine, Google + password both work.
    } else if (code === 'auth/weak-password') {
      passwordLinked = false
      console.warn('[auth] Password not linked (too weak). Account works with Google only.')
    } else if (code === 'auth/requires-recent-login') {
      passwordLinked = false
      console.warn('[auth] Password not linked (needs recent login) — sign in with Google to set it again.')
    } else {
      passwordLinked = false
      console.warn('[auth] Password linking failed:', code, e)
    }
  }
  return { ...publicProfile(profile), passwordLinked }
}

export async function signOutUser() {
  const cur = await thisGetCurrent()
  if (cur) {
    if (isFirebaseConfigured) await updateDoc(doc(db, 'users', cur.uid), { online: false, lastSeen: now() }).catch(() => {})
    else { const users = lsUsers(); if (users[cur.uid]) { users[cur.uid].online = false; lsWrite(LS.users, users) } }
  }
  if (isFirebaseConfigured) { await signOut(auth) }
  else { lsWrite(LS.session, null) }
  window.dispatchEvent(new Event('ah:auth'))
}

async function thisGetCurrent() {
  if (!isFirebaseConfigured) {
    const id = lsRead(LS.session, null)
    return id ? publicProfile(lsUsers()[id] || null) : null
  }
  if (!auth.currentUser) return null
  return getProfile(auth.currentUser.uid)
}

/** Subscribe to auth state. Callback receives a full profile or null. Returns unsubscribe. */
export function subscribeAuth(cb) {
  if (!isFirebaseConfigured) {
    const handler = () => thisGetCurrent().then(cb)
    handler()
    window.addEventListener('ah:auth', handler)
    window.addEventListener('storage', handler)
    return () => {
      window.removeEventListener('ah:auth', handler)
      window.removeEventListener('storage', handler)
    }
  }
  return onAuthStateChanged(auth, async (user) => {
    if (!user) return cb(null)
    try { cb(await getProfile(user.uid)) } catch (e) { console.error('[auth] could not load profile:', e); cb(null) }
  })
}

export function getCurrentProfileAsync() { return thisGetCurrent() }

export async function updateMyProfile(partial) {
  const cur = await thisGetCurrent()
  if (!cur) throw err('You must be signed in.')
  const allowed = {}
  for (const key of ['bio', 'favoriteGame', 'avatarColor', 'displayName']) {
    if (partial[key] !== undefined) allowed[key] = partial[key]
  }
  if (allowed.bio !== undefined) allowed.bio = String(allowed.bio).slice(0, 160)
  if (!isFirebaseConfigured) {
    const users = lsUsers()
    users[cur.uid] = { ...users[cur.uid], ...allowed }
    lsWrite(LS.users, users)
    window.dispatchEvent(new Event('ah:auth'))
    return publicProfile(users[cur.uid])
  }
  await updateDoc(doc(db, 'users', cur.uid), allowed)
  return getProfile(cur.uid)
}

export async function setPresence(online) {
  const cur = await thisGetCurrent()
  if (!cur) return
  const payload = { online: !!online, lastSeen: now() }
  if (isFirebaseConfigured) await updateDoc(doc(db, 'users', cur.uid), payload).catch(() => {})
  else { const users = lsUsers(); if (users[cur.uid]) { users[cur.uid] = { ...users[cur.uid], ...payload }; lsWrite(LS.users, users) } }
}

// ════════════════════════════════════════════════════════════════════════════
// LEADERBOARDS
// ════════════════════════════════════════════════════════════════════════════
function cleanScoreMetadata(metadata = {}) {
  const clean = {}
  if (['campaign', 'endless'].includes(metadata.mode)) clean.mode = metadata.mode
  if (['easy', 'normal', 'hard', 'hardcore'].includes(metadata.difficulty)) clean.difficulty = metadata.difficulty
  if (Number.isFinite(Number(metadata.startStage))) clean.startStage = Math.max(1, Math.min(5, Math.floor(Number(metadata.startStage))))
  if (typeof metadata.revived === 'boolean') clean.revived = metadata.revived
  if (typeof metadata.ranked === 'boolean') clean.ranked = metadata.ranked
  if (['victory', 'gameover'].includes(metadata.result)) clean.result = metadata.result
  if (Number.isFinite(Number(metadata.levelReached))) clean.levelReached = Math.max(1, Math.min(999, Math.floor(Number(metadata.levelReached))))
  return clean
}

function validPacmanScoreMetadata(gameId, metadata) {
  if (!isPacmanLeaderboardId(gameId)) return true
  const [, modeId, difficultyId] = gameId.split('-')
  return metadata.mode === modeId
    && metadata.difficulty === difficultyId
    && metadata.startStage === 1
    && metadata.revived === false
    && metadata.ranked === true
}

export async function submitScore(gameId, score, metadata = {}) {
  if (gameId === PACMAN_LEGACY_BOARD_ID) throw err('The legacy Pac-Man board is archived and read-only.')
  const value = Math.floor(Number(score) || 0)
  if (value < 0 || value > 10_000_000) throw err('That score does not look valid.')
  const scoreMeta = cleanScoreMetadata(metadata)
  if (!validPacmanScoreMetadata(gameId, scoreMeta)) {
    throw err('Only Stage 1, non-revived Pac-Man runs on a preset difficulty can enter ranked boards.')
  }
  const cur = await thisGetCurrent()
  if (!cur) throw err('Sign in to save your score to the leaderboard.')
  if (cur.banned) throw err('Your account is banned, so scores cannot be saved.')

  if (!isFirebaseConfigured) {
    const scores = lsRead(LS.scores, [])
    const entry = scores.find((s) => s.gameId === gameId && s.uid === cur.uid)
    const prevBest = entry?.best || 0
    const isNewBest = value > prevBest
    const stamp = now()
    if (entry) {
      entry.best = Math.max(prevBest, value)
      entry.plays = (entry.plays || 0) + 1
      entry.ts = stamp
      entry.username = cur.username
      entry.avatarColor = cur.avatarColor
      if (isNewBest) Object.assign(entry, scoreMeta, { bestTs: stamp })
    } else {
      scores.push({ gameId, uid: cur.uid, username: cur.username, avatarColor: cur.avatarColor, best: value, plays: 1, ts: stamp, bestTs: stamp, ...scoreMeta })
    }
    lsWrite(LS.scores, scores)
    return { best: Math.max(prevBest, value), isNewBest, plays: entry ? entry.plays : 1 }
  }

  const ref = doc(db, 'leaderboards', gameId, 'entries', cur.uid)
  const result = await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    const prev = snap.exists() ? snap.data() : null
    const prevBest = prev?.best || 0
    const isNewBest = value > prevBest
    const stamp = now()
    const next = {
      username: cur.username,
      avatarColor: cur.avatarColor || avatarColorFor(cur.username),
      best: Math.max(prevBest, value),
      plays: increment(1),
      ts: stamp,
    }
    if (!prev || isNewBest) Object.assign(next, scoreMeta, { bestTs: stamp })
    tx.set(ref, next, { merge: true })
    return { best: Math.max(prevBest, value), isNewBest }
  })
  await updateDoc(doc(db, 'users', cur.uid), {
    'stats.plays': increment(1),
    'stats.totalScore': increment(value),
  }).catch(() => {})
  return { ...result, plays: undefined }
}

export async function getLeaderboard(gameId, max = 100) {
  const byBestThenFirstRecord = (a, b) =>
    (Number(b.best) || 0) - (Number(a.best) || 0)
    || (Number(a.bestTs || a.ts) || 0) - (Number(b.bestTs || b.ts) || 0)
  if (!isFirebaseConfigured) {
    return lsRead(LS.scores, [])
      .filter((s) => s.gameId === gameId)
      .sort(byBestThenFirstRecord)
      .slice(0, max)
  }
  const col = collection(db, 'leaderboards', gameId, 'entries')
  const snap = await getDocs(query(col, orderBy('best', 'desc'), qLimit(200)))
  return snap.docs
    .map((d) => ({ uid: d.id, ...d.data() }))
    .sort(byBestThenFirstRecord)
    .slice(0, max)
}

/** Read one player's entry from any public leaderboard category. */
export async function getPlayerGameStat(uid_, gameId) {
  if (!uid_ || !gameId) return null
  if (!isFirebaseConfigured) {
    const entry = lsRead(LS.scores, []).find((s) => s.gameId === gameId && s.uid === uid_)
    return entry ? { ...entry } : null
  }
  const snap = await getDoc(doc(db, 'leaderboards', gameId, 'entries', uid_))
  return snap.exists() ? { uid: uid_, ...snap.data() } : null
}

export async function getMyGameStat(gameId) {
  const cur = await thisGetCurrent()
  return cur ? getPlayerGameStat(cur.uid, gameId) : null
}

// ════════════════════════════════════════════════════════════════════════════
// FRIENDS
// ════════════════════════════════════════════════════════════════════════════
export async function listFriendIds() {
  const cur = await thisGetCurrent()
  if (!cur) return []
  if (!isFirebaseConfigured) return lsUsers()[cur.uid]?.friendIds || []
  const snap = await getDoc(doc(db, 'users', cur.uid))
  return snap.exists() ? (snap.data().friendIds || []) : []
}

export async function listFriends() {
  const ids = await listFriendIds()
  const out = []
  for (const id of ids) { const p = await getProfile(id); if (p) out.push(p) }
  return out
}

export async function sendFriendRequest(targetUsername) {
  const cur = await thisGetCurrent()
  if (!cur) throw err('Sign in to add friends.')
  const target = await getProfileByUsername(targetUsername)
  if (!target) throw err('No player with that username exists.')
  if (target.uid === cur.uid) throw err('You cannot add yourself.')
  const ids = await listFriendIds()
  if (ids.includes(target.uid)) throw err('You are already friends with ' + target.username + '.')

  if (!isFirebaseConfigured) {
    const reqs = lsRead(LS.friendReqs, [])
    const dup = reqs.find((r) => r.status === 'pending' &&
      ((r.from === cur.uid && r.to === target.uid) || (r.from === target.uid && r.to === cur.uid)))
    if (dup) throw err('A friend request is already pending between you two.')
    reqs.push({ id: uid(), from: cur.uid, fromName: cur.username, avatarColor: cur.avatarColor, to: target.uid, toName: target.username, status: 'pending', ts: now() })
    lsWrite(LS.friendReqs, reqs)
    window.dispatchEvent(new Event('ah:friends'))
    return { ok: true }
  }
  const dup = await getDocs(query(collection(db, 'friendRequests'), where('from', '==', cur.uid), where('to', '==', target.uid), where('status', '==', 'pending'), qLimit(1)))
  if (!dup.empty) throw err('You already sent them a request. Waiting for a reply.')
  await addDoc(collection(db, 'friendRequests'), {
    from: cur.uid, fromName: cur.username, avatarColor: cur.avatarColor || avatarColorFor(cur.username),
    to: target.uid, toName: target.username, status: 'pending', ts: now(),
  })
  return { ok: true }
}

export async function listFriendRequests() {
  const cur = await thisGetCurrent()
  if (!cur) return { incoming: [], outgoing: [] }
  if (!isFirebaseConfigured) {
    const reqs = lsRead(LS.friendReqs, [])
    return {
      incoming: reqs.filter((r) => r.to === cur.uid && r.status === 'pending'),
      outgoing: reqs.filter((r) => r.from === cur.uid && r.status === 'pending'),
    }
  }
  const col = collection(db, 'friendRequests')
  const [inc, out] = await Promise.all([
    getDocs(query(col, where('to', '==', cur.uid), where('status', '==', 'pending'), qLimit(50))),
    getDocs(query(col, where('from', '==', cur.uid), where('status', '==', 'pending'), qLimit(50))),
  ])
  return {
    incoming: inc.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.ts - a.ts),
    outgoing: out.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.ts - a.ts),
  }
}

export async function respondFriendRequest(requestId, accept) {
  const cur = await thisGetCurrent()
  if (!cur) throw err('Sign in required.')
  if (!isFirebaseConfigured) {
    const reqs = lsRead(LS.friendReqs, [])
    const req = reqs.find((r) => r.id === requestId)
    if (!req || req.to !== cur.uid) throw err('Request not found.')
    req.status = accept ? 'accepted' : 'declined'
    if (accept) {
      const users = lsUsers()
      for (const [id, p] of Object.entries(users)) {
        if (id === req.from || id === req.to) {
          const other = id === req.from ? req.to : req.from
          if (!(p.friendIds || []).includes(other)) p.friendIds = [...(p.friendIds || []), other]
        }
      }
      lsWrite(LS.users, users)
    }
    lsWrite(LS.friendReqs, reqs)
    window.dispatchEvent(new Event('ah:friends'))
    window.dispatchEvent(new Event('ah:auth'))
    return { ok: true }
  }
  const reqRef = doc(db, 'friendRequests', requestId)
  const snap = await getDoc(reqRef)
  if (!snap.exists()) throw err('Request not found.')
  const req = snap.data()
  if (req.to !== cur.uid) throw err('This request is not addressed to you.')
  await updateDoc(reqRef, { status: accept ? 'accepted' : 'declined', resolvedAt: now() })
  if (accept) {
    const meRef = doc(db, 'users', req.to)
    const themRef = doc(db, 'users', req.from)
    await updateDoc(meRef, { friendIds: arrayUnion(req.from) })
    await updateDoc(themRef, { friendIds: arrayUnion(req.to) })
  }
  return { ok: true }
}

export async function removeFriend(friendUid) {
  const cur = await thisGetCurrent()
  if (!cur) throw err('Sign in required.')
  if (!isFirebaseConfigured) {
    const users = lsUsers()
    for (const id of [cur.uid, friendUid]) {
      if (users[id]) users[id].friendIds = (users[id].friendIds || []).filter((x) => x !== (id === cur.uid ? friendUid : cur.uid))
    }
    lsWrite(LS.users, users)
    window.dispatchEvent(new Event('ah:auth'))
    return
  }
  const meRef = doc(db, 'users', cur.uid)
  const themRef = doc(db, 'users', friendUid)
  const [me, them] = await Promise.all([getDoc(meRef), getDoc(themRef)])
  if (me.exists()) await updateDoc(meRef, { friendIds: (me.data().friendIds || []).filter((x) => x !== friendUid) })
  if (them.exists()) await updateDoc(themRef, { friendIds: (them.data().friendIds || []).filter((x) => x !== cur.uid) })
}

// ════════════════════════════════════════════════════════════════════════════
// FRIEND-ONLY DIRECT MESSAGES
// ════════════════════════════════════════════════════════════════════════════
const DIRECT_MESSAGE_MAX = 500
const DIRECT_MESSAGE_WINDOW = 200
const directChatId = (a, b) => [String(a), String(b)].sort().map((part) => `${part.length}_${part}`).join('__')
const toMillis = (value) => typeof value === 'number' ? value : value?.toMillis?.()

function normalizeDirectChat(id, data) {
  return {
    id,
    members: Array.isArray(data.members) ? data.members.map(String) : [],
    lastMessage: String(data.lastMessage || '').slice(0, 180),
    lastSenderUid: String(data.lastSenderUid || ''),
    createdAt: toMillis(data.createdAt) || now(),
    updatedAt: toMillis(data.updatedAt) || toMillis(data.createdAt) || now(),
  }
}

function normalizeDirectMessage(id, data) {
  const color = String(data.avatarColor || '')
  return {
    id,
    senderUid: String(data.senderUid || ''),
    senderName: String(data.senderName || 'player').slice(0, 20),
    avatarColor: /^#[0-9a-f]{3,8}$/i.test(color) ? color : '#3BD6FF',
    text: String(data.text || '').slice(0, DIRECT_MESSAGE_MAX),
    createdAt: toMillis(data.createdAt) || now(),
  }
}

function localDirectChats() {
  const stored = lsRead(LS.directChats, [])
  return (Array.isArray(stored) ? stored : [])
    .filter((chat) => chat && typeof chat === 'object' && Array.isArray(chat.members))
    .map((chat) => normalizeDirectChat(chat.id, chat))
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

async function assertMutualFriends(uidA, uidB) {
  if (!uidA || !uidB || uidA === uidB) throw err('Choose one of your friends to message.')
  if (!isFirebaseConfigured) {
    const users = lsUsers()
    const a = users[uidA]
    const b = users[uidB]
    if (!(a?.friendIds || []).includes(uidB) || !(b?.friendIds || []).includes(uidA)) {
      throw err('Direct messages are only available between accepted friends.')
    }
    if (a.banned) throw err('This account cannot send messages.')
    return { a, b }
  }
  const [a, b] = await Promise.all([getProfile(uidA), getProfile(uidB)])
  if (!(a?.friendIds || []).includes(uidB) || !(b?.friendIds || []).includes(uidA)) {
    throw err('Direct messages are only available between accepted friends.')
  }
  if (a.banned) throw err('This account cannot send messages.')
  return { a, b }
}

/** Find or create the single direct conversation shared by two accepted friends. */
export async function getOrCreateDirectChat(friendUid) {
  const cur = await thisGetCurrent()
  if (!cur) throw err('Sign in to message your friends.')
  if (cur.banned) throw err('This account cannot send messages.')
  const { a, b } = await assertMutualFriends(cur.uid, friendUid)
  const id = directChatId(cur.uid, friendUid)
  const members = [String(cur.uid), String(friendUid)].sort()

  if (!isFirebaseConfigured) {
    const chats = localDirectChats()
    const found = chats.find((chat) => chat.id === id)
    if (found) return found
    const stamp = now()
    const created = { id, members, createdAt: stamp, updatedAt: stamp, lastMessageAt: stamp, lastMessage: '', lastSenderUid: '' }
    lsWrite(LS.directChats, [...chats, created])
    window.dispatchEvent(new Event('ah:direct-chat'))
    return normalizeDirectChat(id, created)
  }

  const ref = doc(db, 'directChats', id)
  const stamp = serverTimestamp()
  const chat = { members, createdAt: stamp, updatedAt: stamp, lastMessageAt: stamp, lastMessage: '', lastSenderUid: '' }
  // A member-only ruleset correctly denies GET on a non-existent document. Try
  // the allowed create directly; if it already exists, the update is denied by
  // rules and the member can then read the existing thread.
  try {
    await setDoc(ref, chat)
    const createdAt = now()
    return normalizeDirectChat(id, { ...chat, createdAt, updatedAt: createdAt, lastMessageAt: createdAt })
  } catch (createError) {
    try {
      const existing = await getDoc(ref)
      if (existing.exists()) return normalizeDirectChat(existing.id, existing.data())
    } catch { /* preserve the create error if no member-readable thread exists */ }
    throw createError
  }
}

/** Live conversation list for one signed-in player. */
export function subscribeDirectChats(uid_, onChats, onError = () => {}) {
  if (!uid_) {
    onChats([])
    return () => {}
  }
  if (!isFirebaseConfigured) {
    const notify = () => onChats(localDirectChats().filter((chat) => chat.members.includes(uid_)))
    notify()
    window.addEventListener('ah:direct-chat', notify)
    window.addEventListener('storage', notify)
    return () => {
      window.removeEventListener('ah:direct-chat', notify)
      window.removeEventListener('storage', notify)
    }
  }
  const chatsQuery = query(collection(db, 'directChats'), where('members', 'array-contains', uid_))
  return onSnapshot(chatsQuery, (snap) => {
    const chats = snap.docs.map((item) => normalizeDirectChat(item.id, item.data())).sort((a, b) => b.updatedAt - a.updatedAt)
    onChats(chats)
  }, onError)
}

/** Live newest messages in one member-only friend conversation. */
export function subscribeDirectMessages(chatId, onMessages, onError = () => {}) {
  if (!chatId) {
    onMessages([])
    return () => {}
  }
  if (!isFirebaseConfigured) {
    const notify = () => {
      const all = lsRead(LS.directMessages, {})
      const messages = Array.isArray(all?.[chatId]) ? all[chatId] : []
      onMessages(messages.slice(-DIRECT_MESSAGE_WINDOW).map((item) => normalizeDirectMessage(item.id, item)))
    }
    notify()
    window.addEventListener('ah:direct-chat', notify)
    window.addEventListener('storage', notify)
    return () => {
      window.removeEventListener('ah:direct-chat', notify)
      window.removeEventListener('storage', notify)
    }
  }
  const messagesQuery = query(collection(db, 'directChats', chatId, 'messages'), orderBy('createdAt', 'desc'), qLimit(DIRECT_MESSAGE_WINDOW))
  return onSnapshot(messagesQuery, (snap) => {
    onMessages(snap.docs.map((item) => normalizeDirectMessage(item.id, item.data())).reverse())
  }, onError)
}

export async function sendDirectMessage(friendUid, rawText) {
  const cur = await thisGetCurrent()
  if (!cur) throw err('Sign in to message your friends.')
  if (cur.banned) throw err('This account cannot send messages.')
  const text = String(rawText || '').trim().replace(/\r\n?/g, '\n')
  if (!text) throw err('Write a message before sending.')
  if (text.length > DIRECT_MESSAGE_MAX) throw err(`Messages are limited to ${DIRECT_MESSAGE_MAX} characters.`)
  const chat = await getOrCreateDirectChat(friendUid)
  const message = {
    senderUid: cur.uid,
    senderName: String(cur.username || 'player').slice(0, 20),
    avatarColor: String(cur.avatarColor || avatarColorFor(cur.username || 'player')).slice(0, 16),
    text,
  }
  const preview = text.slice(0, 180)

  if (!isFirebaseConfigured) {
    const all = lsRead(LS.directMessages, {})
    const existing = Array.isArray(all?.[chat.id]) ? all[chat.id] : []
    const stamp = now()
    const stored = [...existing, { id: uid(), ...message, createdAt: stamp }].slice(-DIRECT_MESSAGE_WINDOW)
    all[chat.id] = stored
    lsWrite(LS.directMessages, all)
    const chats = localDirectChats().map((item) => item.id === chat.id
      ? { ...item, updatedAt: stamp, lastMessageAt: stamp, lastMessage: preview, lastSenderUid: cur.uid }
      : item)
    lsWrite(LS.directChats, chats)
    window.dispatchEvent(new Event('ah:direct-chat'))
    return normalizeDirectMessage(stored.at(-1).id, stored.at(-1))
  }

  const chatRef = doc(db, 'directChats', chat.id)
  const messageRef = doc(collection(db, 'directChats', chat.id, 'messages'))
  const batch = writeBatch(db)
  batch.set(messageRef, { ...message, createdAt: serverTimestamp() })
  batch.update(chatRef, {
    lastMessage: preview,
    lastMessageAt: serverTimestamp(),
    lastSenderUid: cur.uid,
    updatedAt: serverTimestamp(),
  })
  await batch.commit()
  return { id: messageRef.id, ...message, createdAt: now() }
}

// ════════════════════════════════════════════════════════════════════════════
// NOTIFICATIONS (global broadcast + private targeted)
// ════════════════════════════════════════════════════════════════════════════
export async function sendGlobalNotification({ title, body }) {
  const cur = await thisGetCurrent()
  if (!isOperatorProfile(cur)) throw err('Only the operator can broadcast global notifications.')
  const note = {
    scope: 'global', targets: [], title: String(title).slice(0, 120), body: String(body).slice(0, 500),
    createdBy: cur.username, ts: now(), readBy: [],
  }
  if (!isFirebaseConfigured) {
    const all = lsRead(LS.notifications, [])
    all.push({ id: uid(), ...note })
    lsWrite(LS.notifications, all)
    window.dispatchEvent(new Event('ah:notifications'))
    return
  }
  await addDoc(collection(db, 'notifications'), note)
}

export async function sendPrivateNotification({ targetUids, title, body, type = 'private' }) {
  const cur = await thisGetCurrent()
  if (!cur) throw err('Sign in required.')
  const targets = [...new Set(targetUids)].filter(Boolean)
  if (!targets.length) throw err('Pick at least one player.')
  const note = {
    scope: 'private', targets, type, title: String(title).slice(0, 120), body: String(body).slice(0, 500),
    createdBy: cur.username, ts: now(), readBy: [],
  }
  if (!isFirebaseConfigured) {
    const all = lsRead(LS.notifications, [])
    all.push({ id: uid(), ...note })
    lsWrite(LS.notifications, all)
    window.dispatchEvent(new Event('ah:notifications'))
    return
  }
  await addDoc(collection(db, 'notifications'), note)
}

/** Game invite notification — sent from the Friends page. */
export async function sendGameInvite({ targetUid, gameId, gameName, roomCode }) {
  const cur = await thisGetCurrent()
  if (!cur) throw err('Sign in to invite players.')
  const note = {
    scope: 'private', targets: [targetUid], type: 'invite',
    title: `${cur.username} invited you to play ${gameName}`,
    body: roomCode ? `Tap to join the match. Room code: ${roomCode}` : `Tap to open ${gameName} and create a room to play together.`,
    roomCode: roomCode || null, gameId,
    createdBy: cur.username, ts: now(), readBy: [],
  }
  if (!isFirebaseConfigured) {
    const all = lsRead(LS.notifications, [])
    all.push({ id: uid(), ...note })
    lsWrite(LS.notifications, all)
    window.dispatchEvent(new Event('ah:notifications'))
    return
  }
  await addDoc(collection(db, 'notifications'), note)
}

export async function listMyNotifications(max = 60) {
  const cur = await thisGetCurrent()
  if (!cur) return { global: [], private: [] }
  const cutoff = now() - 90 * 24 * 60 * 60 * 1000
  if (!isFirebaseConfigured) {
    const all = lsRead(LS.notifications, []).filter((n) => n.ts >= cutoff)
    return {
      global: all.filter((n) => n.scope === 'global').sort((a, b) => b.ts - a.ts).slice(0, max),
      private: all.filter((n) => n.scope === 'private' && (n.targets || []).includes(cur.uid)).sort((a, b) => b.ts - a.ts).slice(0, max),
    }
  }
  const col = collection(db, 'notifications')
  const [g, p] = await Promise.all([
    getDocs(query(col, where('scope', '==', 'global'), qLimit(max))),
    getDocs(query(col, where('targets', 'array-contains', cur.uid), qLimit(max))),
  ])
  const norm = (d) => ({ id: d.id, ...d.data() })
  return {
    global: g.docs.map(norm).filter((n) => n.ts >= cutoff).sort((a, b) => b.ts - a.ts),
    private: p.docs.map(norm).filter((n) => n.ts >= cutoff).sort((a, b) => b.ts - a.ts),
  }
}

export async function markNotificationsRead(scope) {
  const cur = await thisGetCurrent()
  if (!cur) return
  const { global, private: priv } = await listMyNotifications(100)
  const mine = scope === 'global' ? global : scope === 'private' ? priv : [...global, ...priv]
  const unread = mine.filter((n) => !(n.readBy || []).includes(cur.uid))
  if (!isFirebaseConfigured) {
    const all = lsRead(LS.notifications, [])
    for (const n of all) {
      const inScope = scope === 'all' || n.scope === scope
      if (inScope && !(n.readBy || []).includes(cur.uid)) n.readBy = [...(n.readBy || []), cur.uid]
    }
    lsWrite(LS.notifications, all)
    window.dispatchEvent(new Event('ah:notifications'))
    return
  }
  const batch = writeBatch(db)
  for (const n of unread.slice(0, 400)) {
    if (n.id) batch.update(doc(db, 'notifications', n.id), { readBy: arrayUnion(cur.uid) })
  }
  await batch.commit().catch(() => {})
  invalidateUnreadBadgeCache()
}

/** Optimistic auto-read: mark a known list of ids read in one batch (no re-fetch). */
export async function markNotificationsReadByIds(ids) {
  const cur = await thisGetCurrent()
  if (!cur || !ids?.length) return
  const unique = [...new Set(ids.filter(Boolean))].slice(0, 450)
  if (unique.length === 0) return
  if (!isFirebaseConfigured) {
    const setIds = new Set(unique)
    const all = lsRead(LS.notifications, [])
    for (const n of all) {
      if (setIds.has(n.id) && !(n.readBy || []).includes(cur.uid)) n.readBy = [...(n.readBy || []), cur.uid]
    }
    lsWrite(LS.notifications, all)
    window.dispatchEvent(new Event('ah:notifications'))
    return
  }
  const batch = writeBatch(db)
  for (const id of unique) batch.update(doc(db, 'notifications', id), { readBy: arrayUnion(cur.uid) })
  await batch.commit().catch(() => {})
  invalidateUnreadBadgeCache()
  window.dispatchEvent(new Event('ah:notifications'))
}

/**
 * Permanently delete notifications by id (invite cleanup).
 * Only the invitee may delete their own game invites (enforced by Firestore
 * rules: type == 'invite' AND the caller is in targets) — the operator may
 * delete anything. Local/demo mode mirrors this with a straight id filter.
 */
export async function deleteNotificationsByIds(ids) {
  const cur = await thisGetCurrent()
  if (!cur) throw err('Sign in required.')
  const unique = [...new Set((ids || []).filter(Boolean))].slice(0, 400)
  if (unique.length === 0) return { ok: true, deleted: 0 }
  if (!isFirebaseConfigured) {
    const set = new Set(unique)
    const all = lsRead(LS.notifications, [])
    const kept = all.filter((n) => !set.has(n.id))
    lsWrite(LS.notifications, kept)
    window.dispatchEvent(new Event('ah:notifications'))
    return { ok: true, deleted: all.length - kept.length }
  }
  const batch = writeBatch(db)
  for (const id of unique) batch.delete(doc(db, 'notifications', id))
  await batch.commit()
  invalidateUnreadBadgeCache()
  window.dispatchEvent(new Event('ah:notifications'))
  return { ok: true, deleted: unique.length }
}

// Module-level stale-while-revalidate cache — the navbar badge should never
// re-hit Firestore more than once every 60s no matter who calls it.
let badgeCache = { uid: null, at: 0, value: 0 }

export async function unreadNotificationCount() {
  const cur = await thisGetCurrent()
  if (!cur) return 0
  if (!isFirebaseConfigured) {
    const all = lsRead(LS.notifications, [])
    return all.filter((n) => !(n.readBy || []).includes(cur.uid) && (n.scope === 'global' || (n.targets || []).includes(cur.uid))).length
  }
  const nowTs = now()
  if (badgeCache.uid === cur.uid && nowTs - badgeCache.at < 60_000) return badgeCache.value
  // Minimal fetch: latest 25 global + latest 25 private (vs 100+100 before).
  // readBy arrays can't be filtered server-side, so membership is checked client-side.
  const col = collection(db, 'notifications')
  const cutoff = nowTs - 90 * 24 * 3600 * 1000
  const [g, p] = await Promise.all([
    getDocs(query(col, where('scope', '==', 'global'), qLimit(25))),
    getDocs(query(col, where('targets', 'array-contains', cur.uid), qLimit(25))),
  ])
  const count = [...g.docs, ...p.docs].filter((d) => {
    const data = d.data()
    return (data.ts || 0) >= cutoff && !(data.readBy || []).includes(cur.uid)
  }).length
  badgeCache = { uid: cur.uid, at: nowTs, value: count }
  return count
}

/** Bust the cached badge count (e.g. right after marking notifications read). */
export function invalidateUnreadBadgeCache() { badgeCache = { uid: null, at: 0, value: 0 } }

// ════════════════════════════════════════════════════════════════════════════
// SETTINGS / MAINTENANCE (operator)
// ════════════════════════════════════════════════════════════════════════════
export async function getSiteSettings() {
  if (!isFirebaseConfigured) return { maintenance: false, announcement: '', ...lsRead(LS.settings, {}) }
  const snap = await getDoc(doc(db, 'settings', 'global'))
  return snap.exists() ? snap.data() : { maintenance: false, announcement: '' }
}

export async function setSiteSettings(partial) {
  const cur = await thisGetCurrent()
  if (!isOperatorProfile(cur)) throw err('Only the operator can change site settings.')
  if (!isFirebaseConfigured) {
    const next = { ...lsRead(LS.settings, {}), ...partial, updatedAt: now() }
    lsWrite(LS.settings, next)
    window.dispatchEvent(new Event('ah:settings'))
    return next
  }
  await setDoc(doc(db, 'settings', 'global'), { ...partial, updatedAt: now() }, { merge: true })
  return getSiteSettings()
}

// ════════════════════════════════════════════════════════════════════════════
// CONTACT
// ════════════════════════════════════════════════════════════════════════════
export async function saveContactMessage({ name, email, subject, message }) {
  const doc_ = {
    name: String(name || '').slice(0, 120), email: String(email || '').slice(0, 200),
    subject: String(subject || '').slice(0, 160), message: String(message || '').slice(0, 2000),
    ts: now(),
  }
  const cur = await thisGetCurrent().catch(() => null)
  if (cur) doc_.uid = cur.uid
  if (!isFirebaseConfigured) {
    const all = lsRead(LS.contact, [])
    all.unshift({ id: uid(), ...doc_ })
    lsWrite(LS.contact, all.slice(0, 200))
    return doc_
  }
  await addDoc(collection(db, 'contactMessages'), doc_)
  return doc_
}

// ════════════════════════════════════════════════════════════════════════════
// ADMIN (operator only — enforced by UI + Firestore rules)
// ════════════════════════════════════════════════════════════════════════════
async function requireOperator() {
  const cur = await thisGetCurrent()
  if (!isOperatorProfile(cur)) throw err('This area is restricted to the operator.')
  return cur
}

export async function adminListUsers({ search = '', max = 60 } = {}) {
  await requireOperator()
  const qtext = String(search || '').trim().toLowerCase()
  if (!isFirebaseConfigured) {
    let users = Object.values(lsUsers()).map(publicProfile)
    if (qtext) users = users.filter((u) => u.username.includes(qtext) || (u.email || '').includes(qtext))
    return users.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, max)
  }
  if (qtext) {
    const snap = await getDocs(query(collection(db, 'usernames'), where('__name__', '>=', qtext), where('__name__', '<=', qtext + ''), qLimit(max)))
    const out = []
    for (const d of snap.docs) { const p = await getProfile(d.data().uid); if (p) out.push(p) }
    return out
  }
  const snap = await getDocs(query(collection(db, 'users'), qLimit(max)))
  return snap.docs.map((d) => ({ uid: d.id, ...d.data() })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
}

export async function adminSetBanned(uid_, banned) {
  await requireOperator()
  if (!isFirebaseConfigured) {
    const users = lsUsers(); if (users[uid_]) { users[uid_].banned = !!banned; users[uid_].online = !banned }
    lsWrite(LS.users, users); return
  }
  await updateDoc(doc(db, 'users', uid_), { banned: !!banned, ...(banned ? { online: false } : {}) })
}

export async function adminDeleteUser(uid_) {
  await requireOperator()
  if (!isFirebaseConfigured) {
    const users = lsUsers(); const victim = users[uid_]
    delete users[uid_]; lsWrite(LS.users, users)
    if (victim) { const un = lsUsernames(); delete un[victim.username]; lsWrite(LS.usernames, un) }
    const secrets = lsSecrets(); delete secrets[uid_]; lsWrite(LS.secrets, secrets)
    return
  }
  const profile = await getProfile(uid_)
  await deleteDoc(doc(db, 'users', uid_))
  await deleteDoc(doc(db, 'secrets', uid_)).catch(() => {}) // needs service account — handled by server on next login; harmless no-op if denied
  if (profile?.username) await deleteDoc(doc(db, 'usernames', profile.username)).catch(() => {})
  return { note: 'Firestore records deleted. Delete the Firebase Auth user (and any secrets doc) from the Firebase Console, or via the Render service account.' }
}

export async function adminLeaderboardSnapshot() {
  await requireOperator()
  if (!isFirebaseConfigured) {
    const all = lsRead(LS.scores, [])
    const byGame = {}
    for (const s of all) {
      byGame[s.gameId] = byGame[s.gameId] || { entries: 0, plays: 0, top: 0 }
      byGame[s.gameId].entries += 1
      byGame[s.gameId].plays += s.plays || 1
      byGame[s.gameId].top = Math.max(byGame[s.gameId].top, s.best)
    }
    return byGame
  }
  const games = ['flappy', 'snake', 'dino', 'pacman']
  const out = {}
  for (const g of games) {
    const snap = await getDocs(collection(db, 'leaderboards', g, 'entries'))
    const arr = snap.docs.map((d) => d.data())
    out[g] = {
      entries: arr.length,
      plays: arr.reduce((a, b) => a + (b.plays || 0), 0),
      top: arr.reduce((a, b) => Math.max(a, b.best || 0), 0),
    }
  }
  return out
}

export async function adminDeleteLeaderboardEntry(gameId, uid_) {
  await requireOperator()
  if (!isFirebaseConfigured) {
    lsWrite(LS.scores, lsRead(LS.scores, []).filter((s) => !(s.gameId === gameId && s.uid === uid_)))
    return
  }
  await deleteDoc(doc(db, 'leaderboards', gameId, 'entries', uid_))
}

export async function adminClearLeaderboard(gameId) {
  await requireOperator()
  if (!isFirebaseConfigured) {
    lsWrite(LS.scores, lsRead(LS.scores, []).filter((s) => s.gameId !== gameId))
    return
  }
  const snap = await getDocs(collection(db, 'leaderboards', gameId, 'entries'))
  const batch = writeBatch(db)
  snap.docs.forEach((d) => batch.delete(d.ref))
  await batch.commit()
}

export async function adminContactMessages(max = 30) {
  await requireOperator()
  if (!isFirebaseConfigured) return lsRead(LS.contact, []).slice(0, max)
  const snap = await getDocs(query(collection(db, 'contactMessages'), qLimit(max)))
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.ts - a.ts).slice(0, max)
}

export async function adminStats() {
  await requireOperator()
  if (!isFirebaseConfigured) {
    const users = Object.values(lsUsers())
    const scores = lsRead(LS.scores, [])
    return {
      users: users.length,
      online: users.filter((u) => u.online).length,
      banned: users.filter((u) => u.banned).length,
      plays: scores.reduce((a, s) => a + (s.plays || 0), 0),
      scoreEntries: scores.length,
      contact: lsRead(LS.contact, []).length,
    }
  }
  const usersSnap = await getDocs(query(collection(db, 'users'), qLimit(500)))
  const users = usersSnap.docs.map((d) => d.data())
  const lb = await adminLeaderboardSnapshot()
  return {
    users: users.length,
    online: users.filter((u) => u.online).length,
    banned: users.filter((u) => u.banned).length,
    plays: Object.values(lb).reduce((a, g) => a + g.plays, 0),
    scoreEntries: Object.values(lb).reduce((a, g) => a + g.entries, 0),
    contact: (await adminContactMessages(100)).length,
  }
}

export { isFirebaseConfigured }

/** Persist an FCM push token against the current user (Firestore arrayUnion). */
export async function saveFcmToken(token) {
  const clean = String(token || '').trim()
  if (!clean) return false
  const cur = await thisGetCurrent()
  if (!cur) return false
  if (!isFirebaseConfigured) return true // demo mode: nowhere to push to
  try {
    await setDoc(doc(db, 'users', cur.uid), { fcmTokens: arrayUnion(clean) }, { merge: true })
    return true
  } catch (err) {
    console.error('[db] saveFcmToken failed:', err)
    return false
  }
}
