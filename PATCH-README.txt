Arcade Hub production source patch
==================================

Base repository: bittuhere/testing
Base commit: 6f5234ee39345dae32cfb7fb264b2d3ca1ac62c1
Base URL: https://github.com/bittuhere/testing/commit/6f5234ee39345dae32cfb7fb264b2d3ca1ac62c1

This source update adds or updates 41 files at the repository root. It does not
delete files and contains no dependency directories, build output, local
credentials, or environment files other than the checked-in examples. Either
extract Arcade-Hub-production-source-patch.zip at the repository root or apply
Arcade-Hub-production-source.patch with `git apply`, starting from the recorded
base commit. The ZIP's PATCH-README.txt replaces the note already in that base.

Included work
-------------
- Direct-message delivery receipts: all new messages begin sent-only; ticks
  advance only after the recipient's authenticated app socket, foreground app,
  or service worker acknowledges the specific message. FCM send acceptance is
  not treated as delivery. A short-lived receipt capability is included only
  with eligible push payloads; Firestore stores its hash. Added receipt-path
  tests for both socket and push-enabled messages.
- Message timestamps open with desktop right-click or mobile press-and-hold.
  Read/delivered ticks require a recipient receipt, and the timestamp-only read
  fallback avoids treating same-millisecond later messages as read.
- Third-party notices now render at the in-app `/third-party-notices` route;
  license and footer links stay inside the app, with a plain-text download.
- Operator authorization is profile-role based only; usernames do not grant
  privileges. The server generates a fresh 40-character one-time bootstrap
  code and prints it to Render logs while the claim is open. A successful
  claimant is protected from role demotion and deletion; the code is never
  exposed by a client API or stored in a user profile. No `OPERATOR_CODE`
  environment variable is used.
- Signup, Google profile completion, admin guidance, deployment docs, and smoke
  assertions reflect the one-time bootstrap flow and username-neutral roles.
- Retains the earlier PWA/FCM badge, scoped worker and contextual actions,
  normalized DM push excerpts and per-friend push mutes, durable read cursors,
  notification editing protections, room-liveness fix, and Node 24 Pages
  workflow.

Validation completed in the sandbox (no production deployment performed)
------------------------------------------------------------------------
- `npm run build`
- `npm run test:site`
- `npm run test:db`
- `npm run test:room-liveness`
- `npm test` in `server/` (admin/bootstrap, DM queue/receipts, retention,
  password-hash, production-config, and push-feature suites)
- Firestore Rules Emulator:
  `npx --yes firebase-tools@13.35.1 emulators:exec --only firestore --project demo-arcade-hub-security "npm run test:firestore-rules"`
- JavaScript syntax checks for changed server and smoke-test files.
- Patch whitespace check and `git apply --check` against the recorded base.
- ZIP contents, base application, and SHA-256 sidecars verified.

The Firestore emulator prints `PERMISSION_DENIED` diagnostics for deliberate
negative tests; the rules suite passes. The sandbox used Node 20.20.2. `npm ci`
warned that resolved Firebase packages declare Node >=24.12.0, while the build
and tests above passed under the sandbox version. The Pages workflow targets
Node 24. npm reported dependency audit advisories (root: 8, including 1
critical; server: 14, including 1 critical); no unrelated dependency upgrades
were applied. Emulator/build results do not certify live Firebase, Render,
FCM/VAPID, or a production deployment.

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
server/tests/push-features-smoke.cjs
src/App.jsx
src/components/Layout.jsx
src/config.js
src/index.css
src/pages/About.jsx
src/pages/Admin.jsx
src/pages/CompleteProfile.jsx
src/pages/DirectMessages.jsx
src/pages/License.jsx
src/pages/Notifications.jsx
src/pages/Signup.jsx
src/pages/ThirdPartyNotices.jsx
src/services/db.js
src/services/fcm.js
src/services/push.js
src/services/room-liveness.js
tools/db-smoke.mjs
tools/firestore-rules-smoke.mjs
tools/room-liveness-smoke.mjs
tools/site-smoke.mjs

Release note
------------
Do not deploy as part of applying this patch. Release the client, server, and
Firestore rules together after reviewing the changes and confirming production
configuration. Render log output, signup and FCM behavior still need live
service validation; no live service was contacted for this patch verification.
