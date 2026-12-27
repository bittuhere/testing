Arcade Hub production source patch
==================================

Base repository: bittuhere/testing
Base commit: 6f5234ee39345dae32cfb7fb264b2d3ca1ac62c1
Base URL: https://github.com/bittuhere/testing/commit/6f5234ee39345dae32cfb7fb264b2d3ca1ac62c1

This is a source update patch, not a full repository archive. It updates or adds
34 files at the repository root. It contains no dependency directories, build
output, local environment files, or credentials. It does not delete files.

Apply it only to a clean checkout of the base commit after making a backup or
commit. Either extract Arcade-Hub-production-source-patch.zip at the repository
root, or apply Arcade-Hub-production-source.patch with `git apply`. The ZIP's
PATCH-README.txt replaces the older patch note already present in the base.

Included work
-------------
- Android/PWA push improvements: dedicated transparent 96x96 monochrome badge,
  app-base-scope FCM worker registration, full installed-app label, contextual
  notification actions/deep links, docs, and static smoke assertions.
- Private-message push excerpts: whitespace/control normalization and Unicode-
  safe truncation of the already-filtered message; per-friend DM push mute
  settings with authenticated server routes and server-only Firestore storage.
  Muting suppresses only direct-message pushes, not operator notices or invites.
- Direct-message read receipts: durable per-member cursors, unread inbox state,
  “Seen” status, and coverage that verifies out-of-order reads do not regress
  the cursor.
- Admin notification history/content editing: excludes invites and preserves
  creation time, display ordering, delivery-age/expiry data, and read receipts;
  Firestore rules and server-side role checks enforce the edit boundary.
- Room-liveness request reuse so rerenders do not strand active room checks;
  the smoke test is also added to the Pages workflow.
- In-app `/license` route using the canonical public license text.

Validation completed (no production deployment performed)
---------------------------------------------------------
- `npm run build`
- `npm run test:site`
- `npm run test:db`
- `npm run test:room-liveness`
- `npm test --prefix server`
- Firestore rules smoke via Firebase Emulator:
  `npx --yes firebase-tools@13.35.1 emulators:exec --only firestore --project demo-arcade-hub-security 'npm run test:firestore-rules'`
- JavaScript syntax checks for changed server, worker, and smoke-test files;
  package JSON and workflow YAML parsing.
- `git diff --check` against the base commit.

Release notes
-------------
- Do not deploy as part of applying this patch. The client, server, and
  Firestore rules should be released together; deploy the updated Firestore
  rules and server before enabling the new client controls.
- Emulator and smoke results do not certify live Firebase, Render, FCM/VAPID,
  Android WebAPK presentation, or production deployment configuration.
- Dependency installation on the sandbox's default Node 20.20.2 emitted engine
  warnings because resolved Firebase packages declare Node >=24.12.0. Build and
  smoke suites were also run under Node 24.12.0, and the Pages workflow now
  targets Node 24 to match the declared engine requirement.
- `npm ci` reported dependency audit advisories (root: 8, including 1 critical;
  server: 14, including 1 critical). No automatic dependency upgrades were
  applied because that would change unrelated dependency versions.

Files included
--------------
.github/workflows/deploy.yml
HOSTING_CHECKLIST.md
PATCH-README.txt
README.md
firestore.rules
package.json
public/firebase-messaging-sw.js
public/manifest.webmanifest
public/notification-badge-96.png
public/notification-badge.svg
server/README.md
server/admin-control.js
server/chat-filter.js
server/direct-messages.js
server/index.js
server/package.json
server/push-preferences.js
server/tests/admin-control-smoke.cjs
server/tests/dm-queue-smoke.cjs
server/tests/push-features-smoke.cjs
src/App.jsx
src/components/Layout.jsx
src/index.css
src/pages/Admin.jsx
src/pages/DirectMessages.jsx
src/pages/License.jsx
src/pages/Notifications.jsx
src/services/db.js
src/services/fcm.js
src/services/room-liveness.js
tools/db-smoke.mjs
tools/firestore-rules-smoke.mjs
tools/room-liveness-smoke.mjs
tools/site-smoke.mjs
