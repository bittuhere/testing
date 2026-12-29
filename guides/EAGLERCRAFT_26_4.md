# Eaglercraft 26.4 integration and optional Worker setup

## What ships with Arcade Hub

The game is the upstream `bittuhere/eaglercraft` 26.4 build inspected at commit `0afef0afa22bfee0776d26fbfc9a357f1812ddd5`. Keep these three files together at `public/games/minecraft/` (and deploy them together):

- `index.html` — client shell and game engine
- `assets.epk` — textures and game assets
- `sounds.epk` — sound assets

The visible game shell and Arcade Hub UI say 26.4. The upstream HTML also carries an internal `data-hs-version="26.3"` field and 26.3/26.2 legacy world-migration keys; these are not display labels and were left unchanged rather than risking save compatibility without upstream validation.

The 26.4 HTML fetches the two EPK files by relative URL. It is therefore embedded directly from the static site; do not turn the HTML into a blob URL or rename the resource packs. Static hosts should serve `index.html` as HTML and the EPK files as binary downloads. The normal browser cache can reuse the files on later visits. The inspected upstream repository had no accompanying license/notice for this exact bundle; review `THIRD_PARTY_NOTICES.md` and confirm hosting/distribution rights before publishing.

## Eaglercraft's built-in Friends & Messages UI

Eaglercraft 26.4 already ships its own in-game Friends & Messages interface. That native client UI is the only in-game social UI: Arcade Hub does not render a React friends/chat overlay over Minecraft. `GamePlayer` embeds the game shell and supplies a Firebase ID token only when the native cloud gateway requests one.

Set `VITE_EAGLER_ZEUS_WORKER_URL` to the deployed gateway root to enable Eagler's native account/social surface. With the setting blank, the game itself, local worlds, and public multiplayer relays remain available, but Eagler's cloud Friends & Messages controls stay signed out/hidden. The top-level Arcade Hub Friends and DM pages remain separate and continue to use Arcade Hub's existing Firebase and authenticated Render services.

**Compatibility boundary:** the current `workers/eagler-zeus/` adapter is still partial. It supports account/profile reads, the reciprocal Arcade Hub friend snapshot, and safe display-name mapping. It does not yet implement the native request/search/block/conversation/message/event APIs or live in-game presence. Therefore the built-in panel's full social workflow is not complete or verified; do not claim native in-game DMs, friend requests, or live presence are working until those routes are implemented and tested against the actual 26.4 client. Do not replace this with a second Arcade Hub-made interface or deploy the upstream placeholder gateway.

## Why the upstream deployment instructions were not copied verbatim

The upstream README is useful for the 26.4 file layout, but its sample backend is not safe to deploy unchanged into this app:

- its Worker uses the bearer value as a Firestore document ID instead of verifying a Firebase ID token, accepts a guest fallback, and makes unauthenticated Firestore REST calls;
- it falls back to a hard-coded project ID and allows every website origin;
- the sample Render server trusts a supplied token as a user ID, permits guests, broadcasts presence globally, and uses a Socket.IO protocol that is different from Arcade Hub's authenticated `dm:*` protocol.

Arcade Hub's own authenticated Render server already verifies Firebase ID tokens and enforces mutual-friend checks for DMs and presence. Do not deploy the upstream `cloudflare-worker.js` or `render-server/server.js` as-is, and do not point Arcade Hub chat at the sample Socket.IO service.

## Deploy the optional native gateway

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
- The native friend-list endpoint checks at most the first 40 stored friend IDs per request and returns only reciprocal friends, keeping Worker subrequests bounded. Its `person.presence` payload uses 26.4's ISO `lastSeenAt` field and is only a Firestore-backed snapshot; live presence is not yet wired into Eagler's native UI. Arcade Hub's website Friends page continues using its existing live Render presence service.
- The Worker returns a generic upstream error rather than forwarding Google error bodies or profile PII. `npm run test:eagler-worker` checks the mocked Firebase/Firestore contracts; `npm run test:eagler-token-bridge` checks origin/source, UID freshness, token failure, and iframe replacement handling; `npm run test:eagler-readiness` checks the explicit 26.4 stage marker and startup failures.
- To test the Worker from local Vite, temporarily add `http://localhost:5173` to `ALLOWED_ORIGINS`; remove it from the production allowlist if not needed. These mocked tests are not a live Firebase, Firestore-rules, or deployed Worker test.
