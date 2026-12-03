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
 * With the same service account, invites to OFFLINE players are sent as FCM push
 * messages to tokens stored in Firestore at users/{uid}.fcmTokens.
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
const crypto = require('crypto')

const PORT = process.env.PORT || 3001
// Origins must be scheme://host[:port] — NEVER a path. If someone pastes
// "https://host/path" into the dashboard we silently strip the path (and warn),
// because an Origin header never carries one; otherwise every browser request
// fails CORS while the server looks "healthy".
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '*')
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
// Accept either name — the Render setup used FIREBASE_SERVICE_ACCOUNT.
const SERVICE_ACCOUNT_JSON = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.FIREBASE_SERVICE_ACCOUNT || ''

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
  console.warn('[Arcade Hub] Continuing in DEV MODE without token verification.')
  admin = null
}

// ── Abuse filter (mirrors the client-side filter) ──────────────────────────
const BANNED_WORDS = [
  'fuck', 'shit', 'bitch', 'asshole', 'bastard', 'cunt', 'dick', 'piss',
  'nigger', 'nigga', 'faggot', 'fag', 'retard', 'whore', 'slut', 'rape',
]
function filterChat(raw) {
  let text = String(raw || '').slice(0, 500).trim()
  if (!text) return { text: '', flagged: false, hits: 0 }
  let flagged = false
  let hits = 0
  for (const word of BANNED_WORDS) {
    const re = new RegExp(word.split('').join('[\\s._-]*'), 'gi')
    text = text.replace(re, (m) => { flagged = true; hits += 1; return '*'.repeat(m.length) })
  }
  text = text.replace(/(.)\1{9,}/g, '$1$1$1$1$1$1$1$1') // collapse absurd repeats
  return { text, flagged, hits }
}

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

// ── Push-notification throttling (dynamic) ─────────────────────────────
// Goal: browsers/OSes must never see us as a spam source. Per-target cooldown,
// rolling hourly budget per target, rolling daily global budget.
const PUSH_COOLDOWN_MS = 20_000     // min gap between pushes to the SAME player
const PUSH_TARGET_PER_HOUR = 8      // max pushes one player can receive per hour
const PUSH_GLOBAL_PER_DAY = 300     // safety valve for the whole instance per day
const pushState = new Map()         // uid -> { count, resetAt, lastAt }
const pushDay = { day: '', count: 0 }
function pushGateAllows(targetUid) {
  if (!targetUid) return false
  const now = Date.now()
  const today = new Date(now).toISOString().slice(0, 10)
  if (pushDay.day !== today) { pushDay.day = today; pushDay.count = 0 }
  if (pushDay.count >= PUSH_GLOBAL_PER_DAY) { console.warn('[push] daily global budget exhausted'); return false }
  let st = pushState.get(targetUid)
  if (!st || now > st.resetAt) { st = { count: 0, resetAt: now + 3_600_000, lastAt: 0 }; pushState.set(targetUid, st) }
  if (now - st.lastAt < PUSH_COOLDOWN_MS) return false
  if (st.count >= PUSH_TARGET_PER_HOUR) return false
  st.count += 1
  st.lastAt = now
  pushDay.count += 1
  return true
}

// ── HTTP + Socket.IO ───────────────────────────────────────────────────────
const app = express()
app.use(cors({ origin: ALLOWED_ORIGINS.includes('*') ? true : ALLOWED_ORIGINS }))
app.use(express.json({ limit: '16kb' }))

// ── Password gate (legacy SHA-1 → SHA-256 transparent migration) ───────────
const sha1Hex = (s) => crypto.createHash('sha1').update(String(s), 'utf8').digest('hex')
const sha256Hex = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex')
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
      await secretRef.set({ appHash: sha256, migratedFrom: 'sha1' }, { merge: true })
      console.log(`[verify-password] migrated SHA-1 → SHA-256 for uid ${uid}`)
      return res.json({ ok: true, email, migrated: true, providers: await providersFor(email) })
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
const GAS_MAIL_URL = (process.env.APPS_SCRIPT_URL || '').trim()
const MAIL_SECRET = (process.env.MAIL_SECRET || '').trim()

const nowMs = () => Date.now()
const normalizeEmail_ = (raw) => {
  const email = String(raw || '').trim().toLowerCase()
  if (!/^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(email) || email.length > 320) return null
  return email
}
// Only github.io pages (and localhost dev) are valid bases — prevents open-redirect phishing links.
function safeBaseUrl(input) {
  const fallback = SITE_FALLBACK.endsWith('/') ? SITE_FALLBACK : SITE_FALLBACK + '/'
  const raw = String(input || '').trim()
  if (!raw) return fallback
  try {
    const u = new URL(raw)
    const hostOk = u.hostname === 'bittuhere.github.io' || u.hostname.endsWith('.github.io') || u.hostname === 'localhost' || u.hostname === '127.0.0.1'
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
        <p style="margin:14px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.6;color:#6E6E84">${footnote}<br>Arcade Hub · <a href="https://bittuhere.github.io/" style="color:#8AE0FF;text-decoration:none">bittuhere.github.io</a></p>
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
  try { return await admin.auth().verifyIdToken(m[1]) } catch { return null }
}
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

app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size, uptime: process.uptime() }))
app.head('/health', (_req, res) => res.status(200).end())
app.get('/', (_req, res) => res.json({ service: 'arcade-hub-server', status: 'online', games: [...GAMES] }))

const server = http.createServer(app)
const io = new Server(server, {
  cors: { origin: ALLOWED_ORIGINS.includes('*') ? true : ALLOWED_ORIGINS, methods: ['GET', 'POST'] },
  maxHttpBufferSize: 1e5,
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

  // ── chat ──
  const chatBuckets = new Map()
  socket.on('room:chat', (payload) => {
    const nowTs = Date.now()
    const last = chatBuckets.get('last') || 0
    if (nowTs - last < 700) return // silent rate limit
    chatBuckets.set('last', nowTs)

    const ctx = roomForSocket(socket, payload?.code)
    if (!ctx) return
    const { text, flagged } = filterChat(payload?.text)
    if (!text) return
    emitToRoom(io, ctx.room.code, 'room:event', {
      type: 'chat', from: username, text, flagged, ts: nowTs,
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

    // 2) FCM push for offline friends (needs service account + saved tokens)
    if (admin) {
      try {
        const db = admin.firestore()
        const snap = await db.collection('users').where('username', '==', toUsername).limit(1).get()
        if (!snap.empty) {
          const target = snap.docs[0]
          const tokens = Array.isArray(target.data().fcmTokens) ? target.data().fcmTokens : []
          if (tokens.length && !pushGateAllows(target.id)) {
            console.log(`[push] throttled invite push to ${target.id} (cooldown/hourly/daily budget)`)
          } else if (tokens.length) {
            const message = {
              tokens,
              notification: {
                title: 'Game invite — Arcade Hub',
                body: `@${username} challenged you to ${game === 'tictactoe' ? 'Tic-Tac-Toe' : 'Rock Paper Scissors'}. Room ${code}`,
              },
              data: { type: 'game-invite', game, code, from: username },
              android: { priority: 'high' },
              apns: { headers: { 'apns-priority': '10' } },
              webpush: { fcmOptions: { link: './index.html#/game/' + game + '?room=' + code } },
            }
            const resp = await admin.messaging().sendEachForMulticast(message)
            // Prune dead tokens
            const dead = []
            resp.responses.forEach((r, i) => {
              if (!r.success && /not-found|invalid-argument|unregistered/i.test(String(r.error?.code || ''))) dead.push(tokens[i])
            })
            if (dead.length) {
              const alive = tokens.filter((t) => !dead.includes(t))
              await target.ref.set({ fcmTokens: alive }, { merge: true })
            }
            delivered = delivered || resp.successCount > 0
          }
        }
      } catch (err) {
        console.error('[Arcade Hub] FCM invite failed:', err.message)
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
setInterval(() => {
  const cutoff = Date.now() - ROOM_TTL_MS
  for (const [code, room] of rooms) {
    if (room.updatedAt < cutoff) {
      rooms.delete(code)
      rpsPending.delete(code)
    }
  }
}, 10 * 60 * 1000).unref()

server.listen(PORT, () => {
  console.log(`[Arcade Hub] multiplayer server listening on :${PORT} (origins: ${ALLOWED_ORIGINS.join(', ')})`)
})
