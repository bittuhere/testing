# Arcade Hub — pre-hosting checklist

Target production origin: **https://bittuhere.pages.dev/**

A successful build is not a production launch. Items marked **must confirm** require account/service configuration or a human rights/privacy decision that cannot be completed from source alone. No site or backend has been deployed as part of this source patch.

## Prepared in the source

- [x] Root-hosted Vite build with relative asset paths, Cloudflare Pages output directory `build/`, Node 24 pin, and a production Pages origin default.
- [x] Canonical URL, Open Graph/Twitter metadata, JSON-LD, and a 1200×630 social-preview image target the configured build origin.
- [x] `robots.txt`, a HashRouter-root sitemap, PWA manifest/icons, a themed 404 page, and `/.well-known/security.txt`.
- [x] Custom proprietary, personal-use-only license for original project work plus a third-party notice inventory. The license grants no rights to third-party material and is not an open-source license.
- [x] `.github/workflows/verify.yml` runs smoke tests and a production build only; it does not deploy. Cloudflare Pages Git integration performs deployment after a project is connected and configured.
- [x] Multiplayer server defaults to the production Pages origin plus local development origins, rather than wildcard CORS; production requires Firebase Admin credentials.

## Must confirm before publishing

### 1. Cloudflare Pages project and origin

- Create/connect a Cloudflare Pages project for this repository. Use project name **`bittuhere`** if the intended production hostname should be `https://bittuhere.pages.dev/`.
- Configure the repository root as the root directory, `npm run build` as the build command, and **`build`** as the output directory. Vite is explicitly configured for `build/`; Cloudflare's generic Vite preset may suggest `dist/`, which is not correct for this project.
- Use Node.js `24` (`.node-version` pins it). Set the production build variable `VITE_SITE_URL=https://bittuhere.pages.dev` (no trailing slash is preferred). This is a **public** value. The source defaults to the same origin if it is omitted.
- Connect the production branch only when ready: Cloudflare Pages Git integration builds/deploys on pushes to that branch, with separate preview builds for other branches. The GitHub Actions workflow in this source is CI-only and will not publish.
- The client uses **HashRouter**: app URLs keep routes after `/#/`, so no catch-all `_redirects` rule is needed. `public/404.html` supplies the missing-file page. Confirm the deployed `/`, `/404.html`, `/robots.txt`, `/sitemap.xml`, `/manifest.webmanifest`, `/firebase-messaging-sw.js`, `/notification-badge-96.png`, `/favicon.ico`, `/LICENSE.txt`, `/THIRD_PARTY_NOTICES.txt`, `/assets/og-arcade-hub.jpg`, and `/.well-known/security.txt` paths.
- Test the deployed share card using the destination platform's preview/debugger after the image is live; social crawlers may cache previews.
- If changing to a custom domain later, update the plain-text/static origin references in `public/robots.txt`, `public/sitemap.xml`, `public/.well-known/security.txt`, `public/404.html`, Apps Script email links, Firebase authorized domains, and Render `ALLOWED_ORIGINS`/`CURRENT_URL`; `VITE_SITE_URL` alone does not rewrite those files.

### 2. Build variables are not private secrets

Vite compiles values used through `import.meta.env.VITE_*` into browser files. Users can inspect those values in the downloaded JavaScript and network requests; storing a value as encrypted in a build dashboard does **not** make it safe if the build embeds it. Put only public client configuration in `VITE_*` variables. Configure values in Cloudflare Pages **Settings → Variables and Secrets** for the relevant Production/Preview build environment and run a new build after changing them.

- Browser Firebase web-app configuration, a referrer-restricted Google Drive API key, the Apps Script URL, `VITE_SOCKET_URL`, AdSense IDs, and the VAPID public key are client configuration, not private credentials. Restrict browser API keys and rely on Firebase Auth/Firestore Rules and backend authorization.
- Never put a Firebase service-account JSON/key, `MAIL_SECRET`, Apps Script mail credentials, operator bootstrap code, or any other server credential in `VITE_*`, client source, a public `.env`, or the static build.
- Keep existing backend secrets in the Render service's private environment (including `FIREBASE_SERVICE_ACCOUNT_JSON` and mail secrets). If moving backend logic to Cloudflare, implement a Pages Function/Worker, put encrypted runtime secrets in its bindings, and read them only in that server-side code. A static HTML/JS asset has no protected runtime environment and must never receive the raw secret.
- The bootstrap code is generated on the server and printed to its private service logs while the claim is open. Do not configure a client-side bootstrap-code variable.

### 3. Firebase, Google APIs, and multiplayer backend

- In Firebase Authentication, enable only the intended providers and add `bittuhere.pages.dev` to authorized domains. Test Google OAuth, email verification, password reset, and return links on the live HTTPS origin.
- Publish the reviewed `firestore.rules` and required indexes. Run the Firestore Rules Emulator smoke test before production. Verify the Firebase project, budgets/quotas, backups/exports, and operator bootstrap process.
- Restrict Google API keys by API and HTTP referrer. In particular, allow `https://bittuhere.pages.dev/*` for the Drive API key; do not treat a browser API key as a secret or leave it unrestricted.
- For the Render server, set `NODE_ENV=production`, `ALLOWED_ORIGINS=https://bittuhere.pages.dev`, `CURRENT_URL=https://bittuhere.pages.dev`, and a valid `FIREBASE_SERVICE_ACCOUNT_JSON`. Set the required Apps Script/mail environment values if email actions are enabled. The server generates a fresh 40-character one-time operator bootstrap code on startup and prints it to Render logs while the claim remains open; do not configure or expose a client-side code. Use the optional signup field to claim the permanent operator role. Do not run the server in its unauthenticated development mode.
- Confirm Render's health endpoint and test game rooms, authenticated friend messaging, push opt-in, bans, and account actions from the live site. Remove testing origins from production allowlists.
- If enabling web push, configure the production VAPID key and Firebase messaging service-worker origin; test permission-denied and unsupported browsers. On a real Android Chrome device, install via **Install app** (not only a browser shortcut), verify the installed app and notification attribution use “Arcade Hub,” and test the contextual action/deep link. Chrome may show its own one-tap **Unsubscribe** control; this is browser-owned and cannot be removed by the site. After changing manifest identity/name, let Chrome refresh the installed WebAPK or reinstall it before checking the label.

### 4. Rights, license, privacy, and monetization

- Read [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). The bundled Minecraft/Eaglercraft client has no license file in this checkout; **confirm the right to host and distribute it before public launch**, or remove it. Review game names, logos, art, fonts, and audio as well.
- [`LICENSE`](LICENSE) is a custom proprietary, personal-use-only license for original project work. It grants users permission only to run a private copy for personal, noncommercial use; modification, redistribution, public hosting, and commercial use require prior written permission. It does not override third-party licenses and is not legal advice; consider counsel for licensing and enforcement questions. The optional advertising integrations describe the copyright holder's possible use; users still need written permission for commercial reuse.
- Review the Privacy Policy, Terms, Contact page, and actual data flows (Firebase, Google Analytics if enabled, FormSubmit, push notifications, third-party game content, and ads). Confirm retention, deletion, consent, and age-related obligations for the audiences and countries you serve. These pages are not legal advice.
- `public/ads.txt` is a placeholder with no authorized seller entry. Keep ads disabled until approved, real publisher/slot IDs are configured, the correct `ads.txt` entry is published, and required consent/disclosures are ready.
- Confirm the public contact/security email is monitored and establish a process for account/data deletion and security reports.

### 5. Test the deployed build

- Sign up, sign in, verify email, reset password, sign out, and try the account flow in a clean browser and on mobile.
- Test all games, leaderboard categories, DM scroll behavior, multiplayer rooms, direct messages, notification clicks, and the 404 route on the production origin.
- Confirm social preview title/description/image, PWA install prompt/icons, keyboard and screen-reader basics, reduced-motion behavior, and no mixed-content or console errors.
- Monitor Firebase/Render quotas, API use, error logs, and backups after launch. Keep a rollback build and rotate secrets after any accidental exposure.

## Response headers

Cloudflare Pages can serve a `public/_headers` file, but this source does not add custom response headers. If you add CSP, HSTS, or other policies, test them against Firebase, Google APIs/Fonts, FormSubmit, the Socket.IO backend, and embedded game content before enabling them in production. A restrictive CSP can break these integrations.
