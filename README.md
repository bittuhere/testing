# Arcade Hub

A complete free online arcade — Flappy Bird, Pac-Man, Snake, Chrome Dino, Rock-Paper-Scissors,
Minecraft 26.4 (Eaglercraft, embedded), online multiplayer Tic-Tac-Toe and RPS with private room
codes, one-to-one private messaging between accepted friends, global leaderboards, profiles, friends
and private game-invite notifications, a members-only **Fair Copies** PDF library
(until April 2027), and a role-aware admin panel for viewers, admins and operators.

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

With no Firebase credentials the app runs in **Local Demo Mode** — demo data is stored in your browser
(localStorage). You can sign up, play, compete, and open Fair Copies' Drive browser. Usernames never
create privileged roles; the admin console requires an explicitly trusted role and is not unlocked by
a special demo username.

## Production deployment (GitHub Pages)

The `build/` folder is the static site artifact. This repository uses the GitHub Pages project-site
URL **https://bittuhere.github.io/testing/**. In repository Settings → Pages, select **GitHub Actions**
as the publishing source. The existing `deploy.yml` workflow builds and publishes this artifact; the
separate `verify.yml` workflow runs tests and builds only.

| Setting | Value |
| --- | --- |
| Pages URL | `https://bittuhere.github.io/testing/` |
| Build command | `npm run build` |
| Build output directory | `build` |
| Node.js | `24` (pinned in `.node-version`) |
| Production `VITE_SITE_URL` | `https://bittuhere.github.io/testing` (public) |

Vite uses relative asset paths, so the project-site `/testing/` prefix is preserved. The app uses
**HashRouter** (`/#/...`), so app routes stay under the site root and do not need a catch-all rewrite.
`public/404.html` is the custom missing-file page.

```bash
npm ci
npm run test:db
npm ci --prefix server
npm test --prefix server
npm run build     # emits ./build
npm run test:site # checks built metadata, legal copies, sitemap, icons and security.txt
```

`VITE_SITE_URL` sets the canonical/social metadata at build time. If the Pages URL changes, update the
workflow variable and static references in `public/robots.txt`, `public/sitemap.xml`,
`public/.well-known/security.txt`, `public/404.html`, Apps Script email links, Firebase and Render.
`VITE_SITE_URL` alone does not rewrite those files. See [HOSTING_CHECKLIST.md](HOSTING_CHECKLIST.md)
for the publishing and service-configuration checklist.

### Browser configuration is public; keep secrets server-side

Vite replaces every `VITE_*` value used by the app while building. Those values can be read from the
published JavaScript and network requests, even if entered into a dashboard field called “Secret.”
Set public build values in GitHub Actions repository variables when `deploy.yml` reads them from
`vars`; values compiled into the static site are visible, so treat them as public. Re-run the build
after changes. `VITE_SITE_URL` is pinned to the current project URL in both workflows; change it only
as part of a reviewed URL migration. Other public values are documented in `.env.example` and
`src/config.js`.

Firebase web-app settings, a referrer-restricted Google Drive browser API key, the Apps Script URL,
`VITE_SOCKET_URL`, AdSense IDs, and the VAPID public key are client configuration—not private
credentials. Restrict Google keys and enforce Firebase Auth/Firestore rules. **Never** put a Firebase
service-account key, `MAIL_SECRET`, operator bootstrap code, mail credentials, or any other private
server credential in a `VITE_*` variable or the static build. Keep those in the Render server's
private environment. If backend logic is moved to Cloudflare, use a Pages Function/Worker and read an
encrypted runtime binding there; the static browser app cannot read a secret safely. See
[HOSTING_CHECKLIST.md](HOSTING_CHECKLIST.md) before connecting a production branch.

### Checklist before going live:

1. **Firebase** — create a project, enable Email/Password + Google sign-in, and create Firestore.
   Paste the web-app config into `src/config.js` (or `.env` as `VITE_FIREBASE_*`).
2. **Firestore rules + indexes** — publish `firestore.rules` in Firestore → Rules and deploy the
   indexes in `firestore.indexes.json` with
   `firebase deploy --only firestore:indexes --project=PROJECT_ID`. Password hashes and private push
   records are server-only; browser clients cannot read or write `directChats` or its `messages`
   subcollections. Render verifies Firebase ID tokens and checks mutual friendship, membership and
   bans before chat history, writes, typing or presence. The server writes 15-day message expiries;
   the Admin cleanup sweep deletes expired records on Spark. Regular members read only their targeted
   private notices; viewer-and-higher roles can inspect admin history, admins may message members and
   viewers, and only operators can broadcast globally. Profile creation and role assignment are
   server-owned: usernames never grant privileges, and client writes cannot forge roles, bans,
   verification or online-presence fields. The first successful signup that submits the one-time
   server bootstrap code receives operator status even if ordinary profiles already exist. Server
   admin routes enforce the role hierarchy and protect the bootstrap claimant from demotion. The
   retired public-chat collection and unclassified Pac-Man
   board are unavailable. Pac-Man leaderboard writes must match one of eight mode/difficulty
   categories and declare a Stage 1, non-revived ranked run. Score metadata checks do not prove
   gameplay; browser-reported scores are not cheat-proof.
3. **Apps Script** — deploy `apps-script/Code.gs` as a Web App and set `VITE_APPS_SCRIPT_URL`.
4. **Drive API** — restrict the Fair Copies API key to your origin; the root folder is preset.
5. **Multiplayer, friend chat + push dispatcher** — deploy `server/` to Render and set
   `VITE_SOCKET_URL`. `FIREBASE_SERVICE_ACCOUNT_JSON` is required in production: the server verifies
   Firebase ID tokens and serves DM list/history/send, typing and friend presence over authenticated
   Socket.IO; without Admin credentials, Firebase-mode DMs/presence are deliberately unavailable.
   The same service account verifies legacy passwords (`POST /verify-password`) without exposing
   `secrets`, completes profiles through `/registration/complete`, and authorizes `/admin/*` routes
   from the current Firestore role. Each server boot generates a fresh 40-character one-time
   bootstrap code and prints it to Render logs while the claim is open; no code environment variable
   is needed, and the secret is never returned by an API or shipped to the browser. Use the optional
   signup field to claim the permanent operator role. SHA-1 migration is attempted only after Firebase
   Auth accepts the password; reset completion likewise requires a fresh password-provider session before syncing
   the SHA-256 digest. The server also sends opted-in FCM friend-message, operator-broadcast and
   game-invite pushes. Persistent per-player/global push caps add cooldown during bursts. The bounded DM write-behind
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
   Android notification `badge` uses the dedicated transparent monochrome `public/notification-badge-96.png`,
   not the full-colour favicon, and notifications include a contextual action where supported. The
   FCM worker is explicitly registered at the manifest/app base scope so foreground and background
   notifications use the same worker. Chrome's Android **Unsubscribe** control is browser-owned and
   cannot be removed or replaced by the site; the app action is separate. For app-name attribution,
   install the actual PWA from Chrome's **Install app** flow (a home-screen browser shortcut may still
   be labelled Chrome/domain), then allow Chrome to refresh the WebAPK after a manifest name/scope
   change. Confirm attribution and action layout on a real Android device; the website cannot force
   Chrome's notification UI. The Render Admin sweep is the persisted-data cleanup path on Spark:
   defaults cap a run at 100 message
   deletes and 50 preview updates (about 3,750 document reads, 2,500 deletes and 1,250 writes per day
   for one continuously running instance). These are per-server estimates; other app activity and
   restarts also consume the project's shared quotas. Do **not** enable Firestore TTL on Spark:
   TTL deletes require billing and are not included in the free quota. If billing is enabled later,
   TTL on `messages.expiresAt` is an optional asynchronous backup while Render is asleep. Socket
   history, pending writes and the bounded hot cache mask/prune expired contents either way.
8. **GitHub Pages project URL + rights review** — the intended URL is `https://bittuhere.github.io/testing/`.
   Add `bittuhere.github.io` to Firebase Authentication's authorized domains, set Render
   `ALLOWED_ORIGINS=https://bittuhere.github.io` (origin only), and set `CURRENT_URL` to
   `https://bittuhere.github.io/testing` (project-site base URL).
   Then check `HOSTING_CHECKLIST.md` and `THIRD_PARTY_NOTICES.md`. In particular, the bundled
   Minecraft/Eaglercraft client has no local license notice in this checkout; verify
   hosting/distribution rights before making it public.
9. **Remove after April 2027** — the Fair Copies page (`#/fair-copies`), `public/pdfjs6/`, and the
   Drive folder key. Everything is marked `TEMPORARY` in the source.

## License and third-party material

Original Arcade Hub work authored by `bittuhere` is covered by the custom
[proprietary personal-use-only license](LICENSE). It permits an individual to run a private copy for
personal, non-commercial use; redistribution, modification, public hosting, and commercial use need
prior written permission. The license applies only to original project materials—not third-party
games, assets, dependencies, trademarks, or hosted services. Review
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and preserve each component's own terms. This is a
custom proprietary license, not an open-source license; obtain legal advice for deployment or
redistribution questions.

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
  games/minecraft/index.html   Embedded Eaglercraft 26.4 shell (assets.epk + sounds.epk alongside)
  pdfjs6/                      Customized PDF.js v6 viewer (Apache-2.0) for Fair Copies
  firebase-messaging-sw.js     FCM background handler (paste your Firebase config!)
server/         Node.js + Socket.IO multiplayer backend for Render (see server/README.md)
apps-script/    Code.gs — email verification codes (GmailApp)
tools/          db-smoke.mjs — demo-mode data layer test (npm i --no-save jsdom first)
build/          production output (npm run build) — publish with GitHub Pages Actions
```

See [`guides/EAGLERCRAFT_26_4.md`](guides/EAGLERCRAFT_26_4.md) for the upstream audit, Eaglercraft's built-in Friends & Messages UI, and the optional secure native gateway's current compatibility boundary.

## Verification notes

- The verification workflow and this source patch do not deploy the site or import live accounts. Build artifacts are intentionally excluded from the source archive.
- Browser-smoke-tested in Local Demo Mode: friend-only direct messages exchange both ways between two accepted friends, non-friend DMs are blocked, legacy `/chat` redirects to Friends Chat, and retired local lobby cache is cleared. Pac-Man Start Game, category scoring, revive exclusion, leaderboard/profile actions, and custom/later-stage practice gates are also smoke-tested. Mobile checks at 390×844 confirm the 180×180 D-pad, a viewport-fitting profile modal, and a no-overflow direct-message layout.
- Firestore Emulator-smoke-tested the direct-message list and thread-open flow: the `members array-contains uid` inbox query succeeds for a member; the exact length-prefixed create-first flow opens a new thread and reopens it from the other member; stranger/unfiltered reads, spoofed senders, banned senders, overlength messages and post-unfriend writes are denied. Pac-Man mode/difficulty mapping, Stage 1/no-revive metadata, and rejection of unclassified historical scores also pass.
- Fresh-seed Firebase Emulator browser smoke passed: UI sign-in as both friends, new-thread creation, message exchange and reopen across account switches, expired-message hiding, profile-card links, 390×844 mobile navigation, no Pac-Man Legacy UI, and cloud-score handling for zero/new/lower/equal-best results.
- Role/security smoke passes: bootstrap-code gate and first-profile race, member/viewer/admin/operator rank limits, server-only role/ban mutations, viewer notification inspection, immutable notification creation/expiry age, legacy restore date/hash retention, and SHA-1 migration/reset sync.
- Server protocol smoke-tested: TTT win/turn validation, RPS rounds/reveals/match winner,
  match-room abuse filter, invite relay, leave handling — see `server/smoke.cjs`.
- Fair Copies viewer: counts actual bytes from Google Drive and shows downloaded-versus-total
  size; it uses an indeterminate bar when the browser or response cannot provide a real percentage.
  The loaded PDF is handed to the embedded `pdfjs6` viewer as a same-origin **blob URL** (find tools,
  page nav, zoom, thumbnails). Drive CORS/key never leaks into the iframe.
- SHA-1 legacy passwords: `POST /verify-password` verifies the legacy digest server-side but does
  not mutate it. Only after Firebase Auth accepts the same password does the client request the
  authenticated `POST /password/migrate` route to transactionally replace a matching SHA-1 digest
  with SHA-256. Password-reset completion similarly reauthenticates with the new password before
  syncing the digest. Client code never reads the `secrets` collection, and no plaintext recovery is
  attempted.
