# Arcade Hub — Multiplayer Server (Render)

Node.js + Socket.IO backend for **Tic-Tac-Toe Online**, **Rock Paper Scissors Online**, and
friend-only direct messages. Render verifies Firebase ID tokens before serving DM list/history,
message writes, typing and mutual-friend presence; Firestore Admin is the only DM data path. Match
rooms have their own throttled, filtered chat. There is no public community-chat lobby.

DM writes use a bounded write-behind queue and a small LRU hot cache to fit Render's 512 MiB free
instance: defaults cap the pending queue at 400 messages / 4 MiB and the hot cache at 40 threads /
2,000 messages / 4 MiB. Firestore batches contain at most 50 message documents and stay under a
conservative 900 KiB estimated payload. The queue flushes after 25 messages or 2.5 seconds, retries
with bounded backoff, rejects new sends at the cap, and attempts a 20-second flush on SIGTERM/SIGINT.
Clients show “Saving…” until Firestore confirms a queued message; forced termination or an extended
Firestore outage can still lose queued RAM-only messages. See the operations notes below.

Message content expires after 15 days: server history/cache paths filter it, and the Admin sweep
removes expired/pre-upgrade messages and clears old previews hourly after startup warmup. The
Spark-conscious defaults cap each sweep at 100 message deletes and 50 preview updates. Firestore TTL
is an optional extra only for projects with billing enabled; TTL deletes are not included in Spark's
free quota. No public community-chat data is stored.

## Deploy on Render (5 minutes)

1. Push this folder to your GitHub repo (it lives at `server/` — or deploy just the `server/` directory as its own repo).
2. Render dashboard → **New** → **Web Service** → connect the repo.
3. Settings:
   | Field | Value |
   |---|---|
   | Root Directory | `server` |
   | Runtime | Node |
   | Build Command | `npm install` |
   | Start Command | `npm start` |
   | Health Check Path | `/ping` |
   | Instance Type | Free |
4. Environment variables (Render → Environment):
   - `NODE_ENV` = `production` (the service refuses to start in production if Firebase Admin authentication is missing or invalid)
   - `ALLOWED_ORIGINS` = `https://bittuhere.github.io` (the GitHub Pages origin; CORS origins do not include `/testing/`. Comma-separate another trusted origin only if needed. Never use `*` in production.)
   - `FIREBASE_SERVICE_ACCOUNT_JSON` = your Firebase service-account JSON **on one line** (Project Settings → Service accounts → Generate new private key). Required for verified Socket.IO identity, direct chat/presence, FCM pushes, password verification and Firestore retention cleanup. Without it, production startup fails closed; unauthenticated identity mode is for local development only.
   - `CURRENT_URL` = `https://bittuhere.github.io/testing` (used as the safe fallback for email action links).
5. Deploy. Note the public URL, e.g. `https://arcade-hub-server.onrender.com`.
6. Put that URL into the frontend as `VITE_SOCKET_URL` (`.env` or `src/config.js → socketUrl`) and rebuild.

### One-time operator bootstrap

With Firebase Admin configured, each server process creates a cryptographically random 40-character hex code. While the Firestore bootstrap claim is still open, the server prints that code to the Render service logs. Enter it in the optional signup setup-code field; the first successful claimant receives the permanent `operator` role. The server stores the claim, never returns the secret through an API or profile, and blocks role demotion or account deletion of the bootstrap claimant. A restart before a claim invalidates the old code and prints a fresh one. No `OPERATOR_CODE` environment variable is used.

> **Free tier operations:** Render free instances can spin down, restart or be unavailable during deploys. UptimeRobot already monitors `/ping`; a monitor does not make an in-memory queue durable or eliminate deploy/downtime windows. DM calls wait up to 60 seconds for the server to wake, then show a retryable error; the socket reconnects and refreshes inbox/history when service returns. Keep the bounded cache and queue limits in place, monitor `/health` (`memory` and `directMessages`), and use a paid/persistent design if zero-loss delivery is required. A graceful SIGTERM flush is best-effort; forced kills can drop queued RAM-only messages.

## Local run

```bash
cd server
npm install
npm test             # admin control, DM queue/retention and password-hash smoke suites
PORT=3001 npm start
# then set VITE_SOCKET_URL=http://localhost:3001 in the frontend .env
```

## Protocol

See the comment block at the top of `index.js`. Summary:

| Direction | Event | Payload |
|---|---|---|
| c→s | `room:create` / `room:join` / `room:leave` / `room:chat` / `room:rematch` | see source |
| c→s | `ttt:move` | `{ code, index }` |
| c→s | `rps:pick` | `{ code, choice: 'rock'\|'paper'\|'scissors' }` |
| c→s | `invite` | `{ toUsername, game, code }` |
| s→c | `room:state` | full state snapshot |
| s→c | `room:event` | `chat` · `player-joined` · `player-left` · `notice` · `rematch` · `error` |
| s→c | `invite` | `{ from, game, code }` |

Friend DM Socket.IO contract (every read/write request is authenticated and acknowledged):

| Direction | Event | Payload/result |
|---|---|---|
| c→s | `dm:list` | `→ ack { ok, chats }`, member-only inbox |
| c→s | `dm:open` | `{ friendUid } → ack { ok, chat }`; checks reciprocal friendship and ban state |
| c→s | `dm:subscribe` / `dm:unsubscribe` | `{ chatId } → ack { ok, messages }`; newest 50 messages, 15-day filter |
| c→s | `dm:read` | `{ chatId, messageId } → ack { ok, chat }`; persists the member's read cursor |
| c→s | `dm:delivered` | `{ chatId, messageIds } → ack { ok, deliveredCount }`; authenticated recipient-app receipt |
| c→s | `dm:send` | `{ friendUid, text } → ack { ok, queued, message }`; sanitized, filtered and rate-limited |
| c→s | `dm:reaction:set` | `{ chatId, messageId, emoji } → ack { ok, reactions }`; validates membership and persists a whitelisted reaction toggle |
| c→s | `dm:typing` | `{ chatId, typing }`; best-effort and rate-limited |
| c→s | `presence:set` / `presence:watch` / `presence:unwatch` | own online state and mutual-friend presence only |
| s→c | `dm:chat-updated` / `dm:message` | chat summary (including unread/seen cursors) / optimistic message from bounded queue |
| s→c | `dm:new` | recipient-only user-room notification for an incoming message, including when the recipient is not in the thread |
| s→c | `dm:reaction` | persisted reaction map for an updated message, broadcast only to the private thread |
| s→c | `dm:read` / `dm:message:saved` / `dm:message:expired` / `dm:typing` / `presence:state` | read receipt, save confirmation, expiry, typing and friend-presence updates |

## Push + retention endpoints

| Method | Route | Authenticated payload | Purpose |
|---|---|---|---|
| POST | `/push/register` | Firebase ID token; `{ token }` | Stores one private token at `pushTokens/{sha256(token)}`; re-registering moves that browser to the current account. |
| GET | `/push/preferences` | Firebase ID token | Returns the caller's muted direct-message sender UIDs from the server-only preference store. |
| PATCH | `/push/preferences/direct-message` | Firebase ID token; `{ friendUid, muted }` | Validates reciprocal friendship, then mutes/unmutes that friend's DM pushes for the caller. Operator private/global notices are not filtered by this setting. |
| POST | `/push/direct-message/ack` | No Firebase token; `{ chatId, messageId, deliveryAckToken }` | Accepts the one-message capability only after the recipient service worker or foreground app receives that specific push. Stores a delivery receipt; never treats FCM acceptance as delivery. |
| POST | `/push/global-notification` | Operator Firebase ID token; `{ notificationId }` | Loads a persisted operator broadcast and sends it to opted-in devices. |

Push tokens, DM-push preferences and rate-limit documents are server-only; Firestore rules deny client access. Sends use data-only FCM payloads so the service worker shows one notification, with Firestore-backed per-recipient rolling-hour/daily limits, exponentially increasing cooldowns during bursts, and a dynamic global daily ceiling. Duplicate event IDs are suppressed; invalid FCM tokens are pruned. FCM is best-effort: a stored message/broadcast remains successful if push is unavailable or throttled. Direct-message ticks begin at sent-only; they advance to delivered only after the recipient's authenticated app socket or the push service worker submits a valid per-message receipt. Firebase Cloud Messaging accepting a send request does not count as delivery.

`PATCH /admin/notifications/:id/content` is admin/operator-only. It edits the title and body of global/private notices without touching creation time, display order, expiry, push age, or read receipts; invite notifications are rejected server-side and omitted from editable history.

Direct-message records carry a server-generated `expiresAt` no more than 15 days out. Socket history/cache paths mask expired content; the server sweeps persisted messages by `createdAt` (which covers both current and legacy records) and clears old thread previews. The single message query avoids reading the same messages twice through overlapping `expiresAt` and `createdAt` queries.

For Firebase Spark, the sweep defaults are `DM_RETENTION_MESSAGE_LIMIT=100` and `DM_RETENTION_PREVIEW_LIMIT=50` per run. With one always-running server (one startup sweep plus 24 hourly runs), the worst-case daily budget is about 3,750 document reads, 2,500 deletes and 1,250 writes; this is a planning cap, not a project-wide guarantee, because app traffic, restarts and other server instances share the same quotas. Each returned document consumes a read, each empty query has a one-read minimum, each deleted message consumes one delete, and each updated preview consumes one write. The Render logs now report these per-run estimates. Increase either environment setting only after checking the project's remaining daily quota.

`firestore.indexes.json` includes the collection-group `messages.createdAt` single-field index needed by the sweep. Deploy it from the repository root to the correct project:

```bash
firebase deploy --only firestore:indexes --project=PROJECT_ID
```

Firestore TTL for `messages.expiresAt` is **not free on Spark**: TTL deletes are excluded from the free quota and require billing. Leave TTL disabled on Spark. If the project later enables billing and you choose to use TTL as a backup while Render is asleep, the optional command is:

```bash
gcloud firestore fields ttls update expiresAt --collection-group=messages --enable-ttl --project=PROJECT_ID
```

## Abuse filter

Client and server both sanitize invisible control/format characters and run `glin-profanity`; the
server is authoritative. Masked words become `*` and carry a `flagged` bit. Room chat is ephemeral
and lives only in its game room. Direct messages are stored in Firestore after the bounded write
queue flushes; push bodies use a normalized, control-free excerpt from the already-filtered message.

## Notes

- Rooms live in memory with a 2 h idle sweep. A server restart clears open rooms (players get a notice).
- RPS picks are kept server-side and only revealed (`room:state.reveal`) once BOTH players locked in — no early-peek cheating.
- The service account is used only for auth verification + FCM; it is never sent to clients.
