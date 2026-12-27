# Arcade Hub — pre-hosting checklist

Target production origin: **https://bittuhere.github.io/**

This source has a GitHub Pages deployment workflow, but a successful build is not the same as a production launch. Items marked **must confirm** require account/service configuration or a human rights/privacy decision that cannot be completed from source alone.

## Prepared in the source

- [x] Canonical URL, Open Graph/Twitter metadata, JSON-LD, and a 1200×630 social-preview image.
- [x] `robots.txt`, a sitemap for the HashRouter landing page, PWA manifest/icons, and a themed 404 page.
- [x] `/.well-known/security.txt` contact details.
- [x] Custom proprietary, personal-use-only license for original project work plus a third-party notice inventory. The license grants no rights to third-party material and is not an open-source license.
- [x] GitHub Pages workflow runs database/server smoke suites, builds production output, and validates the deployed metadata/assets before deploy.
- [x] Multiplayer server defaults to the production origin plus local development origins, rather than wildcard CORS; production requires Firebase Admin credentials.

## Must confirm before publishing

### 1. Make the requested URL real

GitHub Pages serves a user/organization site at the origin root only when the source is published from the specially named `bittuhere.github.io` user-site repository, or from a repository mapped to a custom domain configured to serve the site at its root. A project-site deployment always uses a repository-specific URL path. Changing `VITE_SITE_URL`, canonical/social metadata, or the sitemap does not change GitHub Pages' actual deployment URL or remove a path. Configure Pages and verify its displayed URL is exactly `https://bittuhere.github.io/` before launch.

This source is configured for the root target. Keep the canonical, Open Graph, JSON-LD, 404 image, robots, sitemap, and Render `CURRENT_URL` aligned with that root. If Pages does not show the exact target, fix the repository or domain mapping first; metadata changes alone cannot make the site resolve at the root.

### 2. GitHub Pages and deployment

- Select **GitHub Actions** as the Pages build source and confirm the repository's Pages URL is the intended root URL.
- Enable **Enforce HTTPS** in Pages settings and test HTTP-to-HTTPS behavior.
- Review `.github/workflows/deploy.yml` permissions and Actions secrets/variables. Client-side `VITE_*` values are embedded in downloaded JavaScript and are public; never put service-account keys, `MAIL_SECRET`, the one-time operator bootstrap code, or other server secrets in a `VITE_*` variable.
- Check the deployed `/robots.txt`, `/sitemap.xml`, `/manifest.webmanifest`, `/firebase-messaging-sw.js`, `/notification-badge-96.png`, `/favicon.ico`, `/LICENSE.txt`, `/THIRD_PARTY_NOTICES.txt`, `/404.html`, `/assets/og-arcade-hub.jpg`, and `/.well-known/security.txt` paths.
- Test the share card using the destination platform's preview/debugger after the image is deployed; social crawlers may cache previews.

### 3. Firebase, Google APIs, and multiplayer backend

- In Firebase Authentication, enable only the intended providers and add `bittuhere.github.io` to authorized domains. Test Google OAuth, email verification, password reset, and return links on the live HTTPS origin.
- Publish the reviewed `firestore.rules` and required indexes. Run the Firestore Rules Emulator smoke test before production. Verify the production project, budgets/quotas, backups/exports, and operator bootstrap process.
- Restrict Google API keys by API and HTTP referrer. In particular, allow the production HTTPS origin for the Drive API key; do not treat a browser API key as a secret or leave it unrestricted.
- For the Render server, set `NODE_ENV=production`, `ALLOWED_ORIGINS=https://bittuhere.github.io`, and a valid `FIREBASE_SERVICE_ACCOUNT_JSON`. The server generates a fresh 40-character one-time operator bootstrap code on startup and prints it to Render logs while the claim remains open; do not configure or expose a client-side code. Use the optional signup field to claim the permanent operator role. Set `CURRENT_URL=https://bittuhere.github.io` and the required Apps Script/mail environment values if email actions are enabled. Do not deploy the server in its unauthenticated development mode.
- Confirm Render's health endpoint and test game rooms, authenticated friend messaging, push opt-in, bans, and account actions from the live site. Remove any testing origins from production allowlists.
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

## Hosting limitation

GitHub Pages is static hosting; it does not provide arbitrary response-header configuration through a repository `_headers` file. Do not add a restrictive CSP as a meta tag without testing: this app depends on Firebase, Google APIs/Fonts, FormSubmit, a Socket.IO backend, and embedded game content. If you need custom CSP/HSTS or other security headers, use a host/CDN that can set and test response headers, or confirm the platform's actual defaults.
