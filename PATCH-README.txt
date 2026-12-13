Arcade Hub — source update patch (not a full repository archive)

Apply this patch on top of GitHub main commit 9e791969e6aa17dbb05b849f599fd9bfbe16053f:
https://github.com/bittuhere/testing/commit/9e791969e6aa17dbb05b849f599fd9bfbe16053f

Extract this ZIP at the repository root and allow the listed files to overwrite.
Then run:
  npm ci
  npm run build
  npm run test:db

This patch contains 18 modified paths and 2 new local modules.
Unchanged files already in the GitHub base are intentionally omitted. The three
GitHub-only files public/404.html, src/pages/Chat.jsx, and src/utils/abuse.js
remain in the repository and are not replaced by this patch.

The full source + build bundle exceeded the workspace snapshot budget because
large production game assets are duplicated in source and build output. This
small overlay preserves the edits while keeping the workspace below its limit;
run the build after applying it to recreate production output.

Patch paths:
- package.json
- src/components/Avatar.jsx
- src/components/GameArt.jsx
- src/data/achievements.js
- src/games/RPSOnline.jsx
- src/games/TicTacToeOnline.jsx
- src/index.css
- src/pages/Admin.jsx
- src/pages/Contact.jsx
- src/pages/DirectMessages.jsx
- src/pages/Friends.jsx
- src/pages/GamePlayer.jsx
- src/pages/Leaderboard.jsx
- src/pages/PlayerProfile.jsx
- src/pages/Profile.jsx
- src/services/db.js
- tools/db-smoke.mjs
- tools/firestore-rules-smoke.mjs
- src/components/CustomSelect.jsx
- src/utils/immersive.js
