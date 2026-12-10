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
} from 'firebase/firestore'

import CONFIG, { isFirebaseConfigured } from '../config.js'
import { isPacmanLeaderboardId, PACMAN_LEADERBOARDS } from '../data/pacmanLeaderboard.js'
import { auth, db, googleProvider } from '../firebase.js'
import { dispatchGlobalNotificationPush, registerPushToken } from './push.js'
import { emitAck, getSocket, isSocketConfigured } from './socket.js'
import { filterChatText } from './profanity.js'
import {
  normalizeUsername, sha256, verifyPasswordHash,
  avatarColorFor,
} from '../utils/validation.js'

const err = (userMessage, cause) => {
  const e = new Error(cause || userMessage)
  e.userMessage = userMessage
  return e
}

// A bounded 60 s operation window accommodates Render cold starts (UptimeRobot
// reduces them, but cannot guarantee a warm process during deploys/outages).
const RENDER_SOCKET_ACK_TIMEOUT_MS = 60_000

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
// Remove the old unclassified Pac-Man board from Local Demo data on upgrade.
try {
  const scores = lsRead(LS.scores, [])
  const rankedOnly = scores.filter((item) => item?.gameId !== 'pacman')
  if (rankedOnly.length !== scores.length) lsWrite(LS.scores, rankedOnly)
} catch { /* storage can be unavailable */ }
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
  const username = normalizeUsername(rest.username || '')
  return {
    ...rest,
    role: CONFIG.operators.includes(username) ? 'operator' : 'user',
    banned: rest.banned === true,
    verified: rest.verified !== false,
    online: rest.online === true,
    lastSeen: rest.lastSeen ?? null,
  }
}

export async function getProfile(uid_) {
  if (!isFirebaseConfigured) return publicProfile(lsUsers()[uid_] || null)
  const snap = await getDoc(doc(db, 'users', uid_))
  return snap.exists() ? publicProfile({ ...snap.data(), uid: snap.id }) : null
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
  const profile = {
    uid: uid_,
    username: normalizeUsername(username),
    email: String(email || '').toLowerCase(),
    bio: '',
    favoriteGame: '',
    avatarColor: avatarColorFor(username),
    provider: provider || 'password',
    createdAt: now(),
    friendIds: [],
    stats: { plays: 0, totalScore: 0 },
  }
  // Local Demo Mode simulates server-owned fields locally. Firebase documents
  // intentionally omit role, ban, verification and presence fields: those may
  // only be derived from trusted policy or written by the authenticated server.
  if (!isFirebaseConfigured) Object.assign(profile, {
    role: CONFIG.operators.includes(profile.username) ? 'operator' : 'user',
    banned: false,
    verified: true,
    online: false,
    lastSeen: profile.createdAt,
  })
  return profile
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
    return profile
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
  if (existing) return { profile: existing, needsProfile: false }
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
    if (isFirebaseConfigured) await setPresence(false)
    else {
      const users = lsUsers()
      if (users[cur.uid]) { users[cur.uid].online = false; users[cur.uid].lastSeen = now(); lsWrite(LS.users, users) }
    }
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
  if (!cur) return false
  if (isFirebaseConfigured) {
    if (!isSocketConfigured) return false
    try {
      const socket = getSocket(cur)
      const result = await emitAck(socket, 'presence:set', { online: !!online }, 2500)
      return result?.ok === true
    } catch {
      // A disconnected Render instance is not a profile-write failure. The
      // authenticated socket will refresh presence after it reconnects.
      return false
    }
  }
  const users = lsUsers()
  if (users[cur.uid]) {
    users[cur.uid] = { ...users[cur.uid], online: !!online, lastSeen: now() }
    lsWrite(LS.users, users)
    window.dispatchEvent(new Event('ah:presence'))
  }
  return true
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
  // The unclassified Pac-Man collection is not a public or writable board.
  if (gameId === 'pacman') throw err('Choose a Pac-Man mode and difficulty leaderboard.')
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
    const entry = scores.find((item) => item.gameId === gameId && item.uid === cur.uid)
    const previousBest = entry ? Number(entry.best) || 0 : null
    const saved = value > 0 && (previousBest === null || value > previousBest)
    const stamp = now()
    if (entry) {
      entry.plays = (Number(entry.plays) || 0) + 1
      entry.ts = stamp
      entry.username = cur.username
      entry.avatarColor = cur.avatarColor
      if (saved) Object.assign(entry, { best: value, ...scoreMeta, bestTs: stamp })
    } else if (saved) {
      scores.push({ gameId, uid: cur.uid, username: cur.username, avatarColor: cur.avatarColor, best: value, plays: 1, ts: stamp, bestTs: stamp, ...scoreMeta })
    }
    lsWrite(LS.scores, scores)

    const users = lsUsers()
    if (users[cur.uid]) {
      const stats = users[cur.uid].stats || {}
      users[cur.uid] = {
        ...users[cur.uid],
        stats: { ...stats, plays: (Number(stats.plays) || 0) + 1, totalScore: (Number(stats.totalScore) || 0) + value },
      }
      lsWrite(LS.users, users)
      window.dispatchEvent(new Event('ah:auth'))
    }
    return {
      best: saved ? value : previousBest,
      isNewBest: saved,
      saved,
      plays: entry ? entry.plays : saved ? 1 : 0,
      reason: saved ? 'new-best' : value <= 0 ? 'zero-score' : 'not-new-best',
    }
  }

  const ref = doc(db, 'leaderboards', gameId, 'entries', cur.uid)
  const result = await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    const prev = snap.exists() ? snap.data() : null
    const previousBest = prev ? Number(prev.best) || 0 : null
    const saved = value > 0 && (previousBest === null || value > previousBest)
    const stamp = now()
    const next = {
      username: cur.username,
      avatarColor: cur.avatarColor || avatarColorFor(cur.username),
      plays: prev ? increment(1) : 1,
      ts: stamp,
    }
    if (saved) Object.assign(next, { best: value, ...scoreMeta, bestTs: stamp })
    if (prev || saved) tx.set(ref, next, { merge: true })
    return {
      best: saved ? value : previousBest,
      isNewBest: saved,
      saved,
      plays: (Number(prev?.plays) || 0) + 1,
      reason: saved ? 'new-best' : value <= 0 ? 'zero-score' : 'not-new-best',
    }
  })
  // Aggregate cloud stats count every ranked run, including attempts that do
  // not replace a personal best. The leaderboard document itself is updated
  // only for a real positive best (or play-count metadata on an existing row).
  await updateDoc(doc(db, 'users', cur.uid), {
    'stats.plays': increment(1),
    'stats.totalScore': increment(value),
  }).catch(() => {})
  return result
}

export async function getLeaderboard(gameId, max = 100) {
  const byBestThenFirstRecord = (a, b) =>
    (Number(b.best) || 0) - (Number(a.best) || 0)
    || (Number(a.bestTs || a.ts) || 0) - (Number(b.bestTs || b.ts) || 0)
  if (gameId === 'pacman') return []
  if (!isFirebaseConfigured) {
    return lsRead(LS.scores, [])
      .filter((s) => s.gameId === gameId && Number(s.best) > 0)
      .sort(byBestThenFirstRecord)
      .slice(0, max)
  }
  const col = collection(db, 'leaderboards', gameId, 'entries')
  const snap = await getDocs(query(col, orderBy('best', 'desc'), qLimit(200)))
  return snap.docs
    .map((d) => ({ uid: d.id, ...d.data() }))
    .filter((entry) => Number(entry.best) > 0)
    .sort(byBestThenFirstRecord)
    .slice(0, max)
}

/** Read one player's entry from any public leaderboard category. */
export async function getPlayerGameStat(uid_, gameId) {
  if (!uid_ || !gameId || gameId === 'pacman') return null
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
const DIRECT_MESSAGE_RETENTION_MS = 15 * 24 * 60 * 60 * 1000
const directChatId = (a, b) => [String(a), String(b)].sort().map((part) => `${part.length}_${part}`).join('__')
const toMillis = (value) => typeof value === 'number' ? value : value?.toMillis?.()

function isDirectMessageFresh(data, at = now()) {
  const createdAt = toMillis(data?.createdAt)
  const expiresAt = toMillis(data?.expiresAt)
  return Number.isFinite(createdAt)
    && createdAt > at - DIRECT_MESSAGE_RETENTION_MS
    && (expiresAt === undefined || expiresAt > at)
}

function normalizeDirectChat(id, data) {
  const lastMessageAt = toMillis(data.lastMessageAt)
  const summaryFresh = Number.isFinite(lastMessageAt) && lastMessageAt > now() - DIRECT_MESSAGE_RETENTION_MS
  return {
    id,
    members: Array.isArray(data.members) ? data.members.map(String) : [],
    lastMessage: summaryFresh ? String(data.lastMessage || '').slice(0, 180) : '',
    lastSenderUid: summaryFresh ? String(data.lastSenderUid || '') : '',
    lastMessageAt: lastMessageAt || 0,
    createdAt: toMillis(data.createdAt) || now(),
    updatedAt: toMillis(data.updatedAt) || toMillis(data.createdAt) || now(),
  }
}

function normalizeDirectMessage(id, data) {
  const color = String(data.avatarColor || '')
  const createdAt = toMillis(data.createdAt) || now()
  return {
    id,
    senderUid: String(data.senderUid || ''),
    senderName: String(data.senderName || 'player').slice(0, 20),
    avatarColor: /^#[0-9a-f]{3,8}$/i.test(color) ? color : '#3BD6FF',
    text: String(data.text || '').slice(0, DIRECT_MESSAGE_MAX),
    createdAt,
    expiresAt: toMillis(data.expiresAt) || createdAt + DIRECT_MESSAGE_RETENTION_MS,
    pending: data.pending === true,
    flagged: data.flagged === true,
  }
}

function pruneLocalDirectMessages(chatId = null) {
  const all = lsRead(LS.directMessages, {})
  if (!all || typeof all !== 'object') return []
  let changed = false
  const keys = chatId ? [chatId] : Object.keys(all)
  for (const key of keys) {
    if (!Array.isArray(all[key])) continue
    const fresh = all[key].filter((item) => isDirectMessageFresh(item))
    if (fresh.length !== all[key].length) {
      all[key] = fresh
      changed = true
    }
  }
  if (changed) lsWrite(LS.directMessages, all)
  return chatId ? (Array.isArray(all[chatId]) ? all[chatId] : []) : []
}

function localDirectChats() {
  const stored = lsRead(LS.directChats, [])
  pruneLocalDirectMessages()
  let changed = false
  const chats = (Array.isArray(stored) ? stored : [])
    .filter((chat) => chat && typeof chat === 'object' && Array.isArray(chat.members))
  for (const chat of chats) {
    const sentAt = toMillis(chat.lastMessageAt)
    if (chat.lastMessage && Number.isFinite(sentAt) && sentAt <= now() - DIRECT_MESSAGE_RETENTION_MS) {
      chat.lastMessage = ''
      chat.lastSenderUid = ''
      changed = true
    }
  }
  if (changed) lsWrite(LS.directChats, chats)
  return chats.map((chat) => normalizeDirectChat(chat.id, chat)).sort((a, b) => b.updatedAt - a.updatedAt)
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

function socketResponseError(response, fallback) {
  const message = String(response?.error || fallback)
  const error = err(message, message)
  if (response?.code) error.code = response.code
  if (response?.retryAfterMs) error.retryAfterMs = Number(response.retryAfterMs)
  return error
}

function currentSocket(profile) {
  if (!isSocketConfigured) throw err('The private chat service is not configured on this site. Please contact the operator.')
  const socket = getSocket(profile)
  if (!socket) throw err('The private chat service is not configured on this site. Please contact the operator.')
  return socket
}

/** Open the single friend conversation through the authenticated Render socket. */
export async function getOrCreateDirectChat(friendUid) {
  const cur = await thisGetCurrent()
  if (!cur) throw err('Sign in to message your friends.')
  if (cur.banned) throw err('This account cannot send messages.')
  if (!isFirebaseConfigured) {
    const { a } = await assertMutualFriends(cur.uid, friendUid)
    const id = directChatId(cur.uid, friendUid)
    const chats = localDirectChats()
    const found = chats.find((chat) => chat.id === id)
    if (found) return found
    const stamp = now()
    const created = { id, members: [String(cur.uid), String(friendUid)].sort(), createdAt: stamp, updatedAt: stamp, lastMessageAt: stamp, lastMessage: '', lastSenderUid: '' }
    lsWrite(LS.directChats, [...chats, created])
    window.dispatchEvent(new Event('ah:direct-chat'))
    return normalizeDirectChat(id, { ...created, members: [String(a.uid), String(friendUid)].sort() })
  }

  const response = await emitAck(currentSocket(cur), 'dm:open', { friendUid: String(friendUid || '') }, RENDER_SOCKET_ACK_TIMEOUT_MS)
  if (!response?.ok || !response.chat?.id) throw socketResponseError(response, 'This conversation could not be opened. Please retry.')
  return normalizeDirectChat(response.chat.id, response.chat)
}

/** Live member-only conversation list, read and updated by the authenticated socket. */
export function subscribeDirectChats(uid_, onChats, onError = () => {}) {
  if (!uid_) {
    onChats([])
    return () => {}
  }
  if (!isFirebaseConfigured) {
    const notify = () => onChats(localDirectChats().filter((chat) => chat.members.includes(uid_)))
    notify()
    const timer = setInterval(notify, 60_000)
    window.addEventListener('ah:direct-chat', notify)
    window.addEventListener('storage', notify)
    return () => {
      clearInterval(timer)
      window.removeEventListener('ah:direct-chat', notify)
      window.removeEventListener('storage', notify)
    }
  }

  let active = true
  let socket = null
  let initialized = false
  let currentChats = []
  const publish = () => onChats([...currentChats].sort((a, b) => b.updatedAt - a.updatedAt))
  const mergeChat = (value) => {
    if (!value?.id || !Array.isArray(value.members) || !value.members.includes(String(uid_))) return
    const normalized = normalizeDirectChat(value.id, value)
    const oldIndex = currentChats.findIndex((chat) => chat.id === normalized.id)
    if (oldIndex >= 0) {
      if (currentChats[oldIndex].updatedAt > normalized.updatedAt) return
      currentChats = currentChats.map((chat) => chat.id === normalized.id ? normalized : chat)
    } else currentChats = [...currentChats, normalized]
    publish()
  }
  const onChatUpdate = (chat) => mergeChat(chat)
  const loadChats = async () => {
    if (!active || !socket) return
    const response = await emitAck(socket, 'dm:list', {}, RENDER_SOCKET_ACK_TIMEOUT_MS)
    if (!active) return
    if (!response?.ok) throw socketResponseError(response, 'Your conversations could not be loaded. Please retry.')
    for (const chat of response.chats || []) mergeChat(chat)
    publish()
  }
  const onConnect = () => {
    if (initialized) void loadChats().catch((error) => { if (active) onError(error) })
  }
  const start = async () => {
    const profile = await thisGetCurrent()
    if (!active) return
    if (!profile || String(profile.uid) !== String(uid_)) throw err('Your sign-in changed. Reload Friends Chat to continue.')
    socket = currentSocket(profile)
    socket.on('dm:chat-updated', onChatUpdate)
    socket.on('connect', onConnect)
    try { await loadChats() } finally { initialized = true }
  }
  void start().catch((error) => { if (active) onError(error) })
  return () => {
    active = false
    if (socket) {
      socket.off('dm:chat-updated', onChatUpdate)
      socket.off('connect', onConnect)
    }
  }
}

/**
 * Live, newest-first-50 history for a mutual-friend conversation. Firestore
 * reads are performed only by Render's Admin SDK; the browser receives socket
 * snapshots and new-message events after membership/friendship checks.
 */
export function subscribeDirectMessages(chatId, onMessages, onError = () => {}, onTyping = () => {}) {
  if (!chatId) {
    onMessages([])
    return () => {}
  }
  if (!isFirebaseConfigured) {
    const notify = () => {
      const messages = pruneLocalDirectMessages(chatId).slice(-DIRECT_MESSAGE_WINDOW)
      onMessages(messages.filter((item) => isDirectMessageFresh(item)).map((item) => normalizeDirectMessage(item.id, item)))
    }
    notify()
    const timer = setInterval(notify, 60_000)
    window.addEventListener('ah:direct-chat', notify)
    window.addEventListener('storage', notify)
    return () => {
      clearInterval(timer)
      window.removeEventListener('ah:direct-chat', notify)
      window.removeEventListener('storage', notify)
    }
  }

  let active = true
  let socket = null
  let initialized = false
  let messageMap = new Map()
  const publish = () => {
    const at = now()
    for (const [id, item] of messageMap) {
      if (!isDirectMessageFresh(item, at)) messageMap.delete(id)
    }
    const messages = [...messageMap.values()]
      .map((item) => normalizeDirectMessage(item.id, item))
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(-50)
    onMessages(messages)
  }
  const acceptMessage = (payload) => {
    if (!active || String(payload?.chatId || '') !== String(chatId) || !payload?.id) return
    const message = normalizeDirectMessage(payload.id, payload)
    if (!isDirectMessageFresh(message)) return
    messageMap.set(message.id, message)
    publish()
  }
  const onSaved = (payload) => {
    if (String(payload?.chatId || '') !== String(chatId)) return
    const message = messageMap.get(String(payload?.id || ''))
    if (!message) return
    messageMap.set(message.id, { ...message, pending: false })
    publish()
  }
  const onExpired = (payload) => {
    if (String(payload?.chatId || '') !== String(chatId)) return
    if (messageMap.delete(String(payload?.id || ''))) publish()
  }
  const onTypingEvent = (payload) => {
    if (String(payload?.chatId || '') === String(chatId)) onTyping(payload)
  }
  const loadMessages = async () => {
    if (!active || !socket) return
    const response = await emitAck(socket, 'dm:subscribe', { chatId: String(chatId) }, RENDER_SOCKET_ACK_TIMEOUT_MS)
    if (!active) return
    if (!response?.ok) throw socketResponseError(response, 'Messages could not be loaded. Please retry.')
    messageMap = new Map()
    for (const item of response.messages || []) {
      const message = normalizeDirectMessage(item.id, item)
      if (isDirectMessageFresh(message)) messageMap.set(message.id, message)
    }
    publish()
  }
  const onConnect = () => {
    if (initialized) void loadMessages().catch((error) => { if (active) onError(error) })
  }
  const onDisconnect = () => {
    if (active) onError(err('The chat connection dropped. Reconnecting… your messages will refresh automatically.'))
  }
  const start = async () => {
    const profile = await thisGetCurrent()
    if (!active || !profile) return
    socket = currentSocket(profile)
    socket.on('dm:message', acceptMessage)
    socket.on('dm:message:saved', onSaved)
    socket.on('dm:message:expired', onExpired)
    socket.on('dm:typing', onTypingEvent)
    socket.on('connect', onConnect)
    socket.on('disconnect', onDisconnect)
    try { await loadMessages() } finally { initialized = true }
  }
  void start().catch((error) => { if (active) onError(error) })
  return () => {
    active = false
    if (socket) {
      socket.off('dm:message', acceptMessage)
      socket.off('dm:message:saved', onSaved)
      socket.off('dm:message:expired', onExpired)
      socket.off('dm:typing', onTypingEvent)
      socket.off('connect', onConnect)
      socket.off('disconnect', onDisconnect)
      if (socket.connected) socket.emit('dm:unsubscribe', { chatId: String(chatId) })
    }
  }
}

/** Best-effort typing signal, authorized and rate-limited by the Render server. */
export function setDirectTyping(chatId, typing) {
  if (!chatId || !isFirebaseConfigured || !isSocketConfigured) return
  void thisGetCurrent().then((profile) => {
    if (!profile) return
    const socket = getSocket(profile)
    if (socket?.connected) socket.emit('dm:typing', { chatId: String(chatId), typing: !!typing })
  }).catch(() => {})
}

/** Subscribe to the authenticated server's live presence for mutual friends. */
export function subscribePresence(uids, onPresence, onError = () => {}) {
  const requested = [...new Set((Array.isArray(uids) ? uids : []).map(String).filter(Boolean))].slice(0, 100)
  if (!isFirebaseConfigured) {
    const notify = () => {
      const users = lsUsers()
      const states = {}
      for (const id of requested) {
        const user = users[id]
        if (user) states[id] = { uid: id, online: !!user.online, lastSeen: user.lastSeen || null }
      }
      onPresence(states)
    }
    notify()
    window.addEventListener('ah:presence', notify)
    window.addEventListener('storage', notify)
    return () => {
      window.removeEventListener('ah:presence', notify)
      window.removeEventListener('storage', notify)
    }
  }

  let active = true
  let socket = null
  let initialized = false
  let current = {}
  const publish = () => { if (active) onPresence({ ...current }) }
  const onState = (state) => {
    if (!state?.uid || !requested.includes(String(state.uid))) return
    current = { ...current, [state.uid]: { uid: state.uid, online: !!state.online, lastSeen: state.lastSeen || null } }
    publish()
  }
  const refresh = async () => {
    if (!active || !socket) return
    const response = await emitAck(socket, 'presence:watch', { uids: requested }, RENDER_SOCKET_ACK_TIMEOUT_MS)
    if (!active) return
    if (!response?.ok) throw socketResponseError(response, 'Friend presence could not be loaded. Please retry.')
    current = {}
    for (const state of response.states || []) current[state.uid] = state
    publish()
  }
  const onConnect = () => {
    if (initialized) void refresh().catch((error) => { if (active) onError(error) })
  }
  const start = async () => {
    const profile = await thisGetCurrent()
    if (!active || !profile) return
    socket = currentSocket(profile)
    socket.on('presence:state', onState)
    socket.on('connect', onConnect)
    try { await refresh() } finally { initialized = true }
  }
  void start().catch((error) => { if (active) onError(error) })
  return () => {
    active = false
    if (socket) {
      socket.off('presence:state', onState)
      socket.off('connect', onConnect)
      if (socket.connected) socket.emit('presence:unwatch', { uids: requested })
    }
  }
}

export async function sendDirectMessage(friendUid, rawText) {
  const cur = await thisGetCurrent()
  if (!cur) throw err('Sign in to message your friends.')
  if (cur.banned) throw err('This account cannot send messages.')
  const filtered = filterChatText(rawText, DIRECT_MESSAGE_MAX)
  if (!filtered.text) throw err('Write a message before sending.')

  if (!isFirebaseConfigured) {
    const chat = await getOrCreateDirectChat(friendUid)
    const message = {
      senderUid: cur.uid,
      senderName: String(cur.username || 'player').slice(0, 20),
      avatarColor: String(cur.avatarColor || avatarColorFor(cur.username || 'player')).slice(0, 16),
      text: filtered.text,
      flagged: filtered.flagged,
    }
    const all = lsRead(LS.directMessages, {})
    const existing = pruneLocalDirectMessages(chat.id)
    const stamp = now()
    const expiresAt = stamp + DIRECT_MESSAGE_RETENTION_MS
    const stored = [...existing, { id: uid(), ...message, createdAt: stamp, expiresAt }].slice(-DIRECT_MESSAGE_WINDOW)
    all[chat.id] = stored
    lsWrite(LS.directMessages, all)
    const chats = localDirectChats().map((item) => item.id === chat.id
      ? { ...item, updatedAt: stamp, lastMessageAt: stamp, lastMessage: 'New message', lastSenderUid: cur.uid }
      : item)
    lsWrite(LS.directChats, chats)
    window.dispatchEvent(new Event('ah:direct-chat'))
    return { ...normalizeDirectMessage(stored.at(-1).id, stored.at(-1)), masked: filtered.flagged, queued: false }
  }

  const response = await emitAck(currentSocket(cur), 'dm:send', {
    friendUid: String(friendUid || ''),
    text: filtered.text,
  }, RENDER_SOCKET_ACK_TIMEOUT_MS)
  if (!response?.ok || !response.message?.id) throw socketResponseError(response, 'Your message could not be sent. Please retry.')
  const message = normalizeDirectMessage(response.message.id, response.message)
  return { ...message, masked: filtered.flagged || !!response.message.flagged, queued: response.queued === true }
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
    const id = uid()
    const all = lsRead(LS.notifications, [])
    all.push({ id, ...note })
    lsWrite(LS.notifications, all)
    window.dispatchEvent(new Event('ah:notifications'))
    return { id, push: { ok: false, reason: 'local-demo' } }
  }
  const ref = await addDoc(collection(db, 'notifications'), note)
  const push = await dispatchGlobalNotificationPush({ notificationId: ref.id })
  return { id: ref.id, push }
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
  await updateDoc(doc(db, 'users', uid_), { banned: !!banned })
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
  const boardIds = ['flappy', 'snake', 'dino', ...PACMAN_LEADERBOARDS.map((board) => board.id)]
  const out = {}
  if (!isFirebaseConfigured) {
    const all = lsRead(LS.scores, [])
    for (const boardId of boardIds) {
      const entries = all.filter((item) => item.gameId === boardId && Number(item.best) > 0)
      out[boardId] = {
        entries: entries.length,
        plays: entries.reduce((sum, item) => sum + (Number(item.plays) || 0), 0),
        top: entries.reduce((max, item) => Math.max(max, Number(item.best) || 0), 0),
      }
    }
    return out
  }
  for (const boardId of boardIds) {
    const snap = await getDocs(collection(db, 'leaderboards', boardId, 'entries'))
    const entries = snap.docs.map((item) => item.data()).filter((item) => Number(item.best) > 0)
    out[boardId] = {
      entries: entries.length,
      plays: entries.reduce((sum, item) => sum + (Number(item.plays) || 0), 0),
      top: entries.reduce((max, item) => Math.max(max, Number(item.best) || 0), 0),
    }
  }
  return out
}

export async function adminDeleteLeaderboardEntry(gameId, uid_) {
  await requireOperator()
  if (gameId === 'pacman') throw err('That Pac-Man board is no longer available.')
  if (!isFirebaseConfigured) {
    lsWrite(LS.scores, lsRead(LS.scores, []).filter((s) => !(s.gameId === gameId && s.uid === uid_)))
    return
  }
  await deleteDoc(doc(db, 'leaderboards', gameId, 'entries', uid_))
}

export async function adminClearLeaderboard(gameId) {
  await requireOperator()
  if (gameId === 'pacman') throw err('That Pac-Man board is no longer available.')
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
    const scores = lsRead(LS.scores, []).filter((item) => item?.gameId !== 'pacman' && Number(item.best) > 0)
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

/** Register this browser's FCM token on the authenticated, server-only push store. */
export async function saveFcmToken(token) {
  const clean = String(token || '').trim()
  if (!clean) return false
  const cur = await thisGetCurrent()
  if (!cur) return false
  if (!isFirebaseConfigured) return true // demo mode: nowhere to push to
  try {
    const result = await registerPushToken(clean)
    return result?.ok === true
  } catch (error) {
    console.error('[db] push token registration failed:', error?.code || error?.message)
    return false
  }
}
