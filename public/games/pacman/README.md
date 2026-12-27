# Arcade Hub · Pac-Man Arcade

A heavily customized, locally bundled Arcade Hub cabinet based on Nicolas de Moura's vanilla-JavaScript / HTML5 Canvas Pac-Man tribute. The upstream MIT license and copyright notice are retained in `LICENSE`.

## Arcade Hub adaptation

- Custom Hub cabinet skin and branded menu, with the upstream campaign, endless mode, themes, difficulty options, languages, accessibility and synthesized audio retained.
- Framing is permitted only for the same-origin Arcade Hub app shell; unrelated frames still receive the upstream anti-embedding notice.
- A same-origin `postMessage` bridge reports live score, start, menu, sound and game-over events to Arcade Hub, and accepts Hub keyboard, restart, sound and rewarded-revive commands.
- Arcade Hub owns the global HUD, leaderboard submission, sound toggle, focus/fullscreen controls and revive flow. Custom-difficulty runs are explicitly unranked; a Hub revive restores two lives with a short collision shield.
- The bundled game's service worker is not registered while embedded, so it cannot take over the Hub page's offline cache.

**Upstream project:** [nICOLAS-user15/arcade-game](https://github.com/nICOLAS-user15/arcade-game) · [original live demo](https://nicolas-user15.github.io/arcade-game/)

## Features

- **Modes:** Campaign (5 stages) and Endless (stages loop and get harder each lap).
- **Difficulty:** Easy, Normal, Hard, Hardcore (one life) and Custom (unranked). Each mode and difficulty has its own top-10 table, stored in the browser.
- **Themes:** Classic, Retro, Pastel and Minimal, each restyling the mazes, sprites, menus and fonts.
- **Characters:** four playable looks (cosmetic only).
- **Sound:** original chiptune soundtrack and effects, synthesized with the Web Audio API.
- **Languages:** English, Portuguese, French, Spanish and Japanese.
- **Accessibility:** keyboard-navigable menus, screen-reader announcements, large touch targets and a Reduce motion option.

## Controls

| Action | Keyboard | Touch | Gamepad |
|---|---|---|---|
| Move | Arrows / WASD | Swipe or D-pad | D-pad / left stick |
| Pause | Space / P / Esc | Pause button | Start |
| Fullscreen | F | Fullscreen button | |
| Mute | M | Sound button | |

## Run locally

Requires Node.js 20+. No dependencies.

```bash
npm start            # http://localhost:8080
npm run start:lan    # also reachable from other devices on the same network
npm test             # run the tests
npm run build        # build to dist/
```

## Project structure

```
index.html, style.css   Page and styles
src/                    Game code (ES modules)
test/                   node:test suites
scripts/                Build and icon generation
server.js               Dev server
sw.js                   Service worker (offline support)
```

## Deploy

This bundled copy lives under `public/games/pacman/` in Arcade Hub and ships
with the parent site's static build. Deploy the parent Arcade Hub project using
its Cloudflare Pages configuration; this directory has no independent GitHub
Pages deployment workflow. See [SECURITY.md](SECURITY.md) for how to report a
security problem.

## License

MIT, see [LICENSE](LICENSE). This is a study project; the Pac-Man name and character belong to their respective owners and are not covered by this license.
