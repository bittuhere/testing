Arcade Hub — source update patch (not a full repository archive)

Base: GitHub main commit 9e791969e6aa17dbb05b849f599fd9bfbe16053f
https://github.com/bittuhere/testing/commit/9e791969e6aa17dbb05b849f599fd9bfbe16053f

Apply at the root of a checkout of that commit (or a later version where these
same files have not changed). Extract and allow the listed files to overwrite.
This patch never deletes files. It updates 21 existing files and adds
2 new files. All unchanged GitHub files remain untouched.

Behavior changes:
- Desktop Dino/Minecraft use the app's CSS full-screen focus view; no browser
  orientation lock or native fullscreen API is requested.
- Mobile Dino/Minecraft request native fullscreen, then landscape lock.
- Direct messages use native scroll chaining; member badges and fabricated game
  card play counts are removed.

Then run:
  npm ci
  npm run build
  npm run test:db

The full source tree is available in the workspace project folder. Build output
is reproducible with npm run build and is intentionally not included here.

Modified files:
- package.json
- src/components/Avatar.jsx
- src/components/GameArt.jsx
- src/data/achievements.js
- src/data/games.js
- src/games/RPSOnline.jsx
- src/games/TicTacToeOnline.jsx
- src/index.css
- src/pages/Admin.jsx
- src/pages/Contact.jsx
- src/pages/DirectMessages.jsx
- src/pages/Friends.jsx
- src/pages/GamePlayer.jsx
- src/pages/Games.jsx
- src/pages/Home.jsx
- src/pages/Leaderboard.jsx
- src/pages/PlayerProfile.jsx
- src/pages/Profile.jsx
- src/services/db.js
- tools/db-smoke.mjs
- tools/firestore-rules-smoke.mjs

New files:
- src/components/CustomSelect.jsx
- src/utils/immersive.js
