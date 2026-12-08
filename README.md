# Arcade Hub

A complete free online arcade — Flappy Bird, Pac-Man, Snake, Chrome Dino, Rock-Paper-Scissors,
Minecraft 26.3 (Eaglercraft, embedded), online multiplayer Tic-Tac-Toe and RPS with private room
codes, one-to-one private messaging between accepted friends, global leaderboards, profiles, friends
and private game-invite notifications, a members-only **Fair Copies** PDF library
(until April 2027), and an operator admin panel.

**Stack:** React 19 · Vite 8 · HashRouter · Firebase (Auth + Firestore) with a Local Demo Mode ·
Node.js + Socket.IO multiplayer backend (deploy to Render) · Google Apps Script (email codes) ·
pdfjs6 customized PDF.js v6 viewer (Fair Copies).

Pac-Man ranked boards are split by Campaign/Endless mode and preset Easy/Normal/Hard/Hardcore difficulty. Only Stage 1, non-revived preset runs qualify; custom, advanced-start and revived runs are practice. Historical entries remain visible on a read-only Legacy board. Category metadata is validated in app code and Firestore rules, but browser-reported scores are not independently verified gameplay.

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
2. **Firestore rules** — paste `firestore.rules` (included) into Firestore → Rules → Publish.
   It locks password hashes to server-only access, restricts private notifications to their
   recipients (global broadcasts stay operator-only), and limits direct-chat reads to the two
   conversation members. Inbox queries authorize against each document's `members` array (so
   Firestore can prove the `array-contains` query is safe). New messages require a mutually accepted
   friendship, match the sender's profile, and enforce text-length and ban checks; the retired
   public-chat collection is denied by default. Pac-Man leaderboard writes must match one of eight mode/difficulty categories
   and declare a Stage 1, non-revived ranked run. Historical Pac-Man entries remain visible on a
   read-only Legacy board. Score metadata checks do not prove gameplay; browser-reported scores
   are not cheat-proof.
3. **Apps Script** — deploy `apps-script/Code.gs` as a Web App and set `VITE_APPS_SCRIPT_URL`.
4. **Drive API** — restrict the Fair Copies API key to your origin; the root folder is preset.
5. **Multiplayer** — deploy `server/` to Render and set `VITE_SOCKET_URL`. The same server
   verifies passwords server-side (`POST /verify-password`) so legacy SHA-1 hashes can be
   migrated without exposing the `secrets` collection to clients, and enables username sign-in
   (without admin credentials on Render, username sign-in is unavailable; email sign-in still works).
6. **Monetisation** — one network, two switches; everything else stays hidden:
   - **Google AdSense (banners)** — create display units (Home / Game sidebar / Leaderboard), then
     set `VITE_ADSENSE_CLIENT` (`ca-pub-…`) and `VITE_ADSENSE_SLOT_HOME`, `VITE_ADSENSE_SLOT_GAME`,
     `VITE_ADSENSE_SLOT_LEADERBOARD`. Units collapse silently when unset. See `guides/ADSENSE_H5_GUIDE.md`.
   - **Google H5 Games Ads (rewarded)** — enables the **ArcCoins economy** (revives + wallet). Set
     `VITE_H5_ADS=ON` and `VITE_ADSENSE_CLIENT` with H5 Games Ads enabled. Any other value hides
     the economy. Rewards are server-capped (+5 coins, 30s cooldown, 40/day).
7. **FCM push** — add the Web Push VAPID key as `VITE_FIREBASE_VAPID_KEY` and paste your Firebase
   client config into `public/firebase-messaging-sw.js`.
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
                Notifications, Profile, Admin, Login, Signup, CompleteProfile, Contact, About, Privacy, Terms, NotFound
  services/     db.js (dual-mode data layer), drive.js, emailCodes.js, socket.js, sfx.js, fcm.js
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
- Firestore Emulator-smoke-tested the direct-message list and thread-open flow: the `members array-contains uid` inbox query succeeds for a member; the exact length-prefixed create-first flow opens a new thread and reopens it from the other member; stranger/unfiltered reads, spoofed senders, banned senders, overlength messages and post-unfriend writes are denied. Pac-Man mode/difficulty mapping, Stage 1/no-revive metadata, and read-only Legacy compatibility also pass.
- Server protocol smoke-tested: TTT win/turn validation, RPS rounds/reveals/match winner,
  match-room abuse filter, invite relay, leave handling — see `server/smoke.cjs`.
- Fair Copies viewer: streams bytes from Google Drive with a live progress bar + big
  percentage, then hands a same-origin **blob URL** to the embedded `pdfjs6` viewer
  (find tools, page nav, zoom, thumbnails). Drive CORS/key never leaks into the iframe.
- SHA-1 legacy passwords: on first successful SHA-1 verification (performed server-side by
  `POST /verify-password` on the Render service) the stored hash is transparently rewritten to
  SHA-256. Hash verification never touches Firestore from the client; Firebase Auth remains the
  credential authority for every sign-in.
