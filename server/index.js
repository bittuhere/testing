/**
 * Arcade Hub — multiplayer backend (Node.js + Socket.IO)
 * ======================================================
 * Deploy on Render (Free tier works):
 *   Root directory: server
 *   Build command:  npm install
 *   Start command:  npm start
 *   Health check path: /ping  (GET or HEAD — both return 200 with no body work)
 *   /ping   — liveness probe, unauthenticated, no Firestore/socket access
 *   /health — detailed probe (rooms, uptime), same purpose
 *
 * Security model
 * --------------
 * Set FIREBASE_SERVICE_ACCOUNT_JSON (the full service-account JSON as one env var)
 * and the server verifies Firebase ID tokens on every socket connection — usernames
 * cannot be forged. Without it, the server trusts the client-provided handshake
 * (uid + username); fine for local testing only.
 *
 * Push notifications (optional)
 * -----------------------------
 * With the same service account, opted-in devices receive authenticated FCM
 * pushes for friend messages, operator/global broadcasts and game invites.
 * Private tokens live in pushTokens/{sha256(token)}; persistent dynamic limits
 * live in pushRateLimits/{target_uid} and pushRateLimits/global.
 *
 * Wire protocol (JSON over Socket.IO)
 * -----------------------------------
 * client → server
 *   room:create { game }                      → ack { ok, code } | { ok:false, error }
 *   room:join   { game, code }                → ack { ok, state } | { ok:false, error }
 *   room:leave  { code }                      (no ack)
 *   room:chat   { code, text }                → room:event { type:'chat', ... }
 *   room:rematch{ code }                      → fresh state broadcast
 *   ttt:move    { code, index }               → room:state
 *   rps:pick    { code, choice }              → room:state (choicesMade, then reveal)
 *   invite      { toUsername, game, code }    → target socket 'invite' + FCM (optional)
 *
 * server → client
 *   room:state  (full state snapshot; see makeInitialState)
 *   room:event  { type:'chat'|'player-joined'|'player-left'|'notice'|'rematch'|'error', ... }
 *   invite      { from, game, code }
 */

'use strict'

const express = require('express')
const http = require('http')
const cors = require('cors')
const { Server } = require('socket.io')
const { RateLimiterMemory } = require('rate-limiter-flexible')
const { filterChatText, directMessagePushExcerpt } = require('./chat-filter')
const { createDirectMessageService } = require('./direct-messages')
const { createDirectMessageRetentionSweep } = require('./direct-message-retention')
const { createAdminControl, AdminControlError } = require('./admin-control')
const { createPushPreferenceService, shouldSuppressPushForMute } = require('./push-preferences')
const { sha1Hex, sha256Hex, isRecentPasswordAuth, migrateSha1AfterPasswordLogin, storePasswordResetHash } = require('./password-hash')
const crypto = require('crypto')

const PORT = process.env.PORT || 3001
const SERVER_PUBLIC_URL = String(process.env.PUBLIC_SERVER_URL || process.env.RENDER_EXTERNAL_URL || 'https://arcade-hub-bittuhere.onrender.com').replace(/\/+$/, '')
const IS_PRODUCTION = process.env.NODE_ENV === 'production' || process.env.ARCADE_HUB_PRODUCTION === 'true'
// Origins must be scheme://host[:port] — NEVER a path. Use a narrow default
// allowlist; production deployments should set their exact site origin in Render.
const DEFAULT_ALLOWED_ORIGINS = IS_PRODUCTION
  ? 'https://bittuhere.github.io'
  : 'https://bittuhere.github.io,http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173'
// If someone pastes "https://host/path" into the dashboard, strip the path and
// warn, because an Origin header never carries one.
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || DEFAULT_ALLOWED_ORIGINS)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
  .map((entry) => {
    if (entry === '*') return entry
    try {
      const u = new URL(entry)
      if (u.pathname !== '/' && u.pathname !== '') {
        console.warn(`[Arcade Hub] ALLOWED_ORIGINS entry "${entry}" contains a path — using "${u.origin}" instead. Origins never include paths.`)
        return u.origin
      }
      return u.origin
    } catch {
      console.warn(`[Arcade Hub] ALLOWED_ORIGINS entry "${entry}" is not a valid URL — keeping it verbatim (likely matches nothing).`)
      return entry
    }
  })
if (IS_PRODUCTION && ALLOWED_ORIGINS.includes('*')) {
  throw new Error('Wildcard ALLOWED_ORIGINS is forbidden in production; set the exact Arcade Hub origin.')
}
// Accept either name — the Render setup used FIREBASE_SERVICE_ACCOUNT.
const SERVICE_ACCOUNT_JSON = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.FIREBASE_SERVICE_ACCOUNT || ''
if (IS_PRODUCTION && !SERVICE_ACCOUNT_JSON) {
  throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is required in production; refusing unauthenticated DEV MODE.')
}

// Tolerate the three ways people paste a service-account key into a dashboard
// (raw JSON, single-line escaped JSON, base64-encoded JSON).
function parseServiceAccount(raw) {
  if (!raw) return null
  try { return JSON.parse(raw) } catch (_) {}
  try { return JSON.parse(raw.replace(/\\n/g, '\n')) } catch (_) {}
  try { return JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) } catch (_) {}
  return null
}

// ── Optional Firebase Admin (token verification + FCM) ─────────────────────
let admin = null
try {
  if (SERVICE_ACCOUNT_JSON) {
    const serviceAccount = parseServiceAccount(SERVICE_ACCOUNT_JSON)
    if (!serviceAccount) throw new Error('could not parse service-account JSON (set it as one-line JSON, or base64)')
    admin = require('firebase-admin')
    admin.initializeApp({ credential: admin.credential.cert(serviceAccount) })
    console.log('[Arcade Hub] Firebase Admin initialised — ID tokens will be verified, FCM enabled.')
  } else {
    console.warn('[Arcade Hub] FIREBASE_SERVICE_ACCOUNT_JSON not set — DEV MODE: trusting client handshake.')
  }
} catch (err) {
  console.error('[Arcade Hub] Failed to initialise Firebase Admin:', err.message)
  if (IS_PRODUCTION) throw err
  console.warn('[Arcade Hub] Continuing in DEV MODE without token verification.')
  admin = null
}

// Every server boot creates a fresh 40-character, one-time setup code. It is
// kept in process memory and printed only to the server log while the bootstrap
// remains unclaimed; no client endpoint ever returns the secret.
const OPERATOR_BOOTSTRAP_CODE = crypto.randomBytes(20).toString('hex')
const adminControl = admin ? createAdminControl({ admin, operatorCode: OPERATOR_BOOTSTRAP_CODE }) : null
const pushPreferenceService = admin ? createPushPreferenceService({ store: admin.firestore() }) : null
if (adminControl) {
  void adminControl.registrationStatus().then((status) => {
    if (status.needsOperatorCode) {
      console.log(`[bootstrap] One-time operator signup code (40 characters; enter during signup): ${OPERATOR_BOOTSTRAP_CODE}`)
    }
  }).catch((error) => {
    console.warn('[bootstrap] Could not check operator setup status:', error?.code || error?.message || error)
  })
}

// Server-side filter/sanitizer is authoritative. The browser applies the same
// package before emit for immediate feedback, but every socket input is checked again.
const filterChat = filterChatText

// ── Usernames ──────────────────────────────────────────────────────────────
const USERNAME_RE = /^[a-z0-9](?:[a-z0-9]|_(?=[a-z0-9])){1,18}[a-z0-9]$|^[a-z0-9]{3,20}$/
function sanitizeUsername(raw) {
  const v = String(raw || '').trim().toLowerCase()
  if (v.length < 3 || v.length > 20) return null
  if (!/^[a-z0-9_]+$/.test(v)) return null
  if ((v.match(/_/g) || []).length > 1) return null
  if (v.startsWith('_') || v.endsWith('_')) return null
  return v
}
const sanitizeUid = (raw) => String(raw || '').trim().slice(0, 128) || crypto.randomBytes(8).toString('hex')

// ── Rooms ──────────────────────────────────────────────────────────────────
const rooms = new Map()          // code → room
const socketIndex = new Map()    // socket.id → { uid, username }
const uidToSocket = new Map()    // uid → Set<socket.id>
const ROOM_TTL_MS = 2 * 60 * 60 * 1000 // 2h idle → swept

const GAMES = new Set(['tictactoe', 'rpsonline'])
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no confusing chars

function makeCode() {
  for (;;) {
    const code = Array.from({ length: 6 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('')
    if (!rooms.has(code)) return code
  }
}

function freshState(room) {
  if (room.game === 'tictactoe') {
    return {
      code: room.code, game: room.game, started: room.players.length === 2,
      turn: 'X', board: Array(9).fill(null), line: null, winner: null,
      players: playersPayload(room),
    }
  }
  // rpsonline
  return {
    code: room.code, game: room.game, started: room.players.length === 2,
    round: 1, choicesMade: { X: false, O: false }, reveal: null,
    wins: { X: 0, O: 0 }, matchWinner: null,
    players: playersPayload(room),
  }
}

function playersPayload(room) {
  const seat = (i) => (room.players[i] ? { uid: room.players[i].uid, username: room.players[i].username } : null)
  return { X: seat(0), O: seat(1) }
}

function createRoom(game, host) {
  const code = makeCode()
  const room = {
    code, game, hostUid: host.uid,
    players: [host],           // index 0 = X, 1 = O
    state: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  room.state = freshState(room)
  rooms.set(code, room)
  return room
}

function touch(room) { room.updatedAt = Date.now() }

function roomForSocket(socket, code) {
  const room = rooms.get(String(code || '').toUpperCase().trim())
  if (!room) return null
  const seatIndex = room.players.findIndex((p) => p.socketId === socket.id)
  if (seatIndex === -1) return null
  return { room, seatIndex }
}

function broadcastState(io, room) {
  io.to(room.code).emit('room:state', room.state)
}

function emitToRoom(io, code, event, payload) {
  io.to(code).emit(event, payload)
}

// ── Tic-Tac-Toe logic ──────────────────────────────────────────────────────
const LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]]
function applyTttMove(room, seatIndex, index) {
  const s = room.state
  if (s.winner) return { ok: false, error: 'The match is over — rematch to play again.' }
  if (!s.started) return { ok: false, error: 'Waiting for an opponent to join.' }
  const seat = seatIndex === 0 ? 'X' : 'O'
  if (s.turn !== seat) return { ok: false, error: 'Not your turn.' }
  if (!Number.isInteger(index) || index < 0 || index > 8) return { ok: false, error: 'Invalid cell.' }
  if (s.board[index]) return { ok: false, error: 'That cell is taken.' }

  s.board[index] = seat
  for (const line of LINES) {
    const [a, b, c] = line
    if (s.board[a] && s.board[a] === s.board[b] && s.board[b] === s.board[c]) {
      s.winner = seat
      s.line = line
      break
    }
  }
  if (!s.winner && s.board.every(Boolean)) s.winner = 'draw'
  if (!s.winner) s.turn = seat === 'X' ? 'O' : 'X'
  return { ok: true }
}

// ── RPS logic ──────────────────────────────────────────────────────────────
const RPS_CHOICES = new Set(['rock', 'paper', 'scissors'])
const rpsPending = new Map() // code → { X: 'rock', O: null } (server-side only; never broadcast)

function rpsRoundWinner(x, o) {
  if (x === o) return 'draw'
  const beats = { rock: 'scissors', paper: 'rock', scissors: 'paper' }
  return beats[x] === o ? 'X' : 'O'
}

function applyRpsPick(room, seatIndex, choice) {
  const s = room.state
  if (s.matchWinner) return { ok: false, error: 'The match is over — rematch to play again.' }
  if (!s.started) return { ok: false, error: 'Waiting for an opponent to join.' }
  const seat = seatIndex === 0 ? 'X' : 'O'
  const c = String(choice || '').toLowerCase()
  if (!RPS_CHOICES.has(c)) return { ok: false, error: 'Pick rock, paper or scissors.' }

  const pending = rpsPending.get(room.code) || { X: null, O: null }
  if (pending[seat]) return { ok: false, error: 'You already locked in this round.' }
  pending[seat] = c
  rpsPending.set(room.code, pending)
  s.choicesMade[seat] = true

  if (pending.X && pending.O) {
    const roundWinner = rpsRoundWinner(pending.X, pending.O)
    if (roundWinner !== 'draw') s.wins[roundWinner] += 1
    s.reveal = { x: pending.X, o: pending.O, roundWinner }
    if (s.wins.X >= 2 || s.wins.O >= 2) {
      s.matchWinner = s.wins.X >= 2 ? 'X' : 'O'
    } else if (s.round >= 5) {
      s.matchWinner = s.wins.X === s.wins.O ? 'draw' : (s.wins.X > s.wins.O ? 'X' : 'O')
    }
    // Clear picks for the next round (keep result visible until next round starts)
    rpsPending.set(room.code, { X: null, O: null })
    s.round += 1
    s.choicesMade = { X: false, O: false }
  }
  return { ok: true }
}

// ── Online presence ────────────────────────────────────────────────────────
function announceJoin(io, room) {
  if (!room.state.started && room.players.length === 2) {
    room.state.started = true
    // Rebuild state with both seats filled; X always moves first / starts
    const fresh = freshState(room)
    room.state = { ...fresh, started: true }
  }
  emitToRoom(io, room.code, 'room:event', { type: 'player-joined', players: playersPayload(room) })
}

function removeSocketFromRoom(io, socket, room) {
  const before = room.players.length
  room.players = room.players.filter((p) => p.socketId !== socket.id)
  socket.leave(room.code)
  if (room.players.length === 0) {
    rooms.delete(room.code)
    rpsPending.delete(room.code)
    return
  }
  // Surviving player wins forfeit notice; reset to waiting state but keep seat
  const survivor = room.players[0]
  const fresh = freshState(room)
  fresh.started = false
  fresh.players = playersPayload({ ...room, players: [survivor] })
  room.state = fresh
  room.hostUid = survivor.uid
  touch(room)
  if (before > room.players.length) {
    emitToRoom(io, room.code, 'room:event', { type: 'player-left', username: 'opponent' })
    broadcastState(io, room)
  }
}

// ── HTTP + Socket.IO ───────────────────────────────────────────────────────
const app = express()
app.set('trust proxy', 1) // Render terminates TLS at one trusted proxy hop.
app.use(cors({ origin: ALLOWED_ORIGINS.includes('*') ? true : ALLOWED_ORIGINS }))
app.use(express.json({ limit: '16kb' }))

// Coarse API ceiling protects lightweight routes; auth and push endpoints keep
// their own stricter checks. /ping and health probes stay cheap and unthrottled.
const apiLimiter = new RateLimiterMemory({ points: 240, duration: 60, blockDuration: 10, keyPrefix: 'http-api' })
app.use((req, res, next) => {
  if (['/ping', '/health', '/'].includes(req.path)) return next()
  const key = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 100)
  apiLimiter.consume(key).then(() => next(), (result) => {
    const retry = Math.max(1, Math.ceil(Number(result?.msBeforeNext || 1000) / 1000))
    res.set('Retry-After', String(retry)).status(429).json({ ok: false, error: 'Too many requests. Please wait a moment and try again.' })
  })
})

let directMessageService = null

// ── Password gate (legacy SHA-1 → SHA-256 migration after Auth success) ──
const vpBuckets = new Map() // ip → { count, resetAt } (brute-force throttle)

function vpAllow(ip) {
  const nowTs = Date.now()
  const b = vpBuckets.get(ip)
  if (!b || nowTs > b.resetAt) { vpBuckets.set(ip, { count: 1, resetAt: nowTs + 60_000 }); return true }
  if (b.count >= 20) return false
  b.count += 1
  return true
}

const idIsEmail = (v) => String(v || '').includes('@')

// Best-effort provider probe (e.g. ['google.com'] vs ['password','google.com']).
// Never throws — null means "unknown, client falls back to generic messaging".
// Lets the client explain WHY a password fails for Google-only accounts.
async function providersFor(email) {
  try {
    if (!admin || !email) return null
    const u = await admin.auth().getUserByEmail(String(email).trim().toLowerCase())
    return (u.providerData || []).map((p) => p.providerId)
  } catch { return null }
}

app.post('/verify-password', async (req, res) => {
  const identifier = String(req.body?.identifier || '').trim().toLowerCase().slice(0, 320)
  const password = String(req.body?.password || '')
  if (!vpAllow(req.ip || 'unknown')) return res.status(429).json({ ok: false, error: 'Too many attempts — wait a minute.' })
  if (!identifier || !password) return res.status(400).json({ ok: false, error: 'Missing credentials.' })
  if (!admin) {
    // Dev mode without a service account: no server-side hash check — Firebase decides.
    return res.json({ ok: true, email: identifier.includes('@') ? identifier : null })
  }
  try {
    const store = admin.firestore()
    let uid = null
    let email = identifier.includes('@') ? identifier : null
    if (identifier.includes('@')) {
      const snap = await store.collection('users').where('email', '==', identifier).limit(1).get()
      if (!snap.empty) uid = snap.docs[0].id
    } else {
      const uname = await store.doc('usernames/' + identifier).get()
      if (uname.exists) {
        uid = uname.data()?.uid || null
        if (uid) {
          const uDoc = await store.doc('users/' + uid).get()
          email = uDoc.exists ? (uDoc.data()?.email || null) : null
        }
      }
    }
    if (!uid) return res.json({ ok: true, email: null, providers: idIsEmail(identifier) ? await providersFor(identifier) : null }) // unknown account — let Firebase produce the error

    const secretRef = store.doc('secrets/' + uid)
    const secretSnap = await secretRef.get()
    if (!secretSnap.exists) return res.json({ ok: true, email, providers: await providersFor(email) }) // Firebase is the only gate
    const appHash = String(secretSnap.data()?.appHash || '')
    const sha256 = sha256Hex(password)
    if (appHash === sha256) return res.json({ ok: true, email, providers: await providersFor(email) })
    if (appHash === sha1Hex(password)) {
      // Defer migration until Firebase Auth has also accepted the password. This
      // prevents a valid legacy app hash paired with a failed Auth login from
      // being treated as a successful sign-in.
      return res.json({ ok: true, email, migrationRequired: true, providers: await providersFor(email) })
    }
    return res.json({ ok: false, error: 'Incorrect password. Please try again.' })
  } catch (err) {
    console.error('[verify-password] failed:', err)
    return res.json({ ok: true, email: null }) // never hard-block logins on our own error
  }
})


// ══════════════════════════════════════════════════════════════════════════
//  AUTH ACTION LINKS + ARCCOINS ECONOMY  (HTTPS only — no SMTP, Spark-safe)
// ══════════════════════════════════════════════════════════════════════════
//  Email delivery goes through the operator's Google Apps Script web app
//  (apps-script/Code.gs → action "send-mail"). The GAS script is a dumb,
//  secret-protected mail pipe — ALL logic (link generation, templates, rate
//  limits, quotas) lives here. Firebase Admin SDK self-generates the action
//  links, lifting the hosted-link quota to Admin-SDK limits
//  (10k verify / 1.5k password-reset per day).
//
//  Environment variables (Render → Environment):
//    APPS_SCRIPT_URL   — the deployed GAS web app /exec URL
//    MAIL_SECRET       — shared secret; must match GAS Script Property MAIL_SECRET
//    CURRENT_URL       — active site origin+base, e.g. https://bittuhere.github.io/testing
//                        (the client ALSO sends its live baseUrl; see safeBaseUrl)
// ══════════════════════════════════════════════════════════════════════════

const SITE_FALLBACK = (process.env.CURRENT_URL || process.env.SITE_URL || 'https://bittuhere.github.io/testing').trim()
const SITE_FALLBACK_HOST = (() => {
  try { return new URL(SITE_FALLBACK).hostname.toLowerCase() }
  catch { return 'bittuhere.github.io' }
})()
const GAS_MAIL_URL = (process.env.APPS_SCRIPT_URL || '').trim()
const MAIL_SECRET = (process.env.MAIL_SECRET || '').trim()

const nowMs = () => Date.now()
const normalizeEmail_ = (raw) => {
  const email = String(raw || '').trim().toLowerCase()
  if (!/^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(email) || email.length > 320) return null
  return email
}
// Only the configured Pages origin (and localhost dev) are valid bases — prevents open-redirect phishing links.
function safeBaseUrl(input) {
  const fallback = SITE_FALLBACK.endsWith('/') ? SITE_FALLBACK : SITE_FALLBACK + '/'
  const raw = String(input || '').trim()
  if (!raw) return fallback
  try {
    const u = new URL(raw)
    const hostOk = u.hostname.toLowerCase() === SITE_FALLBACK_HOST || u.hostname === 'localhost' || u.hostname === '127.0.0.1'
    if ((u.protocol === 'https:' || u.protocol === 'http:') && hostOk) {
      let base = u.origin + u.pathname
      if (!base.endsWith('/')) base += '/'
      return base
    }
  } catch { /* fall through */ }
  return fallback
}
// Tiny fixed-window in-memory limiter (single Render instance). Resets on restart — acceptable.
function makeLimiter(max, windowMs) {
  const buckets = new Map()
  return (key) => {
    const now = nowMs()
    let b = buckets.get(key)
    if (!b || now > b.resetAt) { b = { count: 0, resetAt: now + windowMs }; buckets.set(key, b) }
    if (b.count >= max) return false
    b.count += 1
    return true
  }
}
const ipKey = (req) => req.ip || req.headers['x-forwarded-for'] || 'unknown'
const sendLinkIpLimit = makeLimiter(20, 10 * 60_000)
const sendLinkEmailLimit = makeLimiter(4, 15 * 60_000)
const analyzeIpLimit = makeLimiter(30, 10 * 60_000)
const repairEmailLimit = makeLimiter(3, 60 * 60_000)
const repairIpLimit = makeLimiter(12, 60 * 60_000)

// ── Branded email template (dark arcade, table-based, Gmail-safe) ─────────
function mailHtml({ kicker, title, bodyHtml, ctaText, ctaUrl, footnote }) {
  const button = ctaUrl
    ? `<tr><td style="padding:6px 32px 0 32px;text-align:center">
         <a href="${ctaUrl}" style="display:inline-block;background:#FFB400;color:#101018;font-family:'Arial Black',Arial,sans-serif;font-size:15px;letter-spacing:1px;text-decoration:none;padding:15px 34px;border-radius:12px;border:3px solid #101018;box-shadow:4px 4px 0 #000">${ctaText}</a>
       </td></tr>
       <tr><td style="padding:14px 32px 0 32px;text-align:center">
         <p style="margin:0;font-size:11px;color:#7A7A90;line-height:1.5">Button not working? Paste this link into your browser:<br><a href="${ctaUrl}" style="color:#3BD6FF;word-break:break-all">${ctaUrl}</a></p>
       </td></tr>`
    : ''
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#0B0B12">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0B0B12;padding:28px 12px">
  <tr><td align="center">
    <table role="presentation" width="520" cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;background:#14141D;border:2px solid #26263A;border-radius:18px;overflow:hidden">
      <tr><td style="background:#FFB400;padding:14px 26px;border-bottom:4px solid #101018">
        <span style="font-family:'Arial Black',Arial,sans-serif;font-size:22px;letter-spacing:2px;color:#101018">🕹 ARCADE&nbsp;HUB</span>
        <span style="float:right;font-family:'Courier New',monospace;font-size:11px;font-weight:700;color:#3A2A00;padding-top:6px;letter-spacing:1px">PLAYER&nbsp;MAIL</span>
      </td></tr>
      <tr><td style="padding:26px 32px 8px 32px">
        <p style="margin:0 0 4px;font-family:'Courier New',monospace;font-size:11px;letter-spacing:2.5px;color:#FF4D8D;text-transform:uppercase">${kicker}</p>
        <h1 style="margin:0 0 12px;font-family:'Arial Black',Arial,sans-serif;font-size:22px;line-height:1.25;color:#F5F5FA">${title}</h1>
        <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.65;color:#C9C9D6">${bodyHtml}</div>
      </td></tr>
      ${button}
      <tr><td style="padding:18px 32px 24px 32px;border-top:1px solid #23232F;margin-top:18px">
        <p style="margin:14px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.6;color:#6E6E84">${footnote}<br>Arcade Hub · <a href="https://bittuhere.github.io/testing/" style="color:#8AE0FF;text-decoration:none">bittuhere.github.io/testing</a></p>
      </td></tr>
    </table>
  </td></tr>
</table></body></html>`
}
const mailText = ({ kicker, title, bodyText, ctaText, ctaUrl, footnote }) =>
  `${kicker}\n${title}\n\n${bodyText}\n${ctaUrl ? `\n${ctaText}: ${ctaUrl}` : ''}\n\n${footnote}\nArcade Hub`

// Send via the GAS relay. Never throws.
async function gasSendMail({ to, subject, html, text }) {
  if (!GAS_MAIL_URL || !MAIL_SECRET) {
    console.warn('[mail] APPS_SCRIPT_URL / MAIL_SECRET not configured — email not sent')
    return false
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const resp = await fetch(GAS_MAIL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      signal: controller.signal,
      body: JSON.stringify({ action: 'send-mail', secret: MAIL_SECRET, to, subject, html, text }),
    })
    const data = await resp.json().catch(() => null)
    if (!data || !data.ok) console.error('[mail] GAS relay rejected:', JSON.stringify(data))
    return !!(data && data.ok)
  } catch (err) {
    console.error('[mail] GAS relay failed:', err.message)
    return false
  } finally {
    clearTimeout(timer)
  }
}

// Generate a self-hosted action link (Admin SDK quota), bypassing Firebase's handler page.
// The app reads the oobCode out of its own URL (#/auth/action?mode=...&oobCode=...).
async function generateCustomLink(type, email, baseUrl) {
  const mode = type === 'verify' ? 'verifyEmail' : 'resetPassword'
  const bare = { handleCodeInApp: false }
  const withContinue = { ...bare, url: `${baseUrl}#/login` }
  const gen = async (settings) =>
    type === 'verify'
      ? admin.auth().generateEmailVerificationLink(email, settings)
      : admin.auth().generatePasswordResetLink(email, settings)
  let link
  try {
    link = await gen(withContinue)
  } catch (err) {
    // Continue URL not in authorized domains? Retry bare — the custom page never uses it.
    console.warn('[auth-link] retrying without continueUrl:', err.code || err.message)
    link = await gen(undefined)
  }
  try {
    const code = new URL(link).searchParams.get('oobCode')
    if (code) return `${baseUrl}#/auth/action?mode=${mode}&oobCode=${encodeURIComponent(code)}`
  } catch { /* fall through */ }
  return link // unwrapped fallback — still a valid Firebase link
}

const EMAIL_COPY = {
  verify: {
    subject: 'Verify your email — Arcade Hub',
    kicker: 'Account security',
    title: 'One tap and your account is verified.',
    bodyHtml: '<p style="margin:0 0 10px">Welcome to the arcade! Confirm this address so your high scores, friends and ArcCoins stay linked to <b>you</b>.</p><p style="margin:0">This link expires in <b style="color:#FFD34D">1 hour</b> and can be used once.</p>',
    bodyText: 'Confirm your email for Arcade Hub. Link expires in 1 hour, single use.',
    ctaText: 'VERIFY MY EMAIL',
    footnote: 'Didn’t create an account? Ignore this email — the link does nothing without your password.',
  },
  reset: {
    subject: 'Reset your Arcade Hub password',
    kicker: 'Password reset',
    title: 'Choose a brand-new password.',
    bodyHtml: '<p style="margin:0 0 10px">Someone (hopefully you) asked to reset the password for this email. The button below opens a secure page to pick a new one.</p><p style="margin:0">If your account was Google-only, this <b>sets its first password</b> — afterwards you can sign in with email <i>and</i> Google.</p><p style="margin:10px 0 0">This link expires in <b style="color:#FFD34D">1 hour</b> and can be used once.</p>',
    bodyText: 'Reset your Arcade Hub password. The link expires in 1 hour, single use. Google-only account? This sets its first password.',
    ctaText: 'SET NEW PASSWORD',
    footnote: 'Didn’t ask for this? Your password is unchanged — you can safely ignore this email.',
  },
  repair: {
    subject: 'Fix your Arcade Hub account — set a password',
    kicker: 'Account repair',
    title: 'Your old account needs a password.',
    bodyHtml: '<p style="margin:0 0 10px">We found your account, but it was created with Google / an old build and a password was never set — that is why logging in crashed before.</p><p style="margin:0">Tap below and choose a password. 30 seconds, then you are back in the arcade with all your scores intact.</p><p style="margin:10px 0 0">This link expires in <b style="color:#FFD34D">1 hour</b> and can be used once.</p>',
    bodyText: 'Set a password for your legacy Arcade Hub account. Link expires in 1 hour, single use.',
    ctaText: 'SET MY PASSWORD',
    footnote: 'Didn’t ask for this repair? Ignore the email — nothing changes until the button is pressed.',
  },
}

// ── POST /auth/send-link — body { email, type: 'verify'|'reset', baseUrl? } ──
app.post('/auth/send-link', async (req, res) => {
  if (!sendLinkIpLimit(ipKey(req))) return res.status(429).json({ ok: false, error: 'Too many requests — wait a few minutes.' })
  const email = normalizeEmail_(req.body?.email)
  const type = req.body?.type === 'reset' ? 'reset' : 'verify'
  if (!email) return res.status(400).json({ ok: false, error: 'Enter a valid email address.' })
  if (!sendLinkEmailLimit(email)) return res.status(429).json({ ok: false, error: 'Too many emails requested — wait 15 minutes.' })
  if (!admin) return res.status(503).json({ ok: false, error: 'Auth service is not configured on the server.' })
  const baseUrl = safeBaseUrl(req.body?.baseUrl)
  try {
    try { await admin.auth().getUserByEmail(email) } catch {
      return res.json({ ok: true }) // don't reveal whether the account exists
    }
    const url = await generateCustomLink(type, email, baseUrl)
    const copy = EMAIL_COPY[type]
    const html = mailHtml({ ...copy, ctaUrl: url })
    const text = mailText({ ...copy, ctaUrl: url })
    const sent = await gasSendMail({ to: email, subject: copy.subject, html, text })
    if (!sent) return res.status(502).json({ ok: false, error: 'The mail relay is unavailable right now — try again shortly.' })
    return res.json({ ok: true })
  } catch (err) {
    console.error('[auth/send-link] failed:', err.code || err.message)
    return res.status(500).json({ ok: false, error: 'Could not create the link — try again shortly.' })
  }
})

// ── POST /auth/analyze — body { email } → account diagnosis (E6) ──────────
app.post('/auth/analyze', async (req, res) => {
  if (!analyzeIpLimit(ipKey(req))) return res.status(429).json({ ok: false, error: 'Too many checks — wait a few minutes.' })
  const email = normalizeEmail_(req.body?.email)
  if (!email) return res.status(400).json({ ok: false, error: 'Enter a valid email address.' })
  const out = { ok: true, exists: false, emailVerified: false, providers: [], hasPassword: false, hasGoogle: false }
  if (!admin) return res.status(503).json({ ok: false, error: 'Auth service is not configured on the server.' })
  try {
    const u = await admin.auth().getUserByEmail(email)
    const providers = (u.providerData || []).map((p) => p.providerId)
    out.exists = true
    out.emailVerified = !!u.emailVerified
    out.providers = providers
    out.hasPassword = providers.includes('password')
    out.hasGoogle = providers.includes('google.com')
  } catch (err) {
    if (err.code !== 'auth/user-not-found') console.warn('[auth/analyze]', err.code || err.message)
  }
  return res.json(out)
})

// ── POST /auth/repair — body { email, baseUrl? } → send set-password link ──
app.post('/auth/repair', async (req, res) => {
  if (!repairIpLimit(ipKey(req))) return res.status(429).json({ ok: false, error: 'Too many repair attempts — wait an hour.' })
  const email = normalizeEmail_(req.body?.email)
  if (!email) return res.status(400).json({ ok: false, error: 'Enter a valid email address.' })
  if (!repairEmailLimit(email)) return res.status(429).json({ ok: false, error: 'Repair link already sent — check your inbox (and spam).' })
  if (!admin) return res.status(503).json({ ok: false, error: 'Auth service is not configured on the server.' })
  const baseUrl = safeBaseUrl(req.body?.baseUrl)
  try {
    let user = null
    try { user = await admin.auth().getUserByEmail(email) } catch { /* not found */ }
    if (!user) return res.json({ ok: false, error: 'no-account', message: 'No account exists for that email. Try signing up instead.' })
    const providers = (user.providerData || []).map((p) => p.providerId)
    if (providers.includes('password')) {
      return res.json({ ok: false, error: 'already-password', message: 'This account already has a password. Use “Forgot password?” on the login page instead.' })
    }
    // Google-only / passwordless account → a reset link SETS the first password (full repair).
    const url = await generateCustomLink('reset', email, baseUrl)
    const copy = EMAIL_COPY.repair
    const html = mailHtml({ ...copy, ctaUrl: url })
    const text = mailText({ ...copy, ctaUrl: url })
    const sent = await gasSendMail({ to: email, subject: copy.subject, html, text })
    if (!sent) return res.status(502).json({ ok: false, error: 'mail-relay', message: 'The mail relay is unavailable right now — try again shortly.' })
    console.log(`[auth/repair] set-password link sent to ${email}`)
    return res.json({ ok: true })
  } catch (err) {
    console.error('[auth/repair] failed:', err.code || err.message)
    return res.status(500).json({ ok: false, error: 'repair-failed', message: 'Could not repair the account right now — try again shortly.' })
  }
})

// ── Auth helper for ArcCoins endpoints ────────────────────────────────────
async function requireUser(req) {
  if (!admin) return null
  const header = String(req.headers.authorization || '')
  const m = header.match(/^Bearer\s+(.+)$/i)
  if (!m) return null
  try { return await admin.auth().verifyIdToken(m[1], true) } catch { return null }
}

const passwordMigrationLimiter = new RateLimiterMemory({ points: 8, duration: 60, keyPrefix: 'sha1-migration' })
const passwordResetHashLimiter = new RateLimiterMemory({ points: 5, duration: 60, keyPrefix: 'password-reset-hash' })

async function requireRecentPasswordAuth(req, res) {
  const decoded = await requireUser(req)
  if (!decoded) {
    res.status(401).json({ ok: false, error: 'Sign in again to finish password setup.' })
    return null
  }
  if (decoded.firebase?.sign_in_provider !== 'password') {
    res.status(403).json({ ok: false, error: 'A successful email/password sign-in is required.' })
    return null
  }
  try {
    const authUser = await admin.auth().getUser(decoded.uid)
    if (!(authUser.providerData || []).some((provider) => provider.providerId === 'password')) {
      res.status(403).json({ ok: false, error: 'This Firebase account does not have a password provider.' })
      return null
    }
    if (!isRecentPasswordAuth(decoded, authUser)) {
      res.status(401).json({ ok: false, error: 'Sign in with the current password to finish password setup.' })
      return null
    }
    return decoded
  } catch (error) {
    console.error('[password/auth-check] failed:', error?.code || error?.message)
    res.status(401).json({ ok: false, error: 'Could not verify the current password session.' })
    return null
  }
}

app.post('/password/migrate', async (req, res) => {
  if (!admin) return res.status(503).json({ ok: false, error: 'Password migration is unavailable.' })
  const user = await requireRecentPasswordAuth(req, res)
  if (!user) return
  const password = String(req.body?.password || '')
  if (!password || password.length > 128) return res.status(400).json({ ok: false, error: 'Invalid password migration request.' })
  try { await passwordMigrationLimiter.consume(String(user.uid).slice(0, 128)) }
  catch { return res.status(429).json({ ok: false, error: 'Too many migration requests. Try again later.' }) }
  try {
    const result = await migrateSha1AfterPasswordLogin({ store: admin.firestore(), uid: user.uid, password })
    if (result.reason === 'hash-mismatch') return res.status(403).json({ ok: false, error: 'The legacy password hash did not match.' })
    if (result.migrated) console.log(`[password/migrate] migrated legacy hash after Firebase Auth login for uid ${user.uid}`)
    return res.json({ ok: true, ...result })
  } catch (error) {
    console.error('[password/migrate] failed:', error?.code || error?.message)
    return res.status(500).json({ ok: false, error: 'Could not finish password migration.' })
  }
})

app.post('/password/reset-finish', async (req, res) => {
  if (!admin) return res.status(503).json({ ok: false, error: 'Password setup is unavailable.' })
  const user = await requireRecentPasswordAuth(req, res)
  if (!user) return
  const password = String(req.body?.password || '')
  if (!password || password.length > 128) return res.status(400).json({ ok: false, error: 'Invalid password setup request.' })
  try { await passwordResetHashLimiter.consume(String(user.uid).slice(0, 128)) }
  catch { return res.status(429).json({ ok: false, error: 'Too many password setup requests. Try again later.' }) }
  try {
    const result = await storePasswordResetHash({ store: admin.firestore(), uid: user.uid, password })
    console.log(`[password/reset-finish] stored password digest after Firebase reset for uid ${user.uid}`)
    return res.json({ ok: true, ...result })
  } catch (error) {
    console.error('[password/reset-finish] failed:', error?.code || error?.message)
    return res.status(500).json({ ok: false, error: 'Could not finish password setup.' })
  }
})

function controlError(res, error, tag) {
  if (error instanceof AdminControlError) {
    return res.status(error.status).json({ ok: false, code: error.code, error: error.message })
  }
  console.error(`[${tag}]`, error?.code || error?.message || error)
  return res.status(500).json({ ok: false, error: 'The requested operation could not be completed.' })
}

async function adminActor(req, res, minimumRole = 'viewer') {
  if (!admin || !adminControl) {
    res.status(503).json({ ok: false, error: 'The authenticated Arcade Hub server is not configured.' })
    return null
  }
  const decoded = await requireUser(req)
  if (!decoded) {
    res.status(401).json({ ok: false, error: 'Sign in again to continue.' })
    return null
  }
  try {
    const actor = await adminControl.requireRole(decoded.uid, minimumRole)
    return { decoded, ...actor }
  } catch (error) {
    controlError(res, error, 'admin-auth')
    return null
  }
}

const bootstrapAttemptLimiter = new RateLimiterMemory({ points: 10, duration: 15 * 60, keyPrefix: 'first-profile-code' })
const ADMIN_BOARD_IDS = [
  'flappy', 'snake', 'dino',
  'pacman-campaign-easy', 'pacman-campaign-normal', 'pacman-campaign-hard', 'pacman-campaign-hardcore',
  'pacman-endless-easy', 'pacman-endless-normal', 'pacman-endless-hard', 'pacman-endless-hardcore',
]
const validAdminBoard = (id) => ADMIN_BOARD_IDS.includes(String(id || ''))

app.get('/registration/status', async (_req, res) => {
  if (!adminControl) return res.status(503).json({ ok: false, error: 'Account setup is not available on this server.' })
  try { return res.json({ ok: true, ...(await adminControl.registrationStatus()) }) }
  catch (error) { return controlError(res, error, 'registration/status') }
})

app.post('/registration/complete', async (req, res) => {
  if (!adminControl) return res.status(503).json({ ok: false, error: 'Account setup is not available on this server.' })
  const decoded = await requireUser(req)
  if (!decoded) return res.status(401).json({ ok: false, error: 'Sign in again to finish account setup.' })
  try {
    const status = await adminControl.registrationStatus()
    if (status.needsOperatorCode && String(req.body?.operatorCode || '').length > 0) {
      const key = `${String(req.ip || 'unknown').slice(0, 80)}:${decoded.uid}`
      try { await bootstrapAttemptLimiter.consume(key) }
      catch (limit) {
        const retry = Math.max(1, Math.ceil(Number(limit?.msBeforeNext || 60_000) / 1000))
        res.set('Retry-After', String(retry))
        return res.status(429).json({ ok: false, error: 'Too many first-account code attempts. Please wait before trying again.' })
      }
    }
    const result = await adminControl.completeRegistration({
      uid: decoded.uid,
      email: decoded.email,
      username: req.body?.username,
      provider: req.body?.provider,
      operatorCode: req.body?.operatorCode,
    })
    return res.json({ ok: true, ...result })
  } catch (error) { return controlError(res, error, 'registration/complete') }
})

app.get('/admin/users', async (req, res) => {
  const actor = await adminActor(req, res, 'viewer')
  if (!actor) return
  const search = String(req.query.search || '').trim().toLowerCase().slice(0, 254)
  const max = Math.max(1, Math.min(100, Number(req.query.max) || 80))
  try {
    const store = admin.firestore()
    let profiles = []
    if (search && !search.includes('@')) {
      const handles = await store.collection('usernames')
        .where('__name__', '>=', search).where('__name__', '<=', `${search}\uf8ff`).limit(max).get()
      const found = await Promise.all(handles.docs.map(async (handle) => {
        const uid = String(handle.data()?.uid || '')
        const snap = uid ? await store.doc(`users/${uid}`).get() : null
        return snap?.exists ? { uid: snap.id, ...snap.data() } : null
      }))
      profiles = found.filter(Boolean)
    } else if (search) {
      const exact = await store.collection('users').where('email', '==', search).limit(max).get()
      profiles = exact.docs.map((item) => ({ uid: item.id, ...item.data() }))
    } else {
      const snap = await store.collection('users').limit(max).get()
      profiles = snap.docs.map((item) => ({ uid: item.id, ...item.data() }))
    }
    profiles.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
    return res.json({ ok: true, users: profiles.slice(0, max).map((profile) => ({
      uid: profile.uid,
      username: String(profile.username || 'player'),
      email: String(profile.email || ''),
      avatarColor: String(profile.avatarColor || '#3BD6FF'),
      createdAt: Number(profile.createdAt || 0),
      role: adminControl.roleOf(profile),
      banned: profile.banned === true,
      online: profile.online === true,
    })) })
  } catch (error) { return controlError(res, error, 'admin/users') }
})

app.get('/admin/leaderboards', async (req, res) => {
  const actor = await adminActor(req, res, 'viewer')
  if (!actor) return
  try {
    const out = {}
    await Promise.all(ADMIN_BOARD_IDS.map(async (boardId) => {
      const snap = await admin.firestore().collection('leaderboards').doc(boardId).collection('entries').get()
      const entries = snap.docs.map((item) => item.data()).filter((item) => Number(item.best) > 0)
      out[boardId] = {
        entries: entries.length,
        plays: entries.reduce((sum, item) => sum + (Number(item.plays) || 0), 0),
        top: entries.reduce((max, item) => Math.max(max, Number(item.best) || 0), 0),
      }
    }))
    return res.json({ ok: true, boards: out })
  } catch (error) { return controlError(res, error, 'admin/leaderboards') }
})

app.get('/admin/stats', async (req, res) => {
  const actor = await adminActor(req, res, 'viewer')
  if (!actor) return
  try {
    const store = admin.firestore()
    const [userSnap, contactSnap] = await Promise.all([
      store.collection('users').limit(500).get(),
      store.collection('contactMessages').limit(100).get(),
    ])
    const users = userSnap.docs.map((item) => item.data())
    const lb = {}
    await Promise.all(ADMIN_BOARD_IDS.map(async (boardId) => {
      const snap = await store.collection('leaderboards').doc(boardId).collection('entries').get()
      const entries = snap.docs.map((item) => item.data()).filter((item) => Number(item.best) > 0)
      lb[boardId] = {
        entries: entries.length,
        plays: entries.reduce((sum, item) => sum + (Number(item.plays) || 0), 0),
        top: entries.reduce((max, item) => Math.max(max, Number(item.best) || 0), 0),
      }
    }))
    return res.json({ ok: true, stats: {
      users: users.length,
      online: users.filter((item) => item.online === true).length,
      banned: users.filter((item) => item.banned === true).length,
      plays: Object.values(lb).reduce((sum, item) => sum + item.plays, 0),
      scoreEntries: Object.values(lb).reduce((sum, item) => sum + item.entries, 0),
      contact: contactSnap.size,
    }, boards: lb })
  } catch (error) { return controlError(res, error, 'admin/stats') }
})

app.get('/admin/contact', async (req, res) => {
  const actor = await adminActor(req, res, 'viewer')
  if (!actor) return
  const max = Math.max(1, Math.min(100, Number(req.query.max) || 40))
  try {
    const snap = await admin.firestore().collection('contactMessages').limit(max).get()
    const messages = snap.docs.map((item) => ({ id: item.id, ...item.data() }))
      .sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0))
    return res.json({ ok: true, messages })
  } catch (error) { return controlError(res, error, 'admin/contact') }
})

app.get('/admin/notifications', async (req, res) => {
  const actor = await adminActor(req, res, 'viewer')
  if (!actor) return
  try {
    const result = await adminControl.listNotifications({
      actorUid: actor.decoded.uid,
      limit: req.query.limit,
      cursor: req.query.cursor,
    })
    return res.json({ ok: true, ...result })
  } catch (error) { return controlError(res, error, 'admin/notifications') }
})

app.patch('/admin/notifications/:id/timestamp', async (req, res) => {
  const actor = await adminActor(req, res, 'admin')
  if (!actor) return
  try {
    const result = await adminControl.updateNotificationTimestamp({
      actorUid: actor.decoded.uid,
      notificationId: req.params.id,
      ts: req.body?.ts,
    })
    return res.json({ ok: true, ...result })
  } catch (error) { return controlError(res, error, 'admin/notifications/timestamp') }
})

app.patch('/admin/notifications/:id/content', async (req, res) => {
  const actor = await adminActor(req, res, 'admin')
  if (!actor) return
  try {
    const result = await adminControl.updateNotificationContent({
      actorUid: actor.decoded.uid,
      notificationId: req.params.id,
      title: req.body?.title,
      body: req.body?.body,
    })
    return res.json({ ok: true, ...result })
  } catch (error) { return controlError(res, error, 'admin/notifications/content') }
})

app.post('/admin/notifications/global', async (req, res) => {
  const actor = await adminActor(req, res, 'operator')
  if (!actor) return
  const title = String(req.body?.title || '').trim().slice(0, 120)
  const body = String(req.body?.body || '').trim().slice(0, 500)
  if (!title || !body) return res.status(400).json({ ok: false, error: 'Title and message are both required.' })
  try {
    const createdAt = Date.now()
    const ref = await admin.firestore().collection('notifications').add({
      scope: 'global', targets: [], type: 'global', title, body,
      createdBy: String(actor.profile.username || ''), createdByUid: actor.decoded.uid,
      ts: createdAt, createdAt, readBy: [],
    })
    return res.json({ ok: true, id: ref.id, push: { ok: true, queued: false } })
  } catch (error) { return controlError(res, error, 'admin/notifications/global') }
})

app.post('/admin/notifications/private', async (req, res) => {
  const actor = await adminActor(req, res, 'admin')
  if (!actor) return
  const targets = [...new Set((Array.isArray(req.body?.targetUids) ? req.body.targetUids : []).map((value) => String(value || '').trim()).filter(Boolean))].slice(0, 100)
  const title = String(req.body?.title || '').trim().slice(0, 120)
  const body = String(req.body?.body || '').trim().slice(0, 500)
  if (!targets.length || !title || !body) return res.status(400).json({ ok: false, error: 'Choose at least one player and provide a title and message.' })
  try {
    const store = admin.firestore()
    const targetSnaps = await Promise.all(targets.map((uid) => store.doc(`users/${uid}`).get()))
    if (targetSnaps.some((snap) => !snap.exists)) return res.status(404).json({ ok: false, error: 'One or more selected players could not be found.' })
    if (actor.role !== 'operator' && targetSnaps.some((snap) => ['admin', 'operator'].includes(adminControl.roleOf(snap.data())))) {
      return res.status(403).json({ ok: false, error: 'Admins may send private notifications to members and viewers only.' })
    }
    const createdAt = Date.now()
    const ref = await store.collection('notifications').add({
      scope: 'private', targets, type: 'private', title, body,
      createdBy: String(actor.profile.username || ''), createdByUid: actor.decoded.uid,
      ts: createdAt, createdAt, readBy: [],
    })
    return res.json({ ok: true, id: ref.id })
  } catch (error) { return controlError(res, error, 'admin/notifications/private') }
})

app.patch('/admin/users/:targetUid/role', async (req, res) => {
  const actor = await adminActor(req, res, 'admin')
  if (!actor) return
  try {
    const result = await adminControl.setRole({
      actorUid: actor.decoded.uid,
      targetUid: req.params.targetUid,
      role: req.body?.role,
    })
    return res.json({ ok: true, ...result })
  } catch (error) { return controlError(res, error, 'admin/users/role') }
})

app.patch('/admin/users/:targetUid/ban', async (req, res) => {
  const actor = await adminActor(req, res, 'admin')
  if (!actor) return
  try {
    const result = await adminControl.setBanned({
      actorUid: actor.decoded.uid,
      targetUid: req.params.targetUid,
      banned: req.body?.banned,
    })
    return res.json({ ok: true, ...result })
  } catch (error) { return controlError(res, error, 'admin/users/ban') }
})

app.delete('/admin/users/:targetUid', async (req, res) => {
  const actor = await adminActor(req, res, 'operator')
  if (!actor) return
  try {
    const result = await adminControl.deleteUser({ actorUid: actor.decoded.uid, targetUid: req.params.targetUid })
    return res.json({ ok: true, ...result })
  } catch (error) { return controlError(res, error, 'admin/users/delete') }
})

app.post('/admin/legacy-restore', async (req, res) => {
  const actor = await adminActor(req, res, 'operator')
  if (!actor) return
  try {
    const result = await adminControl.restoreOldAccount({
      actorUid: actor.decoded.uid,
      username: req.body?.username,
      email: req.body?.email,
      createdAt: req.body?.createdAt,
      lastSeen: req.body?.lastSeen,
      sha1Hash: req.body?.sha1Hash,
    })
    return res.json({ ok: true, ...result })
  } catch (error) { return controlError(res, error, 'admin/legacy-restore') }
})

app.patch('/admin/settings', async (req, res) => {
  const actor = await adminActor(req, res, 'operator')
  if (!actor) return
  const incoming = req.body && typeof req.body === 'object' ? req.body : {}
  const keys = Object.keys(incoming)
  if (!keys.length || keys.some((key) => !['maintenance', 'announcement'].includes(key))) {
    return res.status(400).json({ ok: false, error: 'Only maintenance and announcement settings can be changed here.' })
  }
  if ('maintenance' in incoming && typeof incoming.maintenance !== 'boolean') return res.status(400).json({ ok: false, error: 'Maintenance must be true or false.' })
  if ('announcement' in incoming && (typeof incoming.announcement !== 'string' || incoming.announcement.length > 220)) return res.status(400).json({ ok: false, error: 'Announcement must be 220 characters or fewer.' })
  try {
    await admin.firestore().doc('settings/global').set({ ...incoming, updatedAt: Date.now(), updatedByUid: actor.decoded.uid }, { merge: true })
    const snap = await admin.firestore().doc('settings/global').get()
    return res.json({ ok: true, settings: snap.exists ? snap.data() : {} })
  } catch (error) { return controlError(res, error, 'admin/settings') }
})

app.delete('/admin/leaderboards/:gameId/entries/:targetUid', async (req, res) => {
  const actor = await adminActor(req, res, 'operator')
  if (!actor) return
  const { gameId, targetUid } = req.params
  if (!validAdminBoard(gameId) || !targetUid || targetUid.length > 128) return res.status(400).json({ ok: false, error: 'Invalid leaderboard entry.' })
  try {
    await admin.firestore().doc(`leaderboards/${gameId}/entries/${targetUid}`).delete()
    return res.json({ ok: true })
  } catch (error) { return controlError(res, error, 'admin/leaderboards/entry-delete') }
})

app.delete('/admin/leaderboards/:gameId', async (req, res) => {
  const actor = await adminActor(req, res, 'operator')
  if (!actor) return
  const { gameId } = req.params
  if (!validAdminBoard(gameId)) return res.status(400).json({ ok: false, error: 'Invalid leaderboard.' })
  try {
    const snap = await admin.firestore().collection('leaderboards').doc(gameId).collection('entries').get()
    for (let offset = 0; offset < snap.docs.length; offset += 400) {
      const batch = admin.firestore().batch()
      snap.docs.slice(offset, offset + 400).forEach((item) => batch.delete(item.ref))
      await batch.commit()
    }
    return res.json({ ok: true, deleted: snap.size })
  } catch (error) { return controlError(res, error, 'admin/leaderboards/clear') }
})

// ── Authenticated FCM delivery ───────────────────────────────────────────
// Limits are persisted in Firestore, so restarts/parallel server instances do
// not reset them. Cooldown grows with recent activity; hard rolling-hour,
// daily-per-player and daily-global caps remain safety ceilings.
const PUSH_WINDOW_MS = 60 * 60_000
const PUSH_BASE_COOLDOWN_MS = 20_000
const PUSH_MAX_COOLDOWN_MS = 5 * 60_000
const PUSH_TARGET_PER_HOUR = 8
const PUSH_TARGET_PER_DAY = 24
const PUSH_GLOBAL_BASE_PER_DAY = 300
const PUSH_GLOBAL_MAX_PER_DAY = 5_000
const DIRECT_MESSAGE_RETENTION_MS = 15 * 24 * 60 * 60_000

async function reservePush(targetUid, eventId, requestedGlobalLimit = PUSH_GLOBAL_BASE_PER_DAY) {
  const store = admin.firestore()
  const targetRef = store.doc(`pushRateLimits/target_${targetUid}`)
  const globalRef = store.doc('pushRateLimits/global')
  const now = Date.now()
  const day = new Date(now).toISOString().slice(0, 10)
  const safeGlobalLimit = Math.min(PUSH_GLOBAL_MAX_PER_DAY, Math.max(PUSH_GLOBAL_BASE_PER_DAY, Number(requestedGlobalLimit) || 0))

  return store.runTransaction(async (tx) => {
    const [targetSnap, globalSnap] = await Promise.all([tx.get(targetRef), tx.get(globalRef)])
    const target = targetSnap.exists ? targetSnap.data() : {}
    const global = globalSnap.exists ? globalSnap.data() : {}
    const recent = (Array.isArray(target.hourEvents) ? target.hourEvents : [])
      .map(Number)
      .filter((time) => Number.isFinite(time) && now - time < PUSH_WINDOW_MS)
    const eventIds = Array.isArray(target.eventIds) ? target.eventIds.map(String) : []
    if (eventIds.includes(eventId)) return { allowed: false, reason: 'duplicate' }

    const dynamicCooldown = Math.min(PUSH_MAX_COOLDOWN_MS, PUSH_BASE_COOLDOWN_MS * (2 ** Math.min(recent.length, 4)))
    const lastAt = Number(target.lastAt || 0)
    if (recent.length >= PUSH_TARGET_PER_HOUR) return { allowed: false, reason: 'hourly-cap' }
    if (now - lastAt < dynamicCooldown) return { allowed: false, reason: 'cooldown', retryAfterMs: dynamicCooldown - (now - lastAt) }
    const targetDayCount = target.day === day ? Number(target.dayCount || 0) : 0
    if (targetDayCount >= PUSH_TARGET_PER_DAY) return { allowed: false, reason: 'player-daily-cap' }

    const globalCount = global.day === day ? Number(global.count || 0) : 0
    const globalLimit = Math.min(PUSH_GLOBAL_MAX_PER_DAY, Math.max(safeGlobalLimit, global.day === day ? Number(global.limit || 0) : 0))
    if (globalCount >= globalLimit) return { allowed: false, reason: 'global-daily-cap' }

    tx.set(targetRef, {
      lastAt: now,
      hourEvents: [...recent, now].slice(-PUSH_TARGET_PER_HOUR),
      day,
      dayCount: targetDayCount + 1,
      eventIds: [...eventIds, eventId].slice(-50),
      updatedAt: now,
    }, { merge: true })
    tx.set(globalRef, { day, count: globalCount + 1, limit: globalLimit, updatedAt: now }, { merge: true })
    return { allowed: true, cooldownMs: dynamicCooldown }
  })
}

async function sendPushToUser(targetUid, eventId, notification, data, globalDailyLimit = PUSH_GLOBAL_BASE_PER_DAY) {
  if (!admin || !targetUid) return { sent: 0, reason: 'push-unavailable' }
  const store = admin.firestore()
  if (data?.type === 'direct-message') {
    const preferenceSnap = await store.doc(`pushPreferences/${targetUid}`).get()
    if (shouldSuppressPushForMute(data, preferenceSnap.exists ? preferenceSnap.data() : null)) {
      return { sent: 0, reason: 'muted' }
    }
  }
  const userRef = store.doc(`users/${targetUid}`)
  const [userSnap, tokenSnap] = await Promise.all([
    userRef.get(),
    store.collection('pushTokens').where('uid', '==', targetUid).get(),
  ])
  if (!userSnap.exists || userSnap.data()?.banned) return { sent: 0, reason: 'no-active-user' }
  const tokenDocs = tokenSnap.docs.filter((item) => typeof item.data()?.token === 'string' && item.data().token.trim())
  const tokens = [...new Set(tokenDocs.map((item) => item.data().token))]
  if (!tokens.length) return { sent: 0, reason: 'not-opted-in' }

  const permit = await reservePush(targetUid, eventId, globalDailyLimit)
  if (!permit.allowed) return { sent: 0, reason: permit.reason }

  const cleanData = Object.fromEntries(Object.entries(data || {}).map(([key, value]) => [key, String(value ?? '')]))
  const tag = cleanData.type === 'direct-message'
    ? `friend-message-${cleanData.fromUid}`
    : cleanData.type === 'admin-global'
      ? `global-${cleanData.notificationId}`
      : `invite-${cleanData.code || cleanData.game || 'arcade'}`
  const dataPayload = {
    ...cleanData,
    title: String(notification?.title || 'Arcade Hub').slice(0, 120),
    body: String(notification?.body || 'You have a new Arcade Hub update.').slice(0, 500),
    icon: './icon-192.png',
    badge: './notification-badge-96.png',
    tag,
  }
  let sent = 0
  const dead = new Set()
  try {
    for (let offset = 0; offset < tokens.length; offset += 500) {
      const chunk = tokens.slice(offset, offset + 500)
      const response = await admin.messaging().sendEachForMulticast({
        tokens: chunk,
        // Data-only is intentional: firebase-messaging-sw.js displays it once
        // in both foreground and background without FCM auto-display duplicates.
        data: dataPayload,
        webpush: { headers: { TTL: '86400', Urgency: 'high' } },
      })
      sent += response.successCount || 0
      response.responses.forEach((result, index) => {
        if (!result.success && /not-found|invalid-argument|unregistered|registration-token-not-registered/i.test(String(result.error?.code || ''))) dead.add(chunk[index])
      })
    }
  } catch (error) {
    console.error('[push] FCM delivery failed:', error.code || error.message)
    return { sent, reason: 'fcm-error' }
  }
  if (dead.size) {
    const cleanup = store.batch()
    for (const item of tokenDocs) {
      if (dead.has(item.data().token)) cleanup.delete(item.ref)
    }
    await cleanup.commit().catch(() => {})
  }
  return { sent, reason: sent ? 'sent' : 'delivery-failed' }
}

function validFirestoreId(value, max = 300) {
  return typeof value === 'string' && value.length > 0 && value.length <= max && !value.includes('/')
}

app.post('/push/register', async (req, res) => {
  if (!admin) return res.status(503).json({ ok: false, error: 'Push delivery is not configured on the server.' })
  const user = await requireUser(req)
  if (!user) return res.status(401).json({ ok: false, error: 'Sign in to register this device.' })
  const token = req.body?.token
  if (typeof token !== 'string' || token.trim().length < 16 || token.length > 4096) {
    return res.status(400).json({ ok: false, error: 'Invalid browser push token.' })
  }

  try {
    const store = admin.firestore()
    const userRef = store.doc(`users/${user.uid}`)
    const userSnap = await userRef.get()
    if (!userSnap.exists) return res.status(404).json({ ok: false, error: 'Player profile not found.' })
    if (userSnap.data()?.banned) return res.status(403).json({ ok: false, error: 'This account cannot register push notifications.' })

    // Hash the token for a stable document ID. Re-registering the same browser
    // under another account moves ownership instead of leaking pushes to both.
    const legacyTokens = Array.isArray(userSnap.data()?.fcmTokens)
      ? userSnap.data().fcmTokens.filter((item) => typeof item === 'string' && item.trim().length >= 16 && item.length <= 4096)
      : []
    const tokens = [...new Set([token.trim(), ...legacyTokens])]
    const batch = store.batch()
    const tokenRefs = new Map(tokens.map((item) => [
      item,
      store.doc(`pushTokens/${crypto.createHash('sha256').update(item).digest('hex')}`),
    ]))
    for (const [item, ref] of tokenRefs) {
      batch.set(ref, { uid: user.uid, token: item, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true })
    }
    if (Array.isArray(userSnap.data()?.fcmTokens)) {
      batch.update(userRef, { fcmTokens: admin.firestore.FieldValue.delete() })
    }
    await batch.commit()
    return res.json({ ok: true, registered: 1 })
  } catch (error) {
    console.error('[push/register]', error.code || error.message)
    return res.status(500).json({ ok: false, error: 'Could not register browser push on this account.' })
  }
})

app.get('/push/preferences', async (req, res) => {
  if (!pushPreferenceService) return res.status(503).json({ ok: false, error: 'Push preferences are not configured on the server.' })
  const user = await requireUser(req)
  if (!user) return res.status(401).json({ ok: false, error: 'Sign in to view push preferences.' })
  try {
    const result = await pushPreferenceService.listMutedDirectMessageSenders(String(user.uid || ''))
    return res.json({ ok: true, ...result })
  } catch (error) {
    const status = Number(error?.status) || 500
    if (status >= 500) console.error('[push/preferences]', error.code || error.message)
    return res.status(status).json({ ok: false, code: error.code || 'push-preferences-error', error: status < 500 ? error.message : 'Could not load push preferences.' })
  }
})

app.patch('/push/preferences/direct-message', async (req, res) => {
  if (!pushPreferenceService) return res.status(503).json({ ok: false, error: 'Push preferences are not configured on the server.' })
  const user = await requireUser(req)
  if (!user) return res.status(401).json({ ok: false, error: 'Sign in to update push preferences.' })
  try {
    const result = await pushPreferenceService.setMutedDirectMessageSender({
      uid: String(user.uid || ''),
      friendUid: String(req.body?.friendUid || ''),
      muted: req.body?.muted,
    })
    return res.json({ ok: true, ...result })
  } catch (error) {
    const status = Number(error?.status) || 500
    if (status >= 500) console.error('[push/preferences/direct-message]', error.code || error.message)
    return res.status(status).json({ ok: false, code: error.code || 'push-preferences-error', error: status < 500 ? error.message : 'Could not update push preferences.' })
  }
})

const directMessageReceiptLimiter = new RateLimiterMemory({ points: 120, duration: 60, blockDuration: 10, keyPrefix: 'dm-push-receipt' })
app.post('/push/direct-message/ack', async (req, res) => {
  if (!admin || !directMessageService) return res.status(503).json({ ok: false, error: 'Delivery receipts are not configured on the server.' })
  const chatId = req.body?.chatId
  const messageId = req.body?.messageId
  const deliveryAckToken = req.body?.deliveryAckToken
  if (!validFirestoreId(chatId) || !validFirestoreId(messageId, 160)
    || typeof deliveryAckToken !== 'string' || !/^[a-f0-9]{64}$/i.test(deliveryAckToken)) {
    return res.status(400).json({ ok: false, error: 'Invalid delivery receipt.' })
  }
  try {
    await directMessageReceiptLimiter.consume(String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 100))
  } catch (limit) {
    const retry = Math.max(1, Math.ceil(Number(limit?.msBeforeNext || 1000) / 1000))
    res.set('Retry-After', String(retry))
    return res.status(429).json({ ok: false, error: 'Too many delivery receipts. Please retry shortly.' })
  }
  try {
    const result = await directMessageService.markChatDeliveredByToken(chatId, messageId, deliveryAckToken)
    return res.json({ ok: true, delivered: !!result.deliveredAt })
  } catch (error) {
    const status = error?.dmCode === 'invalid-delivery-ack' ? 403
      : ['message-missing', 'message-expired', 'thread-missing'].includes(error?.dmCode) ? 404
        : 500
    if (status >= 500) console.error('[push/direct-message/ack]', error?.code || error?.dmCode || error?.message)
    return res.status(status).json({ ok: false, code: error?.dmCode || 'delivery-receipt-error', error: status < 500 ? error.message : 'Could not acknowledge message delivery.' })
  }
})

app.post('/push/global-notification', async (req, res) => {
  if (!admin) return res.status(503).json({ ok: false, error: 'Push delivery is not configured on the server.' })
  const operator = await requireUser(req)
  if (!operator) return res.status(401).json({ ok: false, error: 'Sign in to send this broadcast.' })
  const notificationId = req.body?.notificationId
  if (!validFirestoreId(notificationId, 160)) return res.status(400).json({ ok: false, error: 'Invalid broadcast reference.' })

  try {
    const store = admin.firestore()
    const [noteSnap, operatorSnap] = await Promise.all([
      store.doc(`notifications/${notificationId}`).get(),
      store.doc(`users/${operator.uid}`).get(),
    ])
    if (!noteSnap.exists || !operatorSnap.exists) return res.status(404).json({ ok: false, error: 'Broadcast not found.' })
    const note = noteSnap.data()
    const operatorProfile = operatorSnap.data()
    const username = String(operatorProfile.username || '').toLowerCase()
    // Resolve operator status through the trusted role service (including the
    // one-time bootstrap operator); never trust a client-supplied role.
    const isOperator = adminControl?.roleOf(operatorProfile) === 'operator'
    const createdByMatches = note.createdByUid
      ? String(note.createdByUid) === String(operator.uid)
      : String(note.createdBy || '').toLowerCase() === username
    if (!isOperator || note.scope !== 'global' || !createdByMatches) {
      return res.status(403).json({ ok: false, error: 'Only the operator who created a global notification can push it.' })
    }
    // `ts` is editable for display/order. Push safety uses immutable creation
    // time, with the legacy `ts` fallback for pre-migration notifications.
    const deliveryAt = Number(note.createdAt || note.ts || 0)
    const age = Date.now() - deliveryAt
    if (age < -60_000 || age > 30 * 60_000) return res.status(410).json({ ok: false, error: 'This broadcast is outside the push-delivery window.' })

    const tokensSnap = await store.collection('pushTokens').get()
    const targets = [...new Set(tokensSnap.docs
      .map((item) => String(item.data()?.uid || ''))
      .filter(Boolean))]
    const dynamicDailyLimit = Math.max(PUSH_GLOBAL_BASE_PER_DAY, Math.min(PUSH_GLOBAL_MAX_PER_DAY, targets.length * 2))
    let sent = 0
    let throttled = 0
    let attempted = 0
    for (let offset = 0; offset < targets.length; offset += 20) {
      const results = await Promise.all(targets.slice(offset, offset + 20).map(async (targetUid) => {
        attempted += 1
        return sendPushToUser(
          targetUid,
          `global:${notificationId}`,
          { title: String(note.title || 'Arcade Hub update').slice(0, 120), body: String(note.body || '').slice(0, 500) },
          { type: 'admin-global', notificationId, url: './index.html#/notifications' },
          dynamicDailyLimit,
        )
      }))
      for (const result of results) {
        sent += result.sent || 0
        if (result.reason !== 'sent' && result.reason !== 'not-opted-in') throttled += 1
      }
    }
    return res.json({ ok: true, optedIn: targets.length, attempted, sent, throttled, dailyLimit: dynamicDailyLimit })
  } catch (error) {
    console.error('[push/global-notification]', error.code || error.message)
    return res.status(500).json({ ok: false, error: 'Could not deliver the global push notification.' })
  }
})

const sweepExpiredDirectMessages = createDirectMessageRetentionSweep({ admin, logger: console })

const ARC_WINDOW_MS = 30 * 60_000

// Firestore-backed wallet at arcWallet/{uid} (server-only; default-deny rules cover it)
async function arcWallet() { return admin.firestore().collection('arcWallet') }

// ── POST /arc/balance — Bearer → { ok, coins } ────────────────────────────
app.post('/arc/balance', async (req, res) => {
  const me = await requireUser(req)
  if (!me) return res.status(401).json({ ok: false, error: 'Sign in to view your ArcCoins.' })
  try {
    const snap = await admin.firestore().doc('arcWallet/' + me.uid).get()
    return res.json({ ok: true, coins: Number(snap.data()?.coins || 0) })
  } catch (err) {
    console.error('[arc/balance]', err.message)
    return res.status(500).json({ ok: false, error: 'Could not read the wallet.' })
  }
})

// ── POST /arc/grant-ad — Bearer → +5 coins (cooldown 30s, 40/day cap) ─────
app.post('/arc/grant-ad', async (req, res) => {
  const me = await requireUser(req)
  if (!me) return res.status(401).json({ ok: false, error: 'Sign in to earn ArcCoins.' })
  try {
    const ref = admin.firestore().doc('arcWallet/' + me.uid)
    const out = await admin.firestore().runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      const d = snap.exists ? snap.data() : {}
      const now = nowMs()
      const day = new Date(now).toISOString().slice(0, 10)
      const grantToday = d.grantDay === day ? Number(d.grantToday || 0) : 0
      const last = Number(d.lastAdGrant || 0)
      if (now - last < 30_000) return { ok: false, error: 'cooldown', waitSeconds: Math.ceil((30_000 - (now - last)) / 1000), coins: Number(d.coins || 0) }
      if (grantToday >= 40) return { ok: false, error: 'daily-cap', coins: Number(d.coins || 0) }
      const coins = Number(d.coins || 0) + 5
      tx.set(ref, {
        coins,
        lastAdGrant: now,
        grantDay: day,
        grantToday: grantToday + 1,
        totalAdGrants: Number(d.totalAdGrants || 0) + 1,
        updatedAt: now,
      }, { merge: true })
      return { ok: true, gained: 5, coins }
    })
    return res.json(out)
  } catch (err) {
    console.error('[arc/grant-ad]', err.message)
    return res.status(500).json({ ok: false, error: 'Could not credit the coins.' })
  }
})

// ── POST /arc/revive-spend — Bearer → pays revive cost (10/15/20… per 30-min window)
app.post('/arc/revive-spend', async (req, res) => {
  const me = await requireUser(req)
  if (!me) return res.status(401).json({ ok: false, error: 'Sign in to revive.' })
  try {
    const ref = admin.firestore().doc('arcWallet/' + me.uid)
    const out = await admin.firestore().runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      const d = snap.exists ? snap.data() : {}
      const now = nowMs()
      const inWindow = now - Number(d.reviveWindowStart || 0) < ARC_WINDOW_MS
      const count = inWindow ? Number(d.reviveWindow || 0) : 0
      const cost = 10 + count * 5
      const coins = Number(d.coins || 0)
      if (coins < cost) return { ok: false, error: 'insufficient', need: cost, coins, reviveCount: count }
      tx.set(ref, {
        coins: coins - cost,
        reviveWindow: count + 1,
        reviveWindowStart: count === 0 ? now : Number(d.reviveWindowStart || now),
        totalRevives: Number(d.totalRevives || 0) + 1,
        updatedAt: now,
      }, { merge: true })
      return { ok: true, cost, coins: coins - cost, reviveCount: count + 1 }
    })
    return res.json(out)
  } catch (err) {
    console.error('[arc/revive-spend]', err.message)
    return res.status(500).json({ ok: false, error: 'Could not spend the coins.' })
  }
})

// ── Render health probes ───────────────────────────────────────────────────
// /ping: ultra-cheap liveness check — works for HEAD too (Render accepts both),
// never touches Firestore/socket state, and returns immediately.
const pingHandler = (_req, res) => {
  res.status(200).json({ ok: true, service: 'arcade-hub-server', ts: Date.now() })
}
app.get('/ping', pingHandler)
app.head('/ping', pingHandler) // explicit HEAD support (Render allows HEAD probes)

// Public room-existence probe — used by the Notifications page to disable an
// invite's "Join" button once the room expired (2h idle sweep / empty room).
// Returns only a boolean; room codes are random 6-char bearer codes shared in invites.
app.get('/room/:code', (req, res) => {
  const code = String(req.params.code || '').toUpperCase().trim().slice(0, 12)
  res.json({ ok: true, exists: rooms.has(code) })
})
app.all('/ping', (_req, res) => res.status(405).json({ ok: false, error: 'Method not allowed' })) // anything else

app.get('/health', (_req, res) => res.json({
  ok: true,
  rooms: rooms.size,
  uptime: process.uptime(),
  memory: { rssBytes: process.memoryUsage().rss, heapUsedBytes: process.memoryUsage().heapUsed },
  directMessages: directMessageService?.stats() || { enabled: false },
}))
app.head('/health', (_req, res) => res.status(200).end())
app.get('/', (_req, res) => res.json({ service: 'arcade-hub-server', status: 'online', games: [...GAMES] }))

const server = http.createServer(app)
const io = new Server(server, {
  cors: { origin: ALLOWED_ORIGINS.includes('*') ? true : ALLOWED_ORIGINS, methods: ['GET', 'POST'] },
  maxHttpBufferSize: 64 * 1024,
  perMessageDeflate: false,
})

const roomChatLimiter = new RateLimiterMemory({ points: 8, duration: 10, blockDuration: 10, keyPrefix: 'room-chat' })
directMessageService = createDirectMessageService({
  admin,
  io,
  isPushEnabledForFriend: async ({ senderUid, recipientUid, includeMuted = false }) => {
    if (!admin || !senderUid || !recipientUid) return false
    const store = admin.firestore()
    const tokenQuery = store.collection('pushTokens').where('uid', '==', String(recipientUid)).limit(1)
    const tokenSnap = await tokenQuery.get()
    const hasToken = tokenSnap.docs.some((item) => typeof item.data()?.token === 'string' && item.data().token.trim())
    if (!hasToken || includeMuted) return hasToken
    const preferenceSnap = await store.doc(`pushPreferences/${recipientUid}`).get()
    return !shouldSuppressPushForMute(
      { type: 'direct-message', fromUid: String(senderUid) },
      preferenceSnap.exists ? preferenceSnap.data() : null,
    )
  },
  onMessageSaved: async (message) => {
    if (!admin || !Array.isArray(message.members) || !message.deliveryRequiresAck
      || !message.deliveryAckToken || message.deliveredAt) return
    const targetUid = message.members.find((member) => member !== message.senderUid)
    if (!targetUid) return
    const store = admin.firestore()
    const [senderSnap, targetSnap] = await Promise.all([
      store.doc(`users/${message.senderUid}`).get(),
      store.doc(`users/${targetUid}`).get(),
    ])
    if (!senderSnap.exists || !targetSnap.exists) return
    const sender = senderSnap.data() || {}
    const target = targetSnap.data() || {}
    if (sender.banned || target.banned
      || !(sender.friendIds || []).includes(targetUid)
      || !(target.friendIds || []).includes(message.senderUid)) return
    await sendPushToUser(
      targetUid,
      `dm:${message.chatId}:${message.id}`,
      { title: `New message from @${String(sender.username || 'friend').slice(0, 20)}`, body: directMessagePushExcerpt(message.text) },
      {
        type: 'direct-message',
        fromUid: message.senderUid,
        chatId: message.chatId,
        messageId: message.id,
        deliveryAckToken: message.deliveryAckToken,
        deliveryAckUrl: `${SERVER_PUBLIC_URL}/push/direct-message/ack`,
        url: `./index.html#/messages/${encodeURIComponent(message.senderUid)}`,
      },
    )
  },
})

// ── Handshake auth ─────────────────────────────────────────────────────────
io.use(async (socket, next) => {
  try {
    const auth = socket.handshake.auth || {}
    const idToken = String(auth.idToken || '')
    let uid = sanitizeUid(auth.uid)
    let username = sanitizeUsername(auth.username)

    if (admin) {
      if (!idToken) return next(new Error('auth-required'))
      const decoded = await admin.auth().verifyIdToken(idToken, true)
      uid = decoded.uid
      // Prefer the verified username from Firestore; fall back to the claim/handshake
      try {
        const snap = await admin.firestore().doc(`users/${uid}`).get()
        const dbName = snap.exists ? sanitizeUsername(snap.data().username) : null
        if (dbName) username = dbName
      } catch { /* keep handshake username */ }
    }
    if (!username) username = 'player_' + crypto.randomBytes(3).toString('hex')

    socket.data.uid = uid
    socket.data.username = username
    socket.data.authenticated = !!admin
    return next()
  } catch (err) {
    return next(new Error('auth-failed'))
  }
})

io.on('connection', (socket) => {
  const { uid, username } = socket.data
  socketIndex.set(socket.id, { uid, username })
  if (!uidToSocket.has(uid)) uidToSocket.set(uid, new Set())
  uidToSocket.get(uid).add(socket.id)
  directMessageService?.onConnect(socket)
  directMessageService?.attachSocket(socket)
  socket.emit('room:event', { type: 'notice', message: `Connected as @${username}` })

  // ── create ──
  socket.on('room:create', (payload, ack) => {
    const cb = typeof ack === 'function' ? ack : () => {}
    const game = String(payload?.game || '').toLowerCase()
    if (!GAMES.has(game)) return cb({ ok: false, error: 'Unknown game.' })
    const host = { uid, username, socketId: socket.id }
    const room = createRoom(game, host)
    socket.join(room.code)
    return cb({ ok: true, code: room.code, state: room.state })
  })

  // ── join ──
  socket.on('room:join', (payload, ack) => {
    const cb = typeof ack === 'function' ? ack : () => {}
    const game = String(payload?.game || '').toLowerCase()
    const code = String(payload?.code || '').toUpperCase().trim()
    const room = rooms.get(code)
    if (!room) return cb({ ok: false, error: 'Room not found — check the code.' })
    if (room.game !== game) return cb({ ok: false, error: 'That code belongs to a different game.' })
    if (room.players.length >= 2) {
      if (room.players.some((p) => p.socketId === socket.id)) return cb({ ok: true, state: room.state })
      return cb({ ok: false, error: 'Room is full.' })
    }
    // Rejoin guard: same uid already seated → just re-attach socket
    const existing = room.players.findIndex((p) => p.uid === uid)
    if (existing !== -1) {
      room.players[existing] = { ...room.players[existing], socketId: socket.id }
    } else {
      room.players.push({ uid, username, socketId: socket.id })
    }
    socket.join(room.code)
    announceJoin(io, room)
    touch(room)
    broadcastState(io, room)
    return cb({ ok: true, state: room.state })
  })

  // ── tictactoe move ──
  socket.on('ttt:move', (payload) => {
    const ctx = roomForSocket(socket, payload?.code)
    if (!ctx) return socket.emit('room:event', { type: 'error', message: 'You are not in that room.' })
    const { room, seatIndex } = ctx
    const result = applyTttMove(room, seatIndex, Number(payload?.index))
    if (!result.ok) return socket.emit('room:event', { type: 'error', message: result.error })
    touch(room)
    broadcastState(io, room)
  })

  // ── rps pick ──
  socket.on('rps:pick', (payload) => {
    const ctx = roomForSocket(socket, payload?.code)
    if (!ctx) return socket.emit('room:event', { type: 'error', message: 'You are not in that room.' })
    const { room, seatIndex } = ctx
    const result = applyRpsPick(room, seatIndex, payload?.choice)
    if (!result.ok) return socket.emit('room:event', { type: 'error', message: result.error })
    touch(room)
    broadcastState(io, room)
  })

  // ── match-room chat (sanitized/filter-masked, acknowledged, rate-limited) ──
  socket.on('room:chat', (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {}
    const ctx = roomForSocket(socket, payload?.code)
    if (!ctx) return reply({ ok: false, error: 'You are not in that room.' })
    roomChatLimiter.consume(String(uid)).then(() => {
      const nowTs = Date.now()
      const { text, flagged } = filterChat(payload?.text)
      if (!text) return reply({ ok: false, error: 'Write a message before sending.' })
      emitToRoom(io, ctx.room.code, 'room:event', {
        type: 'chat', from: username, text, flagged, ts: nowTs,
      })
      return reply({ ok: true, text, flagged })
    }).catch((result) => {
      const wait = Math.max(1, Math.ceil(Number(result?.msBeforeNext || 1000) / 1000))
      reply({ ok: false, error: `Please wait ${wait} second${wait === 1 ? '' : 's'} before sending another room message.` })
    })
  })

  // ── rematch ──
  socket.on('room:rematch', (payload) => {
    const ctx = roomForSocket(socket, payload?.code)
    if (!ctx) return
    const { room } = ctx
    const s = room.state
    const gameOver = room.game === 'tictactoe' ? !!s.winner : !!s.matchWinner
    if (!gameOver) return socket.emit('room:event', { type: 'error', message: 'Finish the current match first.' })
    rpsPending.delete(room.code)
    const fresh = freshState(room)
    fresh.started = room.players.length === 2
    room.state = fresh
    touch(room)
    emitToRoom(io, room.code, 'room:event', { type: 'rematch', by: username })
    broadcastState(io, room)
  })

  // ── leave ──
  socket.on('room:leave', (payload) => {
    const ctx = roomForSocket(socket, payload?.code)
    if (ctx) removeSocketFromRoom(io, socket, ctx.room)
  })

  // ── invite ──
  socket.on('invite', async (payload) => {
    const toUsername = sanitizeUsername(payload?.toUsername)
    const game = String(payload?.game || '').toLowerCase()
    const code = String(payload?.code || '').toUpperCase().trim()
    if (!toUsername || !GAMES.has(game) || !code) return

    // 1) Live delivery if the friend is connected somewhere right now
    let delivered = false
    for (const [sockId, meta] of socketIndex.entries()) {
      if (meta?.username === toUsername) {
        io.to(sockId).emit('invite', { from: username, game, code })
        delivered = true
      }
    }

    // 2) FCM push for opted-in friends; uses the shared persistent rate gate.
    if (admin) {
      try {
        const snap = await admin.firestore().collection('users').where('username', '==', toUsername).limit(1).get()
        if (!snap.empty) {
          const target = snap.docs[0]
          const push = await sendPushToUser(
            target.id,
            `invite:${target.id}:${code}`,
            {
              title: 'Game invite — Arcade Hub',
              body: `@${username} challenged you to ${game === 'tictactoe' ? 'Tic-Tac-Toe' : 'Rock Paper Scissors'}. Room ${code}`,
            },
            { type: 'game-invite', game, code, from: username, url: `./index.html#/game/${game}?room=${code}` },
          )
          delivered = delivered || push.sent > 0
          if (push.reason && push.reason !== 'sent' && push.reason !== 'not-opted-in') {
            console.log(`[push] invite to ${target.id} skipped: ${push.reason}`)
          }
        }
      } catch (err) {
        console.error('[Arcade Hub] FCM invite failed:', err.code || err.message)
      }
    }

    socket.emit('room:event', {
      type: 'notice',
      message: delivered
        ? `Invite sent to @${toUsername}.`
        : `@${toUsername} isn't online right now — they'll see it in Notifications.`,
    })
  })

  // ── disconnect ──
  socket.on('disconnect', () => {
    directMessageService?.onDisconnect(socket)
    const meta = socketIndex.get(socket.id)
    socketIndex.delete(socket.id)
    if (meta) {
      const set = uidToSocket.get(meta.uid)
      if (set) {
        set.delete(socket.id)
        if (set.size === 0) uidToSocket.delete(meta.uid)
      }
    }
    // Remove the disconnecting socket from every room it sat in
    for (const room of [...rooms.values()]) {
      if (room.players.some((p) => p.socketId === socket.id)) {
        removeSocketFromRoom(io, socket, room)
      }
    }
  })
})

// ── Idle room sweep ────────────────────────────────────────────────────────
const roomSweepTimer = setInterval(() => {
  const cutoff = Date.now() - ROOM_TTL_MS
  for (const [code, room] of rooms) {
    if (room.updatedAt < cutoff) {
      rooms.delete(code)
      rpsPending.delete(code)
    }
  }
}, 10 * 60 * 1000)
roomSweepTimer.unref()

// The bounded Admin retention sweep runs after cold starts and hourly while
// this service is alive. Firestore TTL is a separate, optional billing-only path.
let retentionWarmup = null
let retentionTimer = null
if (admin) {
  retentionWarmup = setTimeout(() => { void sweepExpiredDirectMessages() }, 15_000)
  retentionWarmup.unref()
  retentionTimer = setInterval(() => { void sweepExpiredDirectMessages() }, 60 * 60_000)
  retentionTimer.unref()
}

let shuttingDown = false
async function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  console.warn(`[Arcade Hub] ${signal} received; stopping sockets and flushing the direct-message queue.`)
  clearInterval(roomSweepTimer)
  if (retentionWarmup) clearTimeout(retentionWarmup)
  if (retentionTimer) clearInterval(retentionTimer)

  const deadline = setTimeout(() => {
    const stats = directMessageService?.stats() || {}
    console.error('[Arcade Hub] shutdown deadline reached; remaining RAM-only messages may be lost:', stats)
    process.exit(1)
  }, 25_000)
  const closeSockets = new Promise((resolve) => io.close(resolve))
  const flush = directMessageService?.flushOnShutdown(20_000) || Promise.resolve({ flushed: true, pendingMessages: 0 })
  const [closeResult, flushResult] = await Promise.allSettled([closeSockets, flush])
  clearTimeout(deadline)
  const result = flushResult.status === 'fulfilled' ? flushResult.value : { flushed: false, pendingMessages: directMessageService?.stats().pendingMessages || 0 }
  if (!result.flushed) console.error('[Arcade Hub] shutdown finished with queued messages still only in RAM:', result)
  else console.log('[Arcade Hub] shutdown flush completed; no queued direct messages remain.')
  if (closeResult.status === 'rejected') console.warn('[Arcade Hub] socket shutdown warning:', closeResult.reason?.message || closeResult.reason)
  process.exit(result.flushed ? 0 : 1)
}

process.once('SIGTERM', () => { void shutdown('SIGTERM') })
process.once('SIGINT', () => { void shutdown('SIGINT') })

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[Arcade Hub] multiplayer server listening on :${PORT} (origins: ${ALLOWED_ORIGINS.join(', ')})`)
})
