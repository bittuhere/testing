# Eaglercraft 26.4 integration and optional Worker setup

## What ships with Arcade Hub

The game is the upstream `bittuhere/eaglercraft` 26.4 build inspected at commit `0afef0afa22bfee0776d26fbfc9a357f1812ddd5`. Keep these three files together at `public/games/minecraft/` (and deploy them together):

- `index.html` — client shell and game engine
- `assets.epk` — textures and game assets
- `sounds.epk` — sound assets

The visible game shell and Arcade Hub UI say 26.4. The upstream HTML also carries an internal `data-hs-version="26.3"` field and 26.3/26.2 legacy world-migration keys; these are not display labels and were left unchanged rather than risking save compatibility without upstream validation.

The 26.4 HTML fetches the two EPK files by relative URL. It is therefore embedded directly from the static site; do not turn the HTML into a blob URL or rename the resource packs. Static hosts should serve `index.html` as HTML and the EPK files as binary downloads. The normal browser cache can reuse the files on later visits. The inspected upstream repository had no accompanying license/notice for this exact bundle; review `THIRD_PARTY_NOTICES.md` and confirm hosting/distribution rights before publishing.

## Arcade Hub friends and private chat

The **Friends** control appears over Minecraft only when Arcade Hub has a signed-in profile. It uses the existing Arcade Hub data/service layer:

- accepted friends: `listFriends()`
- live, mutual-friend presence: `subscribePresence()`
- private conversation history and delivery: `getOrCreateDirectChat()`, `subscribeDirectMessages()`, `sendDirectMessage()` and the existing authenticated Render Socket.IO service
- unread badge and read receipts: `subscribeDirectChats()` and `markDirectChatRead()`

No separate account database, chat store, or Eagler-specific Socket.IO server is introduced. The in-game panel continues to work when the optional Zeus Worker below is not configured. It also gives unread counts, live online state, typing feedback, and the same moderated private messages used by Arcade Hub's DM page.

## Why the upstream deployment instructions were not copied verbatim

The upstream README is useful for the 26.4 file layout, but its sample backend is not safe to deploy unchanged into this app:

- its Worker uses the bearer value as a Firestore document ID instead of verifying a Firebase ID token, accepts a guest fallback, and makes unauthenticated Firestore REST calls;
- it falls back to a hard-coded project ID and allows every website origin;
- the sample Render server trusts a supplied token as a user ID, permits guests, broadcasts presence globally, and uses a Socket.IO protocol that is different from Arcade Hub's authenticated `dm:*` protocol.

Arcade Hub's own authenticated Render server already verifies Firebase ID tokens and enforces mutual-friend checks for DMs and presence. Do not deploy the upstream `cloudflare-worker.js` or `render-server/server.js` as-is, and do not point Arcade Hub chat at the sample Socket.IO service.

## Optional Eagler-native profile/friends gateway

A Cloudflare Worker is **not required** for Minecraft or for the Arcade Hub Friends/chat panel. The old fake Worker URLs were removed. By default, Eaglercraft's separate Zeus Cloud account integration is disabled.

If you want Eaglercraft's native account/profile/friend-list lookup too, this repository includes a narrow Worker in `workers/eagler-zeus/`. It serves Eaglercraft 26.4's `/v1/account`, `/v1/social/profile`, and `/v1/social/friends` reads; maps native `PATCH /v1/social/profile` (`firstName`/`lastName`) and `PUT /v1/social/me/name` to the owner's Arcade Hub `displayName`; and explicitly rejects Eagler username changes, profile deletion, avatar writes, Eagler presence writes, and unsupported settings. It verifies each Firebase ID token through Firebase Identity Toolkit, then uses that same token for Firestore REST reads/writes so Firestore Security Rules remain in force. It never accepts a UID as proof of identity, does not expose email addresses, and only returns reciprocal Arcade Hub friends. It is not a chat backend or a complete replacement for Eaglercraft's own account/social service: Eagler-native friend requests, account deletion, username changes, presence writes, and native DM APIs are intentionally not implemented. In-game chat and live mutual-friend presence stay on Arcade Hub's existing authenticated Render service and the Arcade Hub Friends panel is the supported chat UI.

### Deploy the Worker

From the repository root:

1. Install/use Wrangler and authenticate to the Cloudflare account that should own the Worker:

   ```sh
   npx wrangler@4 login
   ```

2. Check `workers/eagler-zeus/wrangler.jsonc`. Set `FIREBASE_PROJECT_ID` to the exact Firebase project ID. Set `ALLOWED_ORIGINS` to exact **origins** (scheme + host, no path). The committed default is `https://bittuhere.github.io`, which is the origin for the GitHub Pages site even though its path includes `/testing/`. Add a separate origin if the site uses a custom domain.

3. Add the Firebase web API key as a Worker secret. This is the public web-app key, not a service-account credential; the Worker still keeps it out of the static site source and uses it only for token lookup:

   ```sh
   npx wrangler@4 secret put FIREBASE_WEB_API_KEY --config workers/eagler-zeus/wrangler.jsonc
   ```

   Paste the Web API key from Firebase Console → Project settings → General → your Web app. **Do not** paste a service-account private key here; this Worker does not use Admin credentials.

4. Deploy:

   ```sh
   npx wrangler@4 deploy --config workers/eagler-zeus/wrangler.jsonc
   ```

   Wrangler prints the real URL, usually `https://arcade-hub-eagler-zeus.<your-account-subdomain>.workers.dev`. Check `https://<that-url>/health` before configuring the site. There is no pre-created Worker URL in this repository.

5. In GitHub → repository **Settings → Secrets and variables → Actions → Variables**, add `VITE_EAGLER_ZEUS_WORKER_URL` with the Worker root URL (no trailing slash and no `/v1`). The deployment workflow passes this build-time setting to Vite. Re-run the GitHub Pages deployment workflow. For local Vite builds, the same name can be set in `.env`.

6. Test a signed-in profile and friends list in Eaglercraft. The client requests a fresh Firebase ID token from its parent through a same-origin `postMessage`; the parent checks the exact iframe source and current Firebase UID, and drops a late token refresh after 12 seconds. The Eagler page does not read an ID token from localStorage. If the Worker URL is blank, or Firebase has no current signed-in user, native Eagler cloud stays signed out while local worlds and multiplayer relays remain available.

The static game and Arcade Hub currently share the GitHub Pages origin. The iframe keeps `allow-same-origin` so browser-local Eagler saves continue to work; treat the pinned game bundle as trusted code. The postMessage checks prevent stray/cross-frame token requests and stale-user replies, but are not a cross-origin isolation boundary against malicious code already running in this same-origin client. Host a separately reviewed client on a distinct origin if that trust assumption changes.

### Worker boundaries and checks

- `ALLOWED_ORIGINS` is an exact-origin CORS list, not an authentication substitute. Firebase token verification and Firestore rules are still required.
- Firestore must be the configured Arcade Hub Firebase project. Current rules allow signed-in profile reads and owner updates to `displayName`; usernames remain server-managed.
- The native endpoint checks at most the first 40 stored friend IDs per request and returns only reciprocal friends, keeping Worker subrequests bounded. Its native `person.presence` payload uses 26.4's ISO `lastSeenAt` field; it is a Firestore-backed snapshot, while the in-game Arcade Hub panel uses the existing live Render presence service.
- The Worker returns a generic upstream error rather than forwarding Google error bodies or profile PII. `npm run test:eagler-worker` checks the mocked Firebase/Firestore contracts; `npm run test:eagler-token-bridge` checks origin/source, UID freshness, token failure, and iframe replacement handling; `npm run test:eagler-readiness` checks the explicit 26.4 stage marker and startup failures.
- To test the Worker from local Vite, temporarily add `http://localhost:5173` to `ALLOWED_ORIGINS`; remove it from the production allowlist if not needed. These mocked tests are not a live Firebase, Firestore-rules, or deployed Worker test.
