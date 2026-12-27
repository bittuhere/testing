Arcade Hub source update
========================

Base repository: bittuhere/testing
Base commit: 6f5234ee39345dae32cfb7fb264b2d3ca1ac62c1
Base URL: https://github.com/bittuhere/testing/commit/6f5234ee39345dae32cfb7fb264b2d3ca1ac62c1

This cumulative update changes 74 files (58 modified, 15 added, 1 deleted).
Apply `Arcade-Hub-production-source.patch` with `git apply` from the recorded
base. The ZIP is a source overlay and includes this README plus a packaging-only
`DELETE-FILES.txt`; when extracting it, remove each path listed there. The patch
itself applies the deletion automatically. SHA-256 values are in the `.sha256`
sidecars.

Included work
-------------
- Direct-message UX and safety: local date separators, 12-hour timestamps,
  private-chat system pill, safe Markdown, quoted replies and outgoing-only
  message info/actions, delivery/read receipts based on recipient acknowledgments,
  push-mute distinctions, composer expansion/formatting, and mobile gestures.
- Shared in-memory profile cache capped at 7 MiB/six seconds with request
  coalescing, LRU eviction, isolated values, and recursive private-field exclusion.
- Role presentation: viewer/admin/operator badges use opaque, solid fills. Game
  panel leaderboard previews hydrate current profile roles and use that hydrated
  role, so a stale OPERATOR score snapshot cannot mask a current ADMIN role.
- Fair Copies: measured streamed bytes and current total are shown in the header
  and loading state; a real percentage is shown only when byte progress and a
  total are available. Unknown progress is indeterminate, randomized progress is
  removed, and saving the loaded PDF is enabled after the measured transfer ends.
- Cloudflare Pages static hosting: root-relative output compatibility, `build/`
  output directory, Node 24 pin, `bittuhere.pages.dev` canonical/social metadata,
  sitemap/robots/security links, Pages backend CORS/email defaults, and setup
  instructions. The old GitHub Pages deploy workflow is replaced by CI-only
  verification; this patch does not publish or deploy anything. CI pins the public
  `VITE_SITE_URL` at job scope so the build and smoke test use the same origin.
- Bundled Pac-Man docs/comments now describe the game as part of Arcade Hub,
  remove the former standalone GitHub Pages hosting assumptions, and explain
  same-origin storage/header limits. PDF.js MIME guidance is host-neutral; the
  branded sample PDF now displays the current `bittuhere.pages.dev` origin.
- Hosting/security guidance explains that all `VITE_*` values used by the build
  are visible in the downloaded browser code. Public client config belongs in
  those variables; Firebase service-account keys, mail credentials, and operator
  bootstrap codes belong only in a backend/private runtime.
- Earlier related source changes remain included: server-enforced operator
  bootstrap and authorization, push preferences, Firestore rules, license and
  third-party notice routes, PWA push handling, and smoke coverage.

Validation completed locally; no production deployment was performed
---------------------------------------------------------------------
- CI-equivalent public-origin build/smoke with `VITE_SITE_URL=https://bittuhere.pages.dev`
  set for both `npm run build` and `npm run test:site`.
- Root smoke suites: `npm run test:db`, `npm run test:room-liveness`,
  `npm run test:chat-markdown`, and `npm run test:shared-data-cache`.
- `npm test` in `server/` (admin/bootstrap, DM queue/retention, password hashes,
  production config, and push features).
- Playwright PDF transfer browser check with a mocked 3 MB stream: measured 1/3 MB
  and 2/3 MB updates, 33%/66%, exact completion, enabled save, and unknown-total
  indeterminate progress with no invented numeric percentage.
- Playwright static-host check: built root page and relative bundles loaded,
  Pages canonical/social metadata and HashRouter root behavior were correct,
  viewer/admin/operator fills were opaque, and required static/hidden files were
  served from the build output.
- The patch applied cleanly to the recorded base; the applied tree matched the
  source overlay byte-for-byte. The ZIP overlay, deletion manifest, whitespace,
  and SHA-256 sidecars passed verification.

The Firestore Rules Emulator suite remains unverified. A previous attempt could
not start the emulator with the sandbox's available Java runtime and installed
Firebase CLI; no successful emulator run is recorded and no Java-version claim
is made here. This local validation does not verify a live Cloudflare Pages
project, Firebase account, Render service, VAPID/FCM setup, or production
deployment.

Files included
--------------
.env.example
.github/workflows/deploy.yml (deleted)
.github/workflows/verify.yml
.node-version
HOSTING_CHECKLIST.md
LICENSE
PATCH-README.txt
README.md
THIRD_PARTY_NOTICES.md
apps-script/Code.gs
firestore.rules
guides/ADSENSE_H5_GUIDE.md
index.html
package-lock.json
package.json
public/.well-known/security.txt
public/404.html
public/LICENSE.txt
public/THIRD_PARTY_NOTICES.txt
public/firebase-messaging-sw.js
public/games/pacman/404.html
public/games/pacman/README.md
public/games/pacman/SECURITY.md
public/games/pacman/index.html
public/games/pacman/src/main.js
public/games/pacman/style.css
public/manifest.webmanifest
public/notification-badge-96.png
public/notification-badge.svg
public/pdfjs6/README-ARCADE.md
public/pdfjs6/web/arcade-demo.pdf
public/robots.txt
public/sitemap.xml
server/.env.example
server/README.md
server/admin-control.js
server/chat-filter.js
server/direct-messages.js
server/index.js
server/package.json
server/push-preferences.js
server/tests/admin-control-smoke.cjs
server/tests/dm-queue-smoke.cjs
server/tests/production-config-smoke.cjs
server/tests/push-features-smoke.cjs
src/App.jsx
src/components/ChatMarkdown.jsx
src/components/Layout.jsx
src/components/PdfViewer.jsx
src/config.js
src/index.css
src/pages/About.jsx
src/pages/Admin.jsx
src/pages/CompleteProfile.jsx
src/pages/DirectMessages.jsx
src/pages/GamePlayer.jsx
src/pages/License.jsx
src/pages/Notifications.jsx
src/pages/Privacy.jsx
src/pages/Signup.jsx
src/pages/ThirdPartyNotices.jsx
src/services/db.js
src/services/fcm.js
src/services/push.js
src/services/room-liveness.js
src/services/shared-data-cache.js
src/utils/chat-markdown.js
tools/chat-markdown-smoke.mjs
tools/db-smoke.mjs
tools/firestore-rules-smoke.mjs
tools/room-liveness-smoke.mjs
tools/shared-data-cache-smoke.mjs
tools/site-smoke.mjs
vite.config.js
