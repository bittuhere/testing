# AdSense + H5 Games Ads on Arcade Hub — exact steps
This is the monetisation switchboard. Everything is OFF until you set variables — the site ships ad-free.

> Naming rule: `VITE_*` values are public-by-design (they end up in the served JS). That's normal for ad client ids — never put secrets here.

## TL;DR — what each switch does
| Public build variable | Effect when set | Effect when unset |
|---|---|---|
| `VITE_ADSENSE_CLIENT` = `ca-pub-…` | Enables the AdSense loader sitewide | No AdSense anywhere |
| `VITE_ADSENSE_SLOT_HOME` | Home slot (under the hero + page footer) renders an AdSense responsive unit | Slot collapses silently |
| `VITE_ADSENSE_SLOT_GAME` | Game page sidebar unit renders | Collapses silently |
| `VITE_ADSENSE_SLOT_LEADERBOARD` | Leaderboard page unit renders | Collapses silently |
| `VITE_H5_ADS` = `ON` | **ArcCoins economy becomes visible**: navbar coin chip, `/arc` wallet, revive-on-game-over; "Watch ad" plays a Google H5 **rewarded** ad (full-screen) and credits +5 coins | Entire economy hidden — players never see it; game-over goes straight to the classic buttons |

*(AdSense is the only display network wired in — no AdSense slot, no ad. No other ad code loads.)*

## Step 1 — AdSense account + site approval
1. https://www.google.com/adsense → sign in / sign up (use the same Google account you use for Firebase/Drive — fewer surprises).
2. Add your site: **bittuhere.pages.dev**. If AdSense asks for its account-verification meta tag, add it to the `<head>` in `index.html` and rebuild the Cloudflare Pages site.
3. Wait for approval (usually 1–14 days; subdomains/free hosts sometimes get "low value content" rejections — see Step 6).
4. Once approved, ads themselves need **no further code** — this build already contains the AdSense units.

## Step 2 — Create the 4 banner ad units (display)
AdSense → **Ads → Ad units → Display ads** → create:
| Unit name | Type | Used for | Public build variable |
|---|---|---|---|
| ArcadeHome | Responsive display | Home under hero + footer | `VITE_ADSENSE_SLOT_HOME` |
| ArcadeGameSide | Responsive display (or In-article) | Game page sidebar | `VITE_ADSENSE_SLOT_GAME` |
| ArcadeLeaderboard | Display (horizontal) | Leaderboard page | `VITE_ADSENSE_SLOT_LEADERBOARD` |

Each unit shows a **slot id** like `1234567890` — copy it into the matching public `VITE_ADSENSE_SLOT_*` build variable. Then set `VITE_ADSENSE_CLIENT=ca-pub-XXXXXXXXXXXXXXXX` (from AdSense home, top-left "Publisher ID").

## Step 3 — (Optional) Enable H5 Games Ads — rewarded videos + ArcCoins
H5 Games Ads is an AdSense program for HTML5 games; it powers the **Watch ad · +5 ArcCoins** flow.
1. In AdSense, apply under **Games** (or sign up via the H5 Games Ads program page). Google must enable your `ca-pub-` for H5 placements (there's an application — describe the site: HTML5 arcade, user-initiated rewarded videos, no autoplay).
2. Meanwhile the code is already in place: set `VITE_H5_ADS=ON`.
   - With AdSense H5 **not yet approved** for the account: clicking Watch Ad shows Google's "no ad available" path — coins are NOT granted; nothing breaks. The ArcCoins UI appears but ads are served once Google approves.
   - With H5 approved: clicking Watch ad → `adBreak({type:'reward'})` → user watches → `adViewed` → server grants +5 (30s cooldown, 40/day, 200/day bonus cap — enforced server-side).
3. **Important:** set `VITE_H5_ADS=ON` exactly — anything else (e.g. `true`, `1`, `on` vs `ON`) — the build accepts `on` case-insensitively (`/^on$/i`), but keep it `ON`.
4. Reward flow verified in code against the official Ad Placement API (adBreak → beforeReward(showAdFn) → adViewed / adDismissed / adBreakDone).

## Step 4 — Wire the public build variables (Cloudflare Pages)
Cloudflare dashboard → **Workers & Pages → bittuhere → Settings → Variables and Secrets**. Add these as public build variables for the Production environment:

```
VITE_ADSENSE_CLIENT          = ca-pub-1234567890123456
VITE_ADSENSE_SLOT_HOME       = 1111111111
VITE_ADSENSE_SLOT_GAME       = 2222222222
VITE_ADSENSE_SLOT_LEADERBOARD= 3333333333
VITE_H5_ADS                  = ON          ← set OFF/unset and rebuild to hide the ArcCoins economy
```
These are public client-side values, not secrets. Vite embeds them in the built JavaScript. Do not put private credentials in any `VITE_*` variable. A new Cloudflare Pages build is required after changing a build variable.

## Step 5 — Rebuild + verify
1. Trigger a new Cloudflare Pages production build (push to its configured production branch or retry a deployment after saving variables).
2. Home: an "ADVERTISEMENT" slot renders under the hero; game sidebar; leaderboard bottom.
3. With `VITE_H5_ADS=ON`: navbar coin chip appears; sign in → `/arc` shows the vault; die in Flappy Bird → revive panel shows **Watch ad · +5** → fullscreen ad → on completion **+5 ArcCoins**.
4. With `VITE_H5_ADS` unset/OFF: no chip, `/arc` shows "ArcCoins are coming soon", and game-over shows the classic Play again / Leaderboard buttons. Nothing about coins is reachable for players.
5. Hard-refresh (Ctrl+Shift+R) if the previous client bundle is still cached.

## Step 6 — If AdSense rejects the site
- "Low value content" on `*.pages.dev`: extremely common. Remedies: (a) custom domain (~₹800–1000/yr) — massively improves approval odds; (b) keep ads off until approved; (c) ship ad-free until approved — there is nothing else wired in anymore.

## Testing checklist before & after enabling
- [ ] `VITE_H5_ADS` unset → zero mention of coins in UI (nav, game-over, wallet)
- [ ] `VITE_H5_ADS=ON` + no AdSense client → ArcCoins UI visible; Watch ad shows "service warming up"/"no ad available", no crash
- [ ] AdSense client set → `<ins>` units render (check devtools: adsbygoogle iframe present; ad may still be blank pre-approval — normal)
- [ ] Game-over overlay: EXIT button is yellow background with dark text — check on mobile narrow width too

## What NOT to do
- Don't click your own ads — instant ban, no appeal.
- Don't call `/arc/grant-ad` in a loop to farm coins — server caps 40/day (+200/day bonus). It's for paying players, not bots.
- Don't put the AdSense client id in server/.env on Render — it's client-side only; Render needs nothing for any of this.
