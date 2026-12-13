Arcade Hub — source update patch (not a full repository archive)

Base: GitHub main commit 9e791969e6aa17dbb05b849f599fd9bfbe16053f
https://github.com/bittuhere/testing/commit/9e791969e6aa17dbb05b849f599fd9bfbe16053f

Apply at the root of a checkout of that commit (or a later version where these
same files have not changed). Extract and allow the listed files to overwrite.
This patch never deletes files. It updates 21 existing files and adds
2 new files. All unchanged GitHub files remain untouched.

Then run:
  npm ci
  npm run build
  npm run test:db

Dino and Minecraft request fullscreen plus a landscape lock only on mobile.
Desktop gameplay stays embedded. DM scrolling uses native browser scroll chaining,
member-role badges and fabricated game-card play totals are removed.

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
