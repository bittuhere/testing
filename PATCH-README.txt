Arcade Hub — GitHub Pages project-site continuity update
======================================================

Base repository: bittuhere/testing
Base commit: d8e41e6cc96bf4bdcfc7d57f3325bf723fe1a3d2
Current site: https://bittuhere.github.io/testing/

This source update preserves GitHub Pages as the active host, makes the build,
metadata, static references, and hosting instructions use the confirmed project
URL, and keeps `.github/workflows/deploy.yml` as the publisher. It does not
remove or replace that workflow and does not deploy, push, or merge anything.

Included work
-------------
- Pin `VITE_SITE_URL` to `https://bittuhere.github.io/testing` in the Vite
  default and both GitHub workflows; retain the relative-asset build for the
  `/testing/` project path.
- Update static SEO/security/sitemap/robots/email references and the bundled
  demo PDF to the current hostname and project path.
- Resolve Vite's relative base correctly for password-reset, account-repair, and
  push deep links so they retain the `/testing/` prefix.
- Keep the GitHub Pages deploy workflow active and assert that in the site smoke
  test; make the CI-only verify workflow test the same URL.
- Make top-level 404 navigation explicitly target `/testing/`; keep the bundled
  Pac-Man 404 links and assets relative to its project-site directory.
- Refresh hosting, server, privacy, and AdSense instructions for the current
  GitHub Pages/Render arrangement.

Validation run locally
----------------------
- `VITE_SITE_URL=https://bittuhere.github.io/testing npm run build`
- `VITE_SITE_URL=https://bittuhere.github.io/testing npm run test:site`
- `npm run test:db`, `npm run test:room-liveness`, `npm run test:chat-markdown`,
  and `npm run test:shared-data-cache`
- `npm test --prefix server`

The build used the sandbox's Node 20.20.0 runtime and the installed Vite
8.4.6 package. GitHub Actions remains pinned to Node 24. This local validation
does not verify the live GitHub Pages deployment, GitHub repository settings,
Firebase/Render runtime variables, or a Cloudflare migration.

Cloudflare migration is intentionally separate from this update. The requested
plan is a sequential cutover: keep GitHub Pages active until a later Cloudflare
migration PR is merged. A separate follow-up patch is prepared for that later
cutover; apply it only after this continuity update is merged and the Cloudflare
preview/configuration is verified. No Cloudflare account or live site has been
verified from this workspace.
