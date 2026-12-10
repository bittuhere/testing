# Arcade Hub

A complete free online arcade — Flappy Bird, Pac-Man, Snake, Chrome Dino, Rock-Paper-Scissors,
Minecraft 26.3 (Eaglercraft, embedded), online multiplayer Tic-Tac-Toe and RPS with private room
codes, one-to-one private messaging between accepted friends, global leaderboards, profiles, friends
and private game-invite notifications, a members-only **Fair Copies** PDF library
(until April 2027), and an operator admin panel.

**Stack:** React 19 · Vite 8 · HashRouter · Firebase (Auth + Firestore) with a Local Demo Mode ·
Node.js + Socket.IO multiplayer backend (deploy to Render) · Google Apps Script (email codes) ·
pdfjs6 customized PDF.js v6 viewer (Fair Copies).

Pac-Man ranked boards are split by Campaign/Endless mode and preset Easy/Normal/Hard/Hardcore difficulty. Only Stage 1, non-revived preset runs qualify; custom, advanced-start and revived runs are practice. Unclassified Pac-Man records are no longer exposed as a leaderboard. Category metadata is validated in app code and Firestore rules, but browser-reported scores are not independently verified gameplay.

---

## Quick start (demo mode — zero setup)

```bash
npm install
npm run dev        # or: npm run build && npm run preview
```

With no Firebase credentials the app runs in **Local Demo Mode** — every feature works, data is
stored in your browser (localStorage). You can sign up, play, compete, open Fair Copies'
Drive browser and visit `/#/admin` (operator = `anurag`).

## Production deployment (GitHub Pages)

The `build/` folder is a complete static site — deploy its **contents** to GitHub Pages
(Settings → Pages → Deploy from branch, or push `build/` to `gh-pages`).

```bash
npm run build     # emits ./build (already configured: base './', HashRouter, relative paths)
```

### Checklist before going live:

1. **Firebase** — create a project, enable Email/Password + Google sign-in, and create Firestore.
   Paste the web-app config into `src/config.js` (or `.env` as `VITE_FIREBASE_*`).
2. **Firestore rules + indexes** — publish `firestore.rules` in Firestore → Rules, and deploy the
   collection-group index in `firestore.indexes.json` with
   `firebase deploy --only firestore:indexes --project=PROJECT_ID`. Password hashes and private push
   records are server-only; browser clients cannot read or write `directChats` or its `messages`
   subcollections. Render verifies Firebase ID tokens and checks mutual friendship, membership and
   bans before chat history, writes, typing or presence. The server writes 15-day message expiries;
   the Admin cleanup sweep deletes expired records on Spark. Private notifications remain
   recipient-only (global broadcasts are operator-only), and the retired public-chat collection and
   unclassified Pac-Man board are unavailable. Profile creation and updates cannot forge role, ban,
   verification or online-presence fields. Pac-Man leaderboard writes must match one of eight
   mode/difficulty categories and declare a Stage 1, non-revived ranked run. Score metadata checks
   do not prove gameplay; browser-reported scores are not cheat-proof.
3. **Apps Script** — deploy `apps-script/Code.gs` as a Web App and set `VITE_APPS_SCRIPT_URL`.
4. **Drive API** — restrict the Fair Copies API key to your origin; the root folder is preset.
5. **Multiplayer, friend chat + push dispatcher** — deploy `server/` to Render and set
   `VITE_SOCKET_URL`. `FIREBASE_SERVICE_ACCOUNT_JSON` is required in production: the server verifies
   Firebase ID tokens and serves DM list/history/send, typing and friend presence over authenticated
   Socket.IO; without Admin credentials, Firebase-mode DMs/presence are deliberately unavailable.
   The same service account verifies legacy passwords (`POST /verify-password`) without exposing
   `secrets`, and sends opted-in FCM friend-message, operator-broadcast and game-invite pushes.
   Persistent per-player/global push caps add cooldown during bursts. The bounded DM write-behind
   queue is tuned for Render's 512 MiB free instance: defaults are 4 MiB/400 queued messages plus a
   4 MiB/2,000-message hot cache, flushed at 25 writes or every 2.5 seconds. Firestore chunks are
   limited to 50 message documents and a conservative 900 KiB estimate; SIGTERM gets up to 20 s to
   flush. Queue limits reject new sends under prolonged database outages rather than growing RAM.
   The UI keeps queued messages marked “Saving…” until Firestore confirms them; an ungraceful kill
   can still lose RAM-only queued messages, so treat the saved event—not the initial queue ack—as
   durable delivery.
6. **Monetisation** — one network, two switches; everything else stays hidden:
   - **Google AdSense (banners)** — create display units (Home / Game sidebar / Leaderboard), then
     set `VITE_ADSENSE_CLIENT` (`ca-pub-…`) and `VITE_ADSENSE_SLOT_HOME`, `VITE_ADSENSE_SLOT_GAME`,
     `VITE_ADSENSE_SLOT_LEADERBOARD`. Units collapse silently when unset. See `guides/ADSENSE_H5_GUIDE.md`.
   - **Google H5 Games Ads (rewarded)** — enables the **ArcCoins economy** (revives + wallet). Set
     `VITE_H5_ADS=ON` and `VITE_ADSENSE_CLIENT` with H5 Games Ads enabled. Any other value hides
     the economy. Rewards are server-capped (+5 coins, 30s cooldown, 40/day).
7. **FCM + 15-day message retention** — add the Web Push VAPID key as `VITE_FIREBASE_VAPID_KEY`
   and keep the Firebase client config in `public/firebase-messaging-sw.js`. Players opt in from
   Notifications; push is used for friend DMs, operator/global broadcasts and game invites. The
   Render Admin sweep is the persisted-data cleanup path on Spark: defaults cap a run at 100 message
   deletes and 50 preview updates (about 3,750 document reads, 2,500 deletes and 1,250 writes per day
   for one continuously running instance). These are per-server estimates; other app activity and
   restarts also consume the project's shared quotas. Do **not** enable Firestore TTL on Spark:
   TTL deletes require billing and are not included in the free quota. If billing is enabled later,
   TTL on `messages.expiresAt` is an optional asynchronous backup while Render is asleep. Socket
   history, pending writes and the bounded hot cache mask/prune expired contents either way.
8. **Canonical domain** — if your repo/site URL differs from `https://bittuhere.github.io/arcade-hub`,
   update `siteUrl` in `src/config.js` and the canonical/OG URLs in `index.html` + `sitemap.xml`.
9. **Remove after April 2027** — the Fair Copies page (`#/fair-copies`), `public/pdfjs6/`, and the
   Drive folder key. Everything is marked `TEMPORARY` in the source.

## Repository layout

```
src/
  components/   GameArt, PdfViewer (pdfjs6 iframe wrapper), RequireAuth, SEO, Layout, …
  context/      AuthContext (session/presence/badges), UIContext (toast, confirm, prompt)
  data/         games.js registry, achievements, and Pac-Man ranked-board taxonomy
  games/        FlappyBird, Snake, Dino, PacMan, RPSSingle, TicTacToeOnline, RPSOnline
  pages/        Home, Games, GamePlayer, Leaderboard, FairCopies, Friends, DirectMessages,
                Notifications, Profile, PlayerProfile, Admin, Login, Signup, CompleteProfile, Contact, About, Privacy, Terms, NotFound
  services/     db.js (dual-mode data layer), drive.js, emailCodes.js, socket.js, sfx.js, fcm.js, push.js
public/
  games/minecraft/index.html   Embedded Minecraft 26.3 (Eaglercraft FE8F1237)
  pdfjs6/                      Customized PDF.js v6 viewer (Apache-2.0) for Fair Copies
  firebase-messaging-sw.js     FCM background handler (paste your Firebase config!)
server/         Node.js + Socket.IO multiplayer backend for Render (see server/README.md)
apps-script/    Code.gs — email verification codes (GmailApp)
tools/          db-smoke.mjs — demo-mode data layer test (npm i --no-save jsdom first)
build/          production output (npm run build) — deploy to GitHub Pages
```

## Verification notes

- The last Vite production build predates the friend-message query fix; no production output is generated in the source-only workspace.
- Browser-smoke-tested in Local Demo Mode: friend-only direct messages exchange both ways between two accepted friends, non-friend DMs are blocked, legacy `/chat` redirects to Friends Chat, and retired local lobby cache is cleared. Pac-Man Start Game, category scoring, revive exclusion, leaderboard/profile actions, and custom/later-stage practice gates are also smoke-tested. Mobile checks at 390×844 confirm the 180×180 D-pad, a viewport-fitting profile modal, and a no-overflow direct-message layout.
- Firestore Emulator-smoke-tested the direct-message list and thread-open flow: the `members array-contains uid` inbox query succeeds for a member; the exact length-prefixed create-first flow opens a new thread and reopens it from the other member; stranger/unfiltered reads, spoofed senders, banned senders, overlength messages and post-unfriend writes are denied. Pac-Man mode/difficulty mapping, Stage 1/no-revive metadata, and rejection of unclassified historical scores also pass.
- Fresh-seed Firebase Emulator browser smoke passed: UI sign-in as both friends, new-thread creation, message exchange and reopen across account switches, expired-message hiding, profile-card links, 390×844 mobile navigation, no Pac-Man Legacy UI, and cloud-score handling for zero/new/lower/equal-best results.
- Server protocol smoke-tested: TTT win/turn validation, RPS rounds/reveals/match winner,
  match-room abuse filter, invite relay, leave handling — see `server/smoke.cjs`.
- Fair Copies viewer: streams bytes from Google Drive with a live progress bar + big
  percentage, then hands a same-origin **blob URL** to the embedded `pdfjs6` viewer
  (find tools, page nav, zoom, thumbnails). Drive CORS/key never leaks into the iframe.
- SHA-1 legacy passwords: on first successful SHA-1 verification (performed server-side by
  `POST /verify-password` on the Render service) the stored hash is transparently rewritten to
  SHA-256. Hash verification never touches Firestore from the client; Firebase Auth remains the
  credential authority for every sign-in.
