Arcade Hub — production source update patch (not a full repository archive)

Base: GitHub main commit 9e791969e6aa17dbb05b849f599fd9bfbe16053f
https://github.com/bittuhere/testing/commit/9e791969e6aa17dbb05b849f599fd9bfbe16053f

Apply this patch at the repository root of a checkout of that commit, after
making a backup or commit. It replaces 71 existing files and adds
13 files. It does not delete files, include the full repository, or
contain generated build output. Do not extract this patch into `build/`.

Includes the earlier requested arcade and hosting work:
- Desktop games use the app's viewport-filling CSS focus view without native
  fullscreen/orientation APIs; mobile may request fullscreen and landscape.
- Root canonical, Open Graph/Twitter metadata, JSON-LD, sitemap/robots, PWA
  metadata/icons, themed 404 and security.txt.
- Custom proprietary personal-use-only terms for original Arcade Hub work:
  private, personal, non-commercial use only. Modification, redistribution,
  public hosting and commercial use require prior written permission.
  Third-party software, games, assets and services remain under their own terms.
- Package/lockfile metadata, public license copy, README, hosting checklist,
  and third-party notice scope are aligned with those custom terms. The
  copyright notice says “All rights reserved”; no upstream third-party license
  text is altered.
- Footer copyright year updates at runtime and includes “All rights reserved.”
  Source-license and third-party-notice links open a branded UTF-8 legal viewer
  in a safe new tab; it displays the canonical text files and offers downloads.
- Public author metadata, About credit, footer and legal attribution identify
  the project as `bittuhere` only. Technical legacy operator IDs are retained.
- Hosting docs target `https://bittuhere.github.io/` and explain that the root
  requires the `bittuhere.github.io` user-site repository or a custom domain
  mapped to the root. Project Pages use a repository-specific URL path;
  metadata alone cannot change the actual Pages URL or remove that path.
- GitHub Pages workflow runs database/server smokes, builds, validates public
  metadata, and includes hidden security files. Production backend rejects
  wildcard CORS and fails closed without valid Firebase Admin credentials.

Asset audit and optimization:
- The Open Graph artwork was visually reviewed and remains a 1200×630 JPEG;
  its size is now 181,028 bytes.
- 30 of 37 PNG/JPEG assets were reduced (27 PNGs are pixel-identical after
  lossless re-encoding). Seven PNGs whose lossless candidates were larger were
  left unchanged. Total raster footprint fell by 292,051 bytes (about 28%).
  All 39 raster files decoded successfully and all 83 SVGs parsed. The
  multi-resolution ICO, animated GIF, and vendor/PDF/game code were left intact.

Checks run after the current branding, license, footer, and legal-viewer edits:
- `npm run build`
- `npm run test:site`
- `npm run test:db`
- `npm test --prefix server`
- Browser smoke of dynamic copyright year, legal links opening new tabs, UTF-8
  license/notice rendering, and plain-text downloads.

The intended production URL is `https://bittuhere.github.io/`. To serve this
root, deploy from the `bittuhere.github.io` GitHub Pages user-site repository,
or use a custom domain explicitly mapped to the root. A project-site URL
includes its repository-specific path. Changing canonical/social metadata or
`VITE_SITE_URL` does not change the host's routing. Confirm repository Settings
→ Pages shows the exact target before launch. No GitHub push or live deployment
is included in this patch.

After applying, run:
  npm ci
  npm run test:db
  npm ci --prefix server
  npm test --prefix server
  npm run build
  npm run test:site

Read HOSTING_CHECKLIST.md and THIRD_PARTY_NOTICES.md for deployment setup,
account configuration, and rights checks. The custom license is not legal
advice; obtain professional review for enforcement or commercial permissions.
This patch does not configure GitHub, Firebase, Render, Google APIs, email
delivery, analytics consent, or advertising accounts for you.

Modified files:
- .env.example
- .github/workflows/deploy.yml
- README.md
- index.html
- package-lock.json
- package.json
- public/404.html
- public/favicon.ico
- public/manifest.webmanifest
- public/robots.txt
- public/sitemap.xml
- server/.env.example
- server/README.md
- server/index.js
- server/package-lock.json
- server/package.json
- src/components/Avatar.jsx
- src/components/GameArt.jsx
- src/components/Layout.jsx
- src/components/SEO.jsx
- src/config.js
- src/data/achievements.js
- src/data/games.js
- src/games/RPSOnline.jsx
- src/games/TicTacToeOnline.jsx
- src/index.css
- src/pages/About.jsx
- src/pages/Admin.jsx
- src/pages/Contact.jsx
- src/pages/DirectMessages.jsx
- src/pages/Friends.jsx
- src/pages/GamePlayer.jsx
- src/pages/Games.jsx
- src/pages/Home.jsx
- src/pages/Leaderboard.jsx
- src/pages/PlayerProfile.jsx
- src/pages/Privacy.jsx
- src/pages/Profile.jsx
- src/pages/Terms.jsx
- src/services/db.js
- tools/db-smoke.mjs
- tools/firestore-rules-smoke.mjs
- public/assets/auth-cabinet.jpg
- public/assets/hero-arcade.jpg
- public/apple-touch-icon.png
- public/favicon-180.png
- public/favicon-192.png
- public/favicon-256.png
- public/favicon-48.png
- public/favicon-512.png
- public/favicon-96.png
- public/icon-192.png
- public/icon-512-maskable.png
- public/icon-512.png
- public/assets/dino/bigCactus1.png
- public/assets/dino/bigCactus2.png
- public/assets/dino/bigCactus3.png
- public/assets/dino/bird1.png
- public/assets/dino/bird2.png
- public/assets/dino/cactus1.png
- public/assets/dino/cactus2.png
- public/assets/dino/cactus3.png
- public/assets/dino/cloud.png
- public/assets/dino/dino.png
- public/assets/dino/dinoDead.png
- public/assets/dino/dinoDuck1.png
- public/assets/dino/dinoDuck2.png
- public/assets/dino/dinoJump.png
- public/assets/dino/dinoRun1.png
- public/assets/dino/dinoRun2.png
- public/assets/dino/track.png

New files:
- HOSTING_CHECKLIST.md
- LICENSE
- THIRD_PARTY_NOTICES.md
- public/.nojekyll
- public/.well-known/security.txt
- public/LICENSE.txt
- public/THIRD_PARTY_NOTICES.txt
- public/assets/og-arcade-hub.jpg
- server/tests/production-config-smoke.cjs
- src/components/CustomSelect.jsx
- src/utils/immersive.js
- tools/site-smoke.mjs
- public/legal-document.html
