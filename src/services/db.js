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
  collection, doc, documentId, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, onSnapshot,
  query, where, orderBy, limit as qLimit, arrayUnion, runTransaction, increment, writeBatch,
} from 'firebase/firestore'

import CONFIG, { isFirebaseConfigured } from '../config.js'
import { isPacmanLeaderboardId, PACMAN_LEADERBOARDS } from '../data/pacmanLeaderboard.js'
import { auth, db, googleProvider } from '../firebase.js'
import { dispatchGlobalNotificationPush, registerPushToken } from './push.js'
import { emitAck, getSocket, isSocketConfigured } from './socket.js'
import { filterChatText } from './profanity.js'
import { sanitizeProfileForSharedCache, sharedDataCache } from './shared-data-cache.js'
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
const ROLE_LEVEL = Object.freeze({ member: 0, viewer: 1, admin: 2, operator: 3 })
const validRole = (value) => Object.hasOwn(ROLE_LEVEL, String(value || '').toLowerCase())
const profileRole = (cur) => {
  if (!cur) return 'member'
  const role = String(cur.role || '').toLowerCase()
  return validRole(role) ? role : 'member'
}
const roleAtLeast = (role, minimum) => (ROLE_LEVEL[role] ?? -1) >= (ROLE_LEVEL[minimum] ?? 99)

/** Operator authority is profile-role based; usernames never grant privileges. */
const isOperatorProfile = (cur) => !!cur && profileRole(cur) === 'operator'

/** Authenticated HTTP bridge to the trusted Arcade Hub server. */
async function requestArcadeServer(path, { method = 'GET', body, authRequired = true } = {}) {
  const base = String(CONFIG.socketUrl || '').replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(base)) throw err('The authenticated Arcade Hub server is not configured.')
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (authRequired) {
    const user = auth?.currentUser
    if (!user) throw err('Sign in again to continue.')
    try { headers.Authorization = `Bearer ${await user.getIdToken()}` }
    catch (error) { throw err('Your sign-in could not be verified. Sign in again and retry.', error) }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), RENDER_SOCKET_ACK_TIMEOUT_MS)
  let response
  try {
    response = await fetch(`${base}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw err('The Arcade Hub server took too long to respond. Please retry in a moment.', error)
    throw err('Could not reach the Arcade Hub server. Please retry in a moment.', error)
  } finally {
    clearTimeout(timer)
  }
  const data = await response.json().catch(() => ({}))
  if (!response.ok || data?.ok === false) {
    const failure = err(String(data?.error || `The server request failed (${response.status}).`))
    failure.status = response.status
    failure.code = data?.code || ''
    throw failure
  }
  return data
}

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
const timestampValue = (value) => {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (value && typeof value.toMillis === 'function') return value.toMillis()
  if (value instanceof Date) return value.getTime()
  return 0
}
const notificationCreatedAt = (note) => timestampValue(note?.createdAt) || timestampValue(note?.ts) || 0
const notificationDisplayAt = (note) => timestampValue(note?.ts) || notificationCreatedAt(note)

// ════════════════════════════════════════════════════════════════════════════
// AUTH & PROFILES
// ════════════════════════════════════════════════════════════════════════════

function publicProfile(p) {
  if (!p) return null
  const { appHash, password, ...rest } = p
  const username = normalizeUsername(rest.username || '')
  return {
    ...rest,
    role: profileRole({ ...rest, username }),
    banned: rest.banned === true,
    verified: rest.verified !== false,
    online: rest.online === true,
    lastSeen: rest.lastSeen ?? null,
  }
}

export async function getProfile(uid_) {
  const id = String(uid_ || '')
  if (!id) return null
  if (!isFirebaseConfigured) return publicProfile(lsUsers()[id] || null)
  const readProfile = async () => {
    const snap = await getDoc(doc(db, 'users', id))
    return snap.exists() ? publicProfile({ ...snap.data(), uid: snap.id }) : null
  }
  // Do not place the signed-in player's contact address in a shared cache.
  if (String(auth?.currentUser?.uid || '') === id) return readProfile()
  // Only small public-facing profile fields use the shared six-second cache.
  // A recursive sanitizer excludes PII, credentials, push tokens and
  // preferences, messages/receipts, presence, notifications, and operator data.
  return sharedDataCache.getOrLoad(`profile:${id}`, async () => {
    const profile = await readProfile()
    return profile ? sanitizeProfileForSharedCache(profile) : null
  })
}

export async function getProfileByUsername(username) {
  const u = normalizeUsername(username)
  if (!isFirebaseConfigured) {
    const uid_ = lsUsernames()[u]
    return uid_ ? publicProfile(lsUsers()[uid_] || null) : null
  }
  const profileUid = await sharedDataCache.getOrLoad(`username:${u}`, async () => {
    const uname = await getDoc(doc(db, 'usernames', u))
    return uname.exists() ? String(uname.data().uid || '') : ''
  })
  return profileUid ? getProfile(profileUid) : null
}

function invalidateProfileCache(uid_) {
  const id = String(uid_ || '')
  if (id) sharedDataCache.delete(`profile:${id}`)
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
    role: 'member',
    banned: false,
    verified: true,
    online: false,
    lastSeen: profile.createdAt,
  })
  return profile
}

export async function registrationBootstrapStatus() {
  if (!isFirebaseConfigured) return { needsOperatorCode: false, operatorCodeConfigured: false, available: true }
  try {
    return { ...(await requestArcadeServer('/registration/status', { authRequired: false })), available: true }
  } catch (error) {
    return { needsOperatorCode: false, operatorCodeConfigured: false, available: false, error: error?.userMessage || 'Registration service unavailable.' }
  }
}

export async function signUpWithEmail({ username, email, password, operatorCode = '' }) {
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

  // Firebase Auth owns credentials; the authenticated server atomically creates
  // the profile and username, enforcing the one-time bootstrap-code claim.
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
  let registration
  try {
    registration = await requestArcadeServer('/registration/complete', {
      method: 'POST',
      body: { username: u, email: em, provider: 'password', operatorCode: String(operatorCode || '') },
    })
  } catch (error) {
    // Avoid leaving a dangling Auth account if the profile/bootstrap transaction
    // was rejected. This does not touch any legacy account or password digest.
    try { await cred.user.delete() } catch { try { await signOut(auth) } catch { /* best effort */ } }
    throw error?.userMessage ? error : err('Could not finish setting up your account. Please try again.', error)
  }
  return (await getProfile(cred.user.uid).catch(() => null))
    || publicProfile({ ...profile, role: registration.role || 'member' })
}

/**
 * Resolve an identifier (username or email) to { profile, email } without
 * ever creating or probing accounts. Returns null when unknown.
 */
/** Ask the trusted server to resolve the identifier and verify the app hash.
 * SHA-1 migration is requested only after Firebase Auth accepts the password;
 * the client never reads the server-only secrets collection. */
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
      migrationRequired: data?.migrationRequired === true,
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
  // app-level SHA-1/SHA-256 hash, returning the account's email for Firebase Auth.
  // The migration request below runs only after Firebase Auth also succeeds.
  const gate = await verifyPasswordGate(id, password)
  if (gate.denied) throw err('Incorrect password. Please try again.')

  const emailToUse = gate.email || (id.includes('@') ? id : null)
  if (!emailToUse) {
    throw err('Username sign-in can’t reach the Arcade Hub server right now (it may be waking up — try again in ~30 seconds). Or sign in with your email instead.')
  }
  try {
    const cred = await signInWithEmailAndPassword(auth, emailToUse, password)
    if (gate.migrationRequired) {
      // Only migrate after Firebase Auth has accepted the same password. If the
      // server is temporarily offline, keep the login successful and retry on a
      // later password login; never mutate the legacy digest from the client.
      try {
        await requestArcadeServer('/password/migrate', { method: 'POST', body: { password } })
      } catch (migrationError) {
        console.warn('[auth] legacy password hash migration deferred:', migrationError?.code || migrationError?.status || 'server-unavailable')
      }
    }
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

/** Complete the server-side SHA-256 app-hash update after Firebase accepts a reset. */
export async function finishPasswordReset(password) {
  if (!isFirebaseConfigured) throw err('Password sync requires the authenticated Arcade Hub server.')
  const clean = String(password || '')
  if (!clean || clean.length > 128) throw err('The new password is invalid.')
  const result = await requestArcadeServer('/password/reset-finish', {
    method: 'POST',
    body: { password: clean },
  })
  return { ...result, synced: result?.ok === true && result?.stored === true }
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
export async function completeGoogleProfile({ username, password, operatorCode = '' }) {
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
  const registration = await requestArcadeServer('/registration/complete', {
    method: 'POST',
    body: { username: u, email, provider: 'google', operatorCode: String(operatorCode || '') },
  })
  const savedProfile = (await getProfile(user.uid).catch(() => null))
    || publicProfile({ ...profile, role: registration.role || 'member' })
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
  return { ...savedProfile, passwordLinked }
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
  invalidateProfileCache(cur?.uid)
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
  let stopProfile = null
  const stopAuth = onAuthStateChanged(auth, (user) => {
    stopProfile?.()
    stopProfile = null
    if (!user) { cb(null); return }
    stopProfile = onSnapshot(doc(db, 'users', user.uid), (snap) => {
      invalidateProfileCache(user.uid)
      cb(snap.exists() ? publicProfile({ ...snap.data(), uid: snap.id }) : null)
    }, (error) => {
      console.error('[auth] could not subscribe to profile:', error)
      cb(null)
    })
  })
  return () => { stopProfile?.(); stopAuth() }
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
  if (allowed.displayName !== undefined) allowed.displayName = String(allowed.displayName).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 32)
  if (!isFirebaseConfigured) {
    const users = lsUsers()
    users[cur.uid] = { ...users[cur.uid], ...allowed }
    lsWrite(LS.users, users)
    window.dispatchEvent(new Event('ah:auth'))
    return publicProfile(users[cur.uid])
  }
  await updateDoc(doc(db, 'users', cur.uid), allowed)
  invalidateProfileCache(cur.uid)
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
      invalidateProfileCache(cur.uid)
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
      entry.role = cur.role || 'member'
      if (isPacmanLeaderboardId(gameId)) {
        entry.maxLevelReached = Math.max(Number(entry.maxLevelReached) || 0, Number(scoreMeta.levelReached) || 0)
        if (scoreMeta.mode === 'campaign' && scoreMeta.result === 'victory') entry.campaignClears = (Number(entry.campaignClears) || 0) + 1
      }
      if (saved) Object.assign(entry, { best: value, ...scoreMeta, bestTs: stamp })
    } else if (saved) {
      scores.push({
        gameId, uid: cur.uid, username: cur.username, avatarColor: cur.avatarColor, role: cur.role || 'member',
        best: value, plays: 1, ts: stamp, bestTs: stamp, ...scoreMeta,
        ...(isPacmanLeaderboardId(gameId) ? {
          maxLevelReached: Number(scoreMeta.levelReached) || 0,
          campaignClears: scoreMeta.mode === 'campaign' && scoreMeta.result === 'victory' ? 1 : 0,
        } : {}),
      })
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
      role: cur.role || 'member',
      plays: prev ? increment(1) : 1,
      ts: stamp,
    }
    if (isPacmanLeaderboardId(gameId)) {
      const reached = Number(scoreMeta.levelReached) || 0
      if (reached > 0) next.maxLevelReached = Math.max(Number(prev?.maxLevelReached) || 0, reached)
      if (scoreMeta.mode === 'campaign' && scoreMeta.result === 'victory') {
        next.campaignClears = prev ? increment(1) : 1
      }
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

async function attachCurrentLeaderboardRoles(entries) {
  const ids = [...new Set(entries.map((entry) => String(entry.uid || '')).filter(Boolean))]
  const roles = new Map()
  if (!ids.length) return entries

  if (!isFirebaseConfigured) {
    const users = lsUsers()
    for (const id of ids) {
      const person = users[id]
      if (person) roles.set(id, profileRole(person))
    }
  } else {
    // Firestore `in` supports up to 30 document IDs per query. Batch current
    // profiles so old leaderboard role snapshots cannot hide a promotion.
    const users = collection(db, 'users')
    for (let offset = 0; offset < ids.length; offset += 30) {
      const batch = ids.slice(offset, offset + 30)
      const snap = await getDocs(query(users, where(documentId(), 'in', batch)))
      for (const user of snap.docs) roles.set(user.id, profileRole(user.data()))
    }
  }

  return entries.map((entry) => ({
    ...entry,
    role: roles.get(entry.uid) || profileRole({ username: entry.username, role: entry.role }),
  }))
}

export async function getLeaderboard(gameId, max = 100, { includeCurrentRoles = false } = {}) {
  const byBestThenFirstRecord = (a, b) =>
    (Number(b.best) || 0) - (Number(a.best) || 0)
    || (Number(a.bestTs || a.ts) || 0) - (Number(b.bestTs || b.ts) || 0)
  if (gameId === 'pacman') return []
  let entries
  if (!isFirebaseConfigured) {
    entries = lsRead(LS.scores, [])
      .filter((s) => s.gameId === gameId && Number(s.best) > 0)
      .sort(byBestThenFirstRecord)
      .slice(0, max)
  } else {
    const col = collection(db, 'leaderboards', gameId, 'entries')
    const snap = await getDocs(query(col, orderBy('best', 'desc'), qLimit(200)))
    entries = snap.docs
      .map((d) => ({ uid: d.id, ...d.data() }))
      .filter((entry) => Number(entry.best) > 0)
      .sort(byBestThenFirstRecord)
      .slice(0, max)
  }
  if (!includeCurrentRoles) return entries
  try { return await attachCurrentLeaderboardRoles(entries) }
  catch (error) {
    console.warn('[leaderboard] current player roles unavailable; using saved role snapshots:', error?.message)
    return entries.map((entry) => ({ ...entry, role: profileRole({ username: entry.username, role: entry.role }) }))
  }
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
    reqs.push({ id: uid(), from: cur.uid, fromName: cur.username, fromRole: cur.role || 'member', avatarColor: cur.avatarColor, to: target.uid, toName: target.username, toRole: target.role || 'member', status: 'pending', ts: now() })
    lsWrite(LS.friendReqs, reqs)
    window.dispatchEvent(new Event('ah:friends'))
    return { ok: true }
  }
  const requestCol = collection(db, 'friendRequests')
  // Older clients wrote auto-ID request documents without a pair lock. Check
  // both directions so those pending requests remain visible and block duplicates.
  const [outgoing, incoming] = await Promise.all([
    getDocs(query(requestCol, where('from', '==', cur.uid), where('to', '==', target.uid), where('status', '==', 'pending'), qLimit(1))),
    getDocs(query(requestCol, where('from', '==', target.uid), where('to', '==', cur.uid), where('status', '==', 'pending'), qLimit(1))),
  ])
  if (!outgoing.empty || !incoming.empty) throw err('A friend request is already pending between you two.')

  const requestRef = doc(requestCol)
  const pairRef = friendRequestPairRef(cur.uid, target.uid)
  const request = {
    from: cur.uid, fromName: cur.username, fromRole: profileRole(cur), avatarColor: cur.avatarColor || avatarColorFor(cur.username),
    to: target.uid, toName: target.username, toRole: profileRole(target), status: 'pending', ts: now(),
  }
  await runTransaction(db, async (tx) => {
    const [pairSnap, senderSnap, targetSnap] = await Promise.all([
      tx.get(pairRef), tx.get(doc(db, 'users', cur.uid)), tx.get(doc(db, 'users', target.uid)),
    ])
    if (!senderSnap.exists() || !targetSnap.exists()) throw err('Could not load both player profiles. Refresh and try again.')
    const senderFriends = senderSnap.data().friendIds || []
    const targetFriends = targetSnap.data().friendIds || []
    if (senderFriends.includes(target.uid) || targetFriends.includes(cur.uid)) {
      throw err('You are already friends with ' + target.username + '.')
    }
    const pair = pairSnap.exists() ? pairSnap.data() : null
    if (pair?.status === 'pending') throw err('A friend request is already pending between you two.')

    // The pair lock is addressed by the unordered UID pair, so simultaneous
    // requests in opposite directions contend on the same transaction document.
    tx.set(requestRef, request)
    tx.set(pairRef, {
      from: cur.uid, to: target.uid, status: 'pending', requestId: requestRef.id, ts: request.ts,
    })
  })
  return { ok: true }
}

function friendRequestPairRef(uidA, uidB) {
  const [first, second] = String(uidA) < String(uidB) ? [String(uidA), String(uidB)] : [String(uidB), String(uidA)]
  return doc(db, 'friendRequestPairs', first, 'partners', second)
}

async function attachFriendRequestPeerRole(request, currentUid) {
  const normalized = { ...request }
  if (String(normalized.from) === String(currentUid) && !normalized.toRole) {
    normalized.toRole = (await getProfile(normalized.to))?.role || 'member'
  } else if (String(normalized.to) === String(currentUid) && !normalized.fromRole) {
    normalized.fromRole = (await getProfile(normalized.from))?.role || 'member'
  }
  return normalized
}

export async function listFriendRequests() {
  const cur = await thisGetCurrent()
  if (!cur) return { incoming: [], outgoing: [] }
  if (!isFirebaseConfigured) {
    const reqs = lsRead(LS.friendReqs, [])
    const [incoming, outgoing] = await Promise.all([
      Promise.all(reqs.filter((r) => r.to === cur.uid && r.status === 'pending').map((r) => attachFriendRequestPeerRole(r, cur.uid))),
      Promise.all(reqs.filter((r) => r.from === cur.uid && r.status === 'pending').map((r) => attachFriendRequestPeerRole(r, cur.uid))),
    ])
    return { incoming, outgoing }
  }
  const col = collection(db, 'friendRequests')
  const [inc, out] = await Promise.all([
    getDocs(query(col, where('to', '==', cur.uid), where('status', '==', 'pending'), qLimit(50))),
    getDocs(query(col, where('from', '==', cur.uid), where('status', '==', 'pending'), qLimit(50))),
  ])
  const [incoming, outgoing] = await Promise.all([
    Promise.all(inc.docs.map((d) => attachFriendRequestPeerRole({ id: d.id, ...d.data() }, cur.uid))),
    Promise.all(out.docs.map((d) => attachFriendRequestPeerRole({ id: d.id, ...d.data() }, cur.uid))),
  ])
  return {
    incoming: incoming.sort((a, b) => b.ts - a.ts),
    outgoing: outgoing.sort((a, b) => b.ts - a.ts),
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
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(reqRef)
    if (!snap.exists()) throw err('Request not found.')
    const req = snap.data()
    if (req.to !== cur.uid) throw err('This request is not addressed to you.')
    if (req.status !== 'pending') throw err('This friend request has already been resolved. Refresh your requests.')

    const pairRef = friendRequestPairRef(req.from, req.to)
    const pairSnap = await tx.get(pairRef)
    const pair = pairSnap.exists() ? pairSnap.data() : null
    if (pair?.status === 'pending' && pair.requestId !== requestId) {
      throw err('A newer request is pending between you two. Refresh your requests.')
    }

    const stamp = now()
    let meRef, themRef, meFriends = [], themFriends = []
    if (accept) {
      meRef = doc(db, 'users', req.to)
      themRef = doc(db, 'users', req.from)
      const [meSnap, themSnap] = await Promise.all([tx.get(meRef), tx.get(themRef)])
      if (!meSnap.exists() || !themSnap.exists()) throw err('Could not load both player profiles. Refresh and try again.')
      meFriends = meSnap.data().friendIds || []
      themFriends = themSnap.data().friendIds || []
    }

    tx.update(reqRef, { status: accept ? 'accepted' : 'declined', resolvedAt: stamp })
    // Backfill a pair lock for legacy auto-ID requests in the same transaction.
    // For new requests, this atomically resolves the existing pending lock.
    tx.set(pairRef, {
      from: req.from, to: req.to, status: accept ? 'accepted' : 'declined',
      requestId, ts: Number(req.ts) || stamp, resolvedAt: stamp,
    })

    if (accept) {
      if (!meFriends.includes(req.from)) tx.update(meRef, { friendIds: arrayUnion(req.from) })
      if (!themFriends.includes(req.to)) tx.update(themRef, { friendIds: arrayUnion(req.to) })
    }
  })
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
const DIRECT_MESSAGE_REACTIONS = Object.freeze(['👍', '❤️', '😂', '🔥'])
const DIRECT_MESSAGE_REACTION_SET = new Set(DIRECT_MESSAGE_REACTIONS)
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
  const members = Array.isArray(data.members) ? data.members.map(String) : []
  const readReceipts = {}
  for (const uid of members) {
    const receipt = data.readReceipts?.[uid]
    if (!receipt || typeof receipt !== 'object') continue
    readReceipts[uid] = {
      messageId: String(receipt.messageId || '').slice(0, 160),
      messageAt: toMillis(receipt.messageAt) || 0,
      readAt: toMillis(receipt.readAt) || 0,
    }
  }
  return {
    id,
    members,
    lastMessage: summaryFresh ? String(data.lastMessage || '').slice(0, 180) : '',
    lastSenderUid: summaryFresh ? String(data.lastSenderUid || '') : '',
    lastMessageId: summaryFresh ? String(data.lastMessageId || '').slice(0, 160) : '',
    lastMessageAt: lastMessageAt || 0,
    readReceipts,
    createdAt: toMillis(data.createdAt) || now(),
    updatedAt: toMillis(data.updatedAt) || toMillis(data.createdAt) || now(),
  }
}

function normalizeDirectMessageReactions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const entries = []
  for (const [uid, rawEmojis] of Object.entries(value).slice(0, 2)) {
    if (!uid || uid.length > 128 || !Array.isArray(rawEmojis)) continue
    const emojis = [...new Set(rawEmojis.map(String).filter((emoji) => DIRECT_MESSAGE_REACTION_SET.has(emoji)))]
    if (emojis.length) entries.push([uid, emojis])
  }
  return Object.fromEntries(entries)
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
    reactions: normalizeDirectMessageReactions(data.reactions),
    deliveryRequiresAck: data.deliveryRequiresAck === true,
    deliveredAt: toMillis(data.deliveredAt),
    replyTo: data.replyTo && typeof data.replyTo === 'object' ? {
      id: String(data.replyTo.id || '').slice(0, 160),
      senderUid: String(data.replyTo.senderUid || '').slice(0, 160),
      senderName: String(data.replyTo.senderName || 'player').slice(0, 20),
      text: String(data.replyTo.text || '').slice(0, 220),
    } : null,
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
    const created = { id, members: [String(cur.uid), String(friendUid)].sort(), createdAt: stamp, updatedAt: stamp, lastMessageAt: stamp, lastMessage: '', lastSenderUid: '', lastMessageId: '', readReceipts: {} }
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
  let currentUid = ''
  let messageMap = new Map()
  const deliveryAcked = new Set()
  const acknowledgeMessages = (items) => {
    if (!active || !socket?.connected || !currentUid) return
    const ids = [...new Set((Array.isArray(items) ? items : [items])
      .filter((message) => message && message.deliveryRequiresAck && !message.deliveredAt
        && String(message.senderUid || '') !== currentUid && message.id && !deliveryAcked.has(String(message.id)))
      .map((message) => String(message.id)))].slice(0, 50)
    if (!ids.length) return
    ids.forEach((id) => deliveryAcked.add(id))
    socket.emit('dm:delivered', { chatId: String(chatId), messageIds: ids }, (response) => {
      if (!response?.ok) ids.forEach((id) => deliveryAcked.delete(id))
    })
  }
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
    acknowledgeMessages(message)
  }
  const onDelivery = (payload) => {
    if (String(payload?.chatId || '') !== String(chatId)) return
    const id = String(payload?.messageId || '')
    const message = messageMap.get(id)
    if (!message) return
    messageMap.set(id, { ...message, deliveredAt: Number(payload.deliveredAt) || now() })
    deliveryAcked.delete(id)
    publish()
  }
  const onSaved = (payload) => {
    if (String(payload?.chatId || '') !== String(chatId)) return
    const message = messageMap.get(String(payload?.id || ''))
    if (!message) return
    messageMap.set(message.id, { ...message, pending: false })
    publish()
  }
  const onReaction = (payload) => {
    if (String(payload?.chatId || '') !== String(chatId)) return
    const message = messageMap.get(String(payload?.messageId || ''))
    if (!message) return
    messageMap.set(message.id, { ...message, reactions: normalizeDirectMessageReactions(payload.reactions) })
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
    const incoming = []
    for (const item of response.messages || []) {
      const message = normalizeDirectMessage(item.id, item)
      if (!isDirectMessageFresh(message)) continue
      messageMap.set(message.id, message)
      if (message.deliveryRequiresAck && !message.deliveredAt && message.senderUid !== currentUid) incoming.push(message)
    }
    publish()
    acknowledgeMessages(incoming)
  }
  const onConnect = () => {
    if (initialized) void loadMessages().catch((error) => { if (active) onError(error) })
  }
  const onDisconnect = () => {
    deliveryAcked.clear()
    if (active) onError(err('The chat connection dropped. Reconnecting… your messages will refresh automatically.'))
  }
  const start = async () => {
    const profile = await thisGetCurrent()
    if (!active || !profile) return
    currentUid = String(profile.uid || '')
    socket = currentSocket(profile)
    socket.on('dm:message', acceptMessage)
    socket.on('dm:delivery', onDelivery)
    socket.on('dm:message:saved', onSaved)
    socket.on('dm:reaction', onReaction)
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
      socket.off('dm:delivery', onDelivery)
      socket.off('dm:message:saved', onSaved)
      socket.off('dm:reaction', onReaction)
      socket.off('dm:message:expired', onExpired)
      socket.off('dm:typing', onTypingEvent)
      socket.off('connect', onConnect)
      socket.off('disconnect', onDisconnect)
      if (socket.connected) socket.emit('dm:unsubscribe', { chatId: String(chatId) })
    }
  }
}

/** Toggle one whitelisted reaction on a fresh, member-only direct message. */
export async function setDirectMessageReaction(chatId, messageId, rawEmoji) {
  const cur = await thisGetCurrent()
  const id = String(chatId || '')
  const message = String(messageId || '')
  const emoji = String(rawEmoji || '')
  if (!cur || !id || !message) throw err('Sign in and open a valid private conversation first.')
  if (cur.banned) throw err('This account cannot react to private messages.')
  if (!DIRECT_MESSAGE_REACTION_SET.has(emoji)) throw err('Choose one of the available quick reactions.')
  if (id.length > 300 || id.includes('/') || message.length > 160 || message.includes('/')) throw err('Choose a valid message.')

  if (!isFirebaseConfigured) {
    const chat = localDirectChats().find((item) => item.id === id && Array.isArray(item.members) && item.members.includes(cur.uid))
    if (!chat) throw err('That conversation is no longer available.')
    const friendUid = chat.members.find((member) => member !== cur.uid)
    await assertMutualFriends(cur.uid, friendUid)
    const all = lsRead(LS.directMessages, {})
    const thread = Array.isArray(all[id]) ? all[id] : []
    const found = thread.find((item) => String(item?.id || '') === message)
    if (!found || !isDirectMessageFresh(found)) throw err('That message is no longer available.')
    if (found.pending) throw err('Wait until this message finishes saving before reacting.')
    const reactions = normalizeDirectMessageReactions(found.reactions)
    const own = reactions[cur.uid] || []
    const nextOwn = own.includes(emoji) ? own.filter((item) => item !== emoji) : [...own, emoji]
    if (nextOwn.length) reactions[cur.uid] = nextOwn
    else delete reactions[cur.uid]
    found.reactions = reactions
    lsWrite(LS.directMessages, all)
    window.dispatchEvent(new Event('ah:direct-chat'))
    return reactions
  }

  const response = await emitAck(currentSocket(cur), 'dm:reaction:set', {
    chatId: id,
    messageId: message,
    emoji,
  }, RENDER_SOCKET_ACK_TIMEOUT_MS)
  if (!response?.ok) throw socketResponseError(response, 'The message reaction could not be saved. Please retry.')
  return normalizeDirectMessageReactions(response.reactions)
}

/** Mark the newest visible direct message as read for this signed-in friend. */
export async function markDirectChatRead(chatId, messageId) {
  const cur = await thisGetCurrent()
  const id = String(chatId || '')
  const message = String(messageId || '')
  if (!cur || !id || !message) throw err('Sign in and open a valid private conversation first.')
  if (cur.banned) throw err('This account cannot update private-message receipts.')

  if (!isFirebaseConfigured) {
    const chats = lsRead(LS.directChats, [])
    const chat = chats.find((item) => item?.id === id && Array.isArray(item.members) && item.members.includes(cur.uid))
    if (!chat) throw err('That conversation is no longer available.')
    const storedMessages = pruneLocalDirectMessages(id)
    const found = storedMessages.find((item) => String(item?.id || '') === message)
    if (!found || !isDirectMessageFresh(found)) throw err('That message is no longer available.')
    const previous = chat.readReceipts?.[cur.uid] || {}
    if (previous.messageId === message || Number(previous.messageAt || 0) > Number(found.createdAt || 0)) {
      return normalizeDirectChat(id, chat)
    }
    chat.readReceipts = {
      ...(chat.readReceipts || {}),
      [cur.uid]: { messageId: message, messageAt: Number(found.createdAt) || now(), readAt: now() },
    }
    lsWrite(LS.directChats, chats)
    window.dispatchEvent(new Event('ah:direct-chat'))
    return normalizeDirectChat(id, chat)
  }

  const response = await emitAck(currentSocket(cur), 'dm:read', { chatId: id, messageId: message }, RENDER_SOCKET_ACK_TIMEOUT_MS)
  if (!response?.ok || !response.chat?.id) throw socketResponseError(response, 'The read receipt could not be saved. Please retry.')
  return normalizeDirectChat(response.chat.id, response.chat)
}

/** Load authoritative recipient receipt and server-side push state for an own message. */
export async function getDirectMessageInfo(chatId, messageId) {
  const cur = await thisGetCurrent()
  const id = String(chatId || '')
  const messageId_ = String(messageId || '')
  if (!cur || !id || !messageId_) throw err('Sign in and open a valid private conversation first.')

  if (!isFirebaseConfigured) {
    const chat = localDirectChats().find((item) => item.id === id && item.members.includes(String(cur.uid)))
    const message = pruneLocalDirectMessages(id).find((item) => String(item?.id || '') === messageId_)
    if (!chat || !message || String(message.senderUid || '') !== String(cur.uid)) {
      throw err('Message information is available only for your outgoing messages.')
    }
    const recipientUid = chat.members.find((member) => member !== String(cur.uid))
    const receipt = chat.readReceipts?.[recipientUid] || null
    const readThrough = receipt && (String(receipt.messageId || '') === messageId_
      || (Number(receipt.messageAt) > 0 && Number(message.createdAt) < Number(receipt.messageAt)))
    return {
      chatId: id,
      messageId: messageId_,
      createdAt: Number(message.createdAt) || 0,
      deliveredAt: Number(message.deliveredAt) || 0,
      readAt: readThrough ? Number(receipt.readAt) || 0 : 0,
      pushEnabled: false,
    }
  }

  const response = await emitAck(currentSocket(cur), 'dm:info', { chatId: id, messageId: messageId_ }, RENDER_SOCKET_ACK_TIMEOUT_MS)
  if (!response?.ok || !response.info) throw socketResponseError(response, 'Message information could not be loaded. Please retry.')
  return response.info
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

export async function sendDirectMessage(friendUid, rawText, { replyToId = '' } = {}) {
  const cur = await thisGetCurrent()
  if (!cur) throw err('Sign in to message your friends.')
  if (cur.banned) throw err('This account cannot send messages.')
  const filtered = filterChatText(rawText, DIRECT_MESSAGE_MAX)
  if (!filtered.text) throw err('Write a message before sending.')
  const replyId = String(replyToId || '').slice(0, 160)

  if (!isFirebaseConfigured) {
    const chat = await getOrCreateDirectChat(friendUid)
    const all = lsRead(LS.directMessages, {})
    const existing = pruneLocalDirectMessages(chat.id)
    const target = replyId ? existing.find((item) => String(item.id || '') === replyId) : null
    if (replyId && !target) throw err('That message is no longer available to reply to.')
    const message = {
      senderUid: cur.uid,
      senderName: String(cur.username || 'player').slice(0, 20),
      avatarColor: String(cur.avatarColor || avatarColorFor(cur.username || 'player')).slice(0, 16),
      text: filtered.text,
      flagged: filtered.flagged,
      ...(target ? { replyTo: {
        id: String(target.id),
        senderUid: String(target.senderUid || ''),
        senderName: String(target.senderName || 'player').slice(0, 20),
        text: String(target.text || '').slice(0, 220),
      } } : {}),
    }
    const stamp = now()
    const expiresAt = stamp + DIRECT_MESSAGE_RETENTION_MS
    const stored = [...existing, { id: uid(), ...message, createdAt: stamp, expiresAt }].slice(-DIRECT_MESSAGE_WINDOW)
    all[chat.id] = stored
    lsWrite(LS.directMessages, all)
    const chats = localDirectChats().map((item) => item.id === chat.id
      ? { ...item, updatedAt: stamp, lastMessageAt: stamp, lastMessage: 'New message', lastSenderUid: cur.uid, lastMessageId: stored.at(-1).id }
      : item)
    lsWrite(LS.directChats, chats)
    window.dispatchEvent(new Event('ah:direct-chat'))
    return { ...normalizeDirectMessage(stored.at(-1).id, stored.at(-1)), masked: filtered.flagged, queued: false }
  }

  const response = await emitAck(currentSocket(cur), 'dm:send', {
    friendUid: String(friendUid || ''),
    text: filtered.text,
    ...(replyId ? { replyToId: replyId } : {}),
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
  const createdAt = now()
  const note = {
    scope: 'global', type: 'global', targets: [], title: String(title).slice(0, 120), body: String(body).slice(0, 500),
    createdBy: cur.username, createdByUid: cur.uid, ts: createdAt, createdAt, readBy: [],
  }
  if (!isFirebaseConfigured) {
    const id = uid()
    const all = lsRead(LS.notifications, [])
    all.push({ id, ...note })
    lsWrite(LS.notifications, all)
    window.dispatchEvent(new Event('ah:notifications'))
    return { id, push: { ok: false, reason: 'local-demo' } }
  }
  const saved = await requestArcadeServer('/admin/notifications/global', { method: 'POST', body: { title: note.title, body: note.body } })
  const push = await dispatchGlobalNotificationPush({ notificationId: saved.id })
  return { id: saved.id, push }
}

export async function sendPrivateNotification({ targetUids, title, body, type = 'private' }) {
  const cur = await thisGetCurrent()
  if (!cur) throw err('Sign in required.')
  if (!roleAtLeast(profileRole(cur), 'admin')) throw err('Admins may send private notifications only.')
  const targets = [...new Set((targetUids || []).filter(Boolean))]
  if (!targets.length) throw err('Pick at least one player.')
  const createdAt = now()
  const note = {
    scope: 'private', targets, type, title: String(title).slice(0, 120), body: String(body).slice(0, 500),
    createdBy: cur.username, createdByUid: cur.uid, ts: createdAt, createdAt, readBy: [],
  }
  if (!isFirebaseConfigured) {
    const all = lsRead(LS.notifications, [])
    all.push({ id: uid(), ...note })
    lsWrite(LS.notifications, all)
    window.dispatchEvent(new Event('ah:notifications'))
    return
  }
  await requestArcadeServer('/admin/notifications/private', {
    method: 'POST',
    body: { targetUids: targets, title: note.title, body: note.body },
  })
}

/** Game invite notification — sent from the Friends page. */
export async function sendGameInvite({ targetUid, gameId, gameName, roomCode }) {
  const cur = await thisGetCurrent()
  if (!cur) throw err('Sign in to invite players.')
  const createdAt = now()
  const note = {
    scope: 'private', targets: [targetUid], type: 'invite',
    title: `${cur.username} invited you to play ${gameName}`,
    body: roomCode ? `Tap to join the match. Room code: ${roomCode}` : `Tap to open ${gameName} and create a room to play together.`,
    roomCode: roomCode || null, gameId,
    createdBy: cur.username, createdByUid: cur.uid, ts: createdAt, createdAt, readBy: [],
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

let notificationIndexFallbackWarned = false
async function fetchNotificationDocs(col, filters, orderedLimit, fallbackLimit = orderedLimit) {
  try {
    return await getDocs(query(col, ...filters, orderBy('ts', 'desc'), qLimit(orderedLimit)))
  } catch (error) {
    const missingCompositeIndex = /query requires an index/i.test(String(error?.message || error || ''))
    if (!missingCompositeIndex) throw error
    if (!notificationIndexFallbackWarned) {
      notificationIndexFallbackWarned = true
      console.warn('[notifications] composite timestamp index is not ready; using a bounded client-sort fallback')
    }
    // A single-field scope/array index needs no composite index. Keep the fallback
    // bounded; the result is still sorted by display timestamp before rendering.
    return getDocs(query(col, ...filters, qLimit(fallbackLimit)))
  }
}

export async function listMyNotifications(max = 60) {
  const cur = await thisGetCurrent()
  if (!cur) return { global: [], private: [] }
  const safeMax = Math.max(1, Math.min(100, Number(max) || 60))
  const cutoff = now() - 90 * 24 * 60 * 60 * 1000
  if (!isFirebaseConfigured) {
    const all = lsRead(LS.notifications, [])
      .filter((n) => notificationCreatedAt(n) >= cutoff)
      .map((n) => ({ ...n, ts: notificationDisplayAt(n), createdAt: notificationCreatedAt(n) }))
    return {
      global: all.filter((n) => n.scope === 'global').sort((a, b) => b.ts - a.ts).slice(0, safeMax),
      private: all.filter((n) => n.scope === 'private' && (n.targets || []).includes(cur.uid)).sort((a, b) => b.ts - a.ts).slice(0, safeMax),
    }
  }
  const col = collection(db, 'notifications')
  const fallbackMax = Math.min(300, safeMax * 3)
  const [g, p] = await Promise.all([
    fetchNotificationDocs(col, [where('scope', '==', 'global')], safeMax, fallbackMax),
    fetchNotificationDocs(col, [where('targets', 'array-contains', cur.uid)], safeMax, fallbackMax),
  ])
  const norm = (d) => {
    const data = d.data()
    return { id: d.id, ...data, ts: notificationDisplayAt(data), createdAt: notificationCreatedAt(data) }
  }
  return {
    global: g.docs.map(norm).filter((n) => n.createdAt >= cutoff).sort((a, b) => b.ts - a.ts),
    private: p.docs.map(norm).filter((n) => n.createdAt >= cutoff).sort((a, b) => b.ts - a.ts),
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
    fetchNotificationDocs(col, [where('scope', '==', 'global')], 25, 75),
    fetchNotificationDocs(col, [where('targets', 'array-contains', cur.uid)], 25, 75),
  ])
  const count = [...g.docs, ...p.docs].filter((d) => {
    const data = d.data()
    return notificationCreatedAt(data) >= cutoff && !(data.readBy || []).includes(cur.uid)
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
  await requireOperator()
  if (!isFirebaseConfigured) {
    const next = { ...lsRead(LS.settings, {}), ...partial, updatedAt: now() }
    lsWrite(LS.settings, next)
    window.dispatchEvent(new Event('ah:settings'))
    return next
  }
  const result = await requestArcadeServer('/admin/settings', { method: 'PATCH', body: partial })
  return result.settings || getSiteSettings()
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
// ADMIN (server-authorized role endpoints; local demo mirrors the role checks)
// ════════════════════════════════════════════════════════════════════════════
async function requireAdminRole(minimumRole = 'viewer') {
  const cur = await thisGetCurrent()
  if (!cur || !roleAtLeast(profileRole(cur), minimumRole)) {
    throw err(`${minimumRole[0].toUpperCase()}${minimumRole.slice(1)} role or higher is required for this action.`)
  }
  return cur
}

async function requireOperator() { return requireAdminRole('operator') }

export async function adminListUsers({ search = '', max = 60 } = {}) {
  await requireAdminRole('viewer')
  const qtext = String(search || '').trim().toLowerCase()
  const safeMax = Math.max(1, Math.min(100, Number(max) || 60))
  if (!isFirebaseConfigured) {
    let users = Object.values(lsUsers()).map(publicProfile)
    if (qtext) users = users.filter((u) => u.username.includes(qtext) || (u.email || '').includes(qtext))
    return users.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, safeMax)
  }
  const params = new URLSearchParams({ max: String(safeMax) })
  if (qtext) params.set('search', qtext)
  const result = await requestArcadeServer(`/admin/users?${params}`)
  return Array.isArray(result.users) ? result.users : []
}

export async function adminSetRole(uid_, requestedRole) {
  const actor = await requireAdminRole('admin')
  const role = String(requestedRole || '').toLowerCase()
  if (!validRole(role)) throw err('Choose member, viewer, admin, or operator.')
  if (!isFirebaseConfigured) {
    const users = lsUsers()
    const target = users[uid_]
    if (!target) throw err('That player profile was not found.')
    const actorRole = profileRole(actor)
    const targetRole = profileRole(target)
    if (actorRole !== 'operator' && (!roleAtLeast(actorRole, 'admin') || ROLE_LEVEL[targetRole] >= ROLE_LEVEL.admin || ROLE_LEVEL[role] >= ROLE_LEVEL.admin)) {
      throw err('Admins can assign member or viewer only to members and viewers.')
    }
    if (actor.uid === uid_ && targetRole === 'operator' && role !== 'operator') throw err('You cannot remove your own operator access here.')
    target.role = role
    target.roleUpdatedAt = now()
    target.roleUpdatedBy = actor.uid
    lsWrite(LS.users, users)
    invalidateProfileCache(uid_)
    window.dispatchEvent(new Event('ah:auth'))
    return { uid: uid_, role }
  }
  const result = await requestArcadeServer(`/admin/users/${encodeURIComponent(uid_)}/role`, { method: 'PATCH', body: { role } })
  invalidateProfileCache(uid_)
  return { uid: result.uid, role: result.role }
}

export async function adminSetBanned(uid_, banned) {
  const actor = await requireAdminRole('admin')
  if (!isFirebaseConfigured) {
    const users = lsUsers()
    const target = users[uid_]
    if (!target) throw err('That player profile was not found.')
    if (actor.uid === uid_) throw err('You cannot ban your own account.')
    const actorRole = profileRole(actor)
    const targetRole = profileRole(target)
    if (actorRole !== 'operator' && (!roleAtLeast(actorRole, 'admin') || ROLE_LEVEL[targetRole] >= ROLE_LEVEL.admin)) {
      throw err('Admins can manage only members and viewers.')
    }
    target.banned = banned === true
    if (target.banned) { target.online = false; target.lastSeen = now() }
    target.moderationUpdatedAt = now()
    target.moderationUpdatedBy = actor.uid
    lsWrite(LS.users, users)
    invalidateProfileCache(uid_)
    return { uid: uid_, banned: target.banned }
  }
  const result = await requestArcadeServer(`/admin/users/${encodeURIComponent(uid_)}/ban`, { method: 'PATCH', body: { banned: banned === true } })
  invalidateProfileCache(uid_)
  return result
}

export async function adminDeleteUser(uid_) {
  await requireOperator()
  if (!isFirebaseConfigured) {
    const users = lsUsers(); const victim = users[uid_]
    delete users[uid_]; lsWrite(LS.users, users)
    if (victim) { const un = lsUsernames(); delete un[victim.username]; lsWrite(LS.usernames, un) }
    const secrets = lsSecrets(); delete secrets[uid_]; lsWrite(LS.secrets, secrets)
    invalidateProfileCache(uid_)
    return
  }
  const result = await requestArcadeServer(`/admin/users/${encodeURIComponent(uid_)}`, { method: 'DELETE' })
  invalidateProfileCache(uid_)
  return result
}

export async function adminLeaderboardSnapshot() {
  await requireAdminRole('viewer')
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
  const result = await requestArcadeServer('/admin/leaderboards')
  return result.boards || out
}

export async function adminDeleteLeaderboardEntry(gameId, uid_) {
  await requireOperator()
  if (gameId === 'pacman') throw err('That Pac-Man board is no longer available.')
  if (!isFirebaseConfigured) {
    lsWrite(LS.scores, lsRead(LS.scores, []).filter((s) => !(s.gameId === gameId && s.uid === uid_)))
    return
  }
  await requestArcadeServer(`/admin/leaderboards/${encodeURIComponent(gameId)}/entries/${encodeURIComponent(uid_)}`, { method: 'DELETE' })
}

export async function adminClearLeaderboard(gameId) {
  await requireOperator()
  if (gameId === 'pacman') throw err('That Pac-Man board is no longer available.')
  if (!isFirebaseConfigured) {
    lsWrite(LS.scores, lsRead(LS.scores, []).filter((s) => s.gameId !== gameId))
    return
  }
  await requestArcadeServer(`/admin/leaderboards/${encodeURIComponent(gameId)}`, { method: 'DELETE' })
}

export async function adminContactMessages(max = 30) {
  await requireAdminRole('viewer')
  const safeMax = Math.max(1, Math.min(100, Number(max) || 30))
  if (!isFirebaseConfigured) return lsRead(LS.contact, []).slice(0, safeMax)
  const result = await requestArcadeServer(`/admin/contact?max=${safeMax}`)
  return Array.isArray(result.messages) ? result.messages : []
}

export async function adminListNotifications({ limit = 60, cursor = '' } = {}) {
  await requireAdminRole('viewer')
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 60))
  if (!isFirebaseConfigured) {
    const all = lsRead(LS.notifications, [])
      .filter((note) => note?.type !== 'invite' && ['global', 'private'].includes(note?.scope))
      .map((note) => ({ ...note, ts: notificationDisplayAt(note), createdAt: notificationCreatedAt(note) }))
      .sort((a, b) => b.ts - a.ts)
    const offset = Math.max(0, Number(cursor) || 0)
    const items = all.slice(offset, offset + safeLimit)
    return { items, nextCursor: offset + items.length < all.length ? String(offset + items.length) : null }
  }
  const params = new URLSearchParams({ limit: String(safeLimit) })
  if (cursor) params.set('cursor', cursor)
  const result = await requestArcadeServer(`/admin/notifications?${params}`)
  return { items: Array.isArray(result.items) ? result.items : [], nextCursor: result.nextCursor || null }
}

export async function adminUpdateNotificationTimestamp(notificationId, ts) {
  const actor = await requireAdminRole('admin')
  const value = Number(ts)
  if (!Number.isFinite(value) || Math.abs(value) > 8.64e15) throw err('Choose a valid date and time.')
  if (!isFirebaseConfigured) {
    const all = lsRead(LS.notifications, [])
    const note = all.find((item) => item.id === notificationId)
    if (!note) throw err('That notification no longer exists.')
    if (note.createdAt == null) note.createdAt = notificationCreatedAt(note) || now()
    note.ts = Math.trunc(value)
    note.editedAt = now()
    note.editedByUid = actor.uid
    lsWrite(LS.notifications, all)
    window.dispatchEvent(new Event('ah:notifications'))
    return { id: notificationId, ts: note.ts, createdAt: note.createdAt }
  }
  const result = await requestArcadeServer(`/admin/notifications/${encodeURIComponent(notificationId)}/timestamp`, {
    method: 'PATCH',
    body: { ts: Math.trunc(value) },
  })
  return result
}

export async function adminUpdateNotificationContent(notificationId, { title, body } = {}) {
  const actor = await requireAdminRole('admin')
  const cleanTitle = String(title || '').trim()
  const cleanBody = String(body || '').trim()
  if (!cleanTitle || cleanTitle.length > 120 || !cleanBody || cleanBody.length > 500) {
    throw err('Provide a title of up to 120 characters and a message of up to 500 characters.')
  }
  if (!isFirebaseConfigured) {
    const all = lsRead(LS.notifications, [])
    const note = all.find((item) => item.id === notificationId)
    if (!note) throw err('That notification no longer exists.')
    if (!['global', 'private'].includes(note.scope) || note.type === 'invite') {
      throw err('Game invites and other system notifications cannot be edited here.')
    }
    note.title = cleanTitle
    note.body = cleanBody
    note.contentEditedAt = now()
    note.contentEditedByUid = actor.uid
    lsWrite(LS.notifications, all)
    window.dispatchEvent(new Event('ah:notifications'))
    return { id: notificationId, title: cleanTitle, body: cleanBody }
  }
  return requestArcadeServer(`/admin/notifications/${encodeURIComponent(notificationId)}/content`, {
    method: 'PATCH',
    body: { title: cleanTitle, body: cleanBody },
  })
}

export async function adminRestoreLegacyAccount(payload) {
  await requireOperator()
  if (!isFirebaseConfigured) throw err('Legacy account restoration requires Firebase Authentication and the trusted server.')
  return requestArcadeServer('/admin/legacy-restore', { method: 'POST', body: payload })
}

export async function adminDashboard() {
  await requireAdminRole('viewer')
  if (!isFirebaseConfigured) {
    const users = Object.values(lsUsers())
    const scores = lsRead(LS.scores, []).filter((item) => item?.gameId !== 'pacman' && Number(item.best) > 0)
    const boards = await adminLeaderboardSnapshot()
    return {
      stats: {
        users: users.length,
        online: users.filter((u) => u.online).length,
        banned: users.filter((u) => u.banned).length,
        plays: scores.reduce((a, s) => a + (s.plays || 0), 0),
        scoreEntries: scores.length,
        contact: lsRead(LS.contact, []).length,
      },
      boards,
    }
  }
  const result = await requestArcadeServer('/admin/stats')
  return { stats: result.stats || {}, boards: result.boards || {} }
}

export async function adminStats() {
  return (await adminDashboard()).stats
}

export { isFirebaseConfigured }

/** Read per-friend DM push mutes from the authenticated server-only preference store. */
export async function listMutedDirectMessageSenders() {
  const cur = await thisGetCurrent()
  if (!cur) throw err('Sign in to view direct-message push settings.')
  if (!isFirebaseConfigured) return []
  const result = await requestArcadeServer('/push/preferences')
  return Array.isArray(result.mutedDirectMessageSenders)
    ? [...new Set(result.mutedDirectMessageSenders.map(String).filter(Boolean))]
    : []
}

/** Mute or unmute one accepted friend's direct-message pushes (not admin notices). */
export async function setDirectMessagePushMuted(friendUid, muted) {
  const cur = await thisGetCurrent()
  if (!cur) throw err('Sign in to manage direct-message push settings.')
  if (typeof muted !== 'boolean') throw err('Choose whether to mute or unmute this friend.')
  if (!isFirebaseConfigured) throw err('Direct-message push settings require the authenticated push server.')
  return requestArcadeServer('/push/preferences/direct-message', {
    method: 'PATCH',
    body: { friendUid: String(friendUid || ''), muted },
  })
}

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
