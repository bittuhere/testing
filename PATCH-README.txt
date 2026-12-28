Arcade Hub — GitHub Pages project-site continuity update
======================================================

Base repository: bittuhere/testing
Base commit: df68037930c575679392599ac81ae765d7477fd9
Current site: https://bittuhere.github.io/testing/

This update aligns the application, CI verification, metadata, static links, and
hosting instructions with the existing GitHub Pages project site. It keeps
`.github/workflows/deploy.yml` active as the publisher. It does not remove that
workflow, perform a Cloudflare cutover, or push, merge, or deploy anything.

What changed
------------
- Use `https://bittuhere.github.io/testing` consistently for the Vite default,
  build metadata, CI verification, and Pages deployment.
- Keep relative asset paths for the `/testing/` project-site path and resolve
  password-reset, account-repair, and push deep links against that base.
- Make the site smoke test assert that GitHub Pages deployment remains active
  and that the CI-only verify workflow does not deploy.
- Upgrade CI checkout/setup-node references to v7; keep the Pages deployment
  actions on configure-pages v6, upload-pages-artifact v5, and deploy-pages v5.
- Preserve `.well-known/security.txt` in the uploaded Pages artifact and make
  top-level/Pac-Man 404 paths work under the project-site prefix.
- Update static metadata, bundled host documentation, demo PDF references, and
  hosting/privacy/AdSense guidance to match GitHub Pages and Render.

Validation completed locally
----------------------------
- `npm ci`
- `VITE_SITE_URL=https://bittuhere.github.io/testing npm run build`
- `VITE_SITE_URL=https://bittuhere.github.io/testing npm run test:site`
- `npm run test:db`, `npm run test:room-liveness`, `npm run test:chat-markdown`,
  and `npm run test:shared-data-cache`
- `npm test --prefix server`
- Workflow YAML parsing and `git diff --check`

The latest public GitHub run reached the smoke-test step; checkout and the build
passed. The smoke test then failed because it still asserted that
`.github/workflows/deploy.yml` must not exist. That assertion contradicted the
active Pages workflow. I reproduced that exact failure from the cloned repo and
updated the smoke test and project-site settings. A new remote Actions run was
not dispatched, so only the local build and tests have been verified here.

Cloudflare migration remains a separate later change. GitHub Pages stays the
active host until the Cloudflare preview/configuration has been checked and a
separate cutover is approved.
