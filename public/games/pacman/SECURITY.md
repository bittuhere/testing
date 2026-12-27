# Security policy

## Reporting a vulnerability

Please do not open a public issue for security problems. Use GitHub's private reporting instead:
**Security → Report a vulnerability** on this repository. You should get an answer within a few days.

## Supported versions

Only the latest bundled copy on `main` receives fixes.

## Scope and design notes

- The game is a static site: no backend, no accounts, no cookies, no analytics, and the game itself
  sends no data anywhere. This copy ships as part of Arcade Hub on Cloudflare Pages; the static host
  may keep standard request logs (including IP addresses) under its own privacy statement.
- High scores, settings and progress live in the browser's `localStorage`, per device. They are not
  tamper-proof and do not need to be: there is no shared leaderboard to cheat. An online leaderboard
  would require server-side validation of scores.
- A Content Security Policy blocks inline and third-party scripts, styles and fonts. The shipped HTML
  carries it as a `<meta>` policy for the directives supported there. It also requires **Trusted
  Types**: HTML and script sinks only accept vetted values, and the single policy (`src/main.js`)
  allows nothing but the service worker URL.
- **Response-header protections:** this repository does not configure game-specific response headers
  for the bundled static build. The HTML meta policy cannot set `frame-ancestors`; `X-Frame-Options`,
  `nosniff`, COOP/CORP and `Permissions-Policy` also require response headers. The game's frame check
  allows only the same-origin Arcade Hub app shell; in unrelated frames it refuses to start and offers
  a link to open the game on its own page.
- Arcade Hub and the embedded game share an origin, so `localStorage` is origin-wide rather than
  path-isolated. Other same-origin scripts can access it. Game keys use the `pacman_` prefix and are
  sanitized on every read; do not store sensitive information there.
- Player input (the high-score name) is filtered to letters, digits, single spaces and `. ' - _`
  (12 characters at most), and every text reaches the page through `textContent`, never as HTML.
- The only external links (in the Credits) open in a new tab with `rel="noopener noreferrer"`.
- The service worker only caches the game's own files (an explicit list), never arbitrary URLs.
- GitHub Actions are pinned to full commit SHAs with least-privilege permissions, and Dependabot
  keeps them up to date. The game has no npm dependencies.
