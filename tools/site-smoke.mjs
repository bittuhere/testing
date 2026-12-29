import assert from 'node:assert/strict'
import { readFileSync, statSync, existsSync, readdirSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { runInNewContext } from 'node:vm'
import { resolve } from 'node:path'
import { loadEnv } from 'vite'
import { SHARED_DATA_CACHE_MAX_BYTES, SHARED_DATA_CACHE_TTL_MS } from '../src/services/shared-data-cache.js'
import { resolveSiteBaseUrl } from '../src/utils/site-base-url.js'

const root = resolve('build')
const read = (relative) => readFileSync(resolve(root, relative), 'utf8')
const exists = (relative) => assert.ok(existsSync(resolve(root, relative)), `missing build/${relative}`)
const buildEnv = loadEnv('production', process.cwd(), 'VITE_')
const siteOrigin = String(buildEnv.VITE_SITE_URL || 'https://bittuhere.github.io/testing').trim().replace(/\/+$/, '')
assert.equal(siteOrigin, 'https://bittuhere.github.io/testing', 'site smoke must validate the confirmed GitHub Pages project URL')
const siteUrl = `${siteOrigin}/`

function verifyMonochromeBadge(bytes) {
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'notification badge must be a PNG')
  assert.equal(bytes.readUInt32BE(16), 96, 'notification badge should be 96px wide for Android')
  assert.equal(bytes.readUInt32BE(20), 96, 'notification badge should be 96px high for Android')
  assert.equal(bytes[25], 6, 'notification badge must preserve a PNG alpha channel')

  const idat = []
  let cursor = 8
  while (cursor < bytes.length) {
    const length = bytes.readUInt32BE(cursor)
    const type = bytes.toString('ascii', cursor + 4, cursor + 8)
    if (type === 'IDAT') idat.push(bytes.subarray(cursor + 8, cursor + 8 + length))
    cursor += 12 + length
    if (type === 'IEND') break
  }
  const width = 96
  const rowBytes = width * 4
  const raw = inflateSync(Buffer.concat(idat))
  let previous = Buffer.alloc(rowBytes)
  let cursorRaw = 0
  let transparent = false
  let opaqueWhitePixels = 0
  const paeth = (a, b, c) => {
    const p = a + b - c
    const pa = Math.abs(p - a)
    const pb = Math.abs(p - b)
    const pc = Math.abs(p - c)
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
  }

  for (let y = 0; y < 96; y += 1) {
    const filter = raw[cursorRaw++]
    const row = Buffer.alloc(rowBytes)
    for (let i = 0; i < rowBytes; i += 1) {
      const value = raw[cursorRaw++]
      const left = i >= 4 ? row[i - 4] : 0
      const up = previous[i]
      const upperLeft = i >= 4 ? previous[i - 4] : 0
      const predictor = filter === 0 ? 0
        : filter === 1 ? left
          : filter === 2 ? up
            : filter === 3 ? Math.floor((left + up) / 2)
              : filter === 4 ? paeth(left, up, upperLeft)
                : NaN
      assert.ok(Number.isFinite(predictor), `unsupported PNG filter ${filter}`)
      row[i] = (value + predictor) & 0xff
    }
    for (let x = 0; x < 96; x += 1) {
      const offset = x * 4
      const alpha = row[offset + 3]
      if (alpha === 0) transparent = true
      if (alpha === 255) {
        opaqueWhitePixels += 1
        assert.equal(row[offset], 255, 'visible badge pixels must be white')
        assert.equal(row[offset + 1], 255, 'visible badge pixels must be white')
        assert.equal(row[offset + 2], 255, 'visible badge pixels must be white')
      }
    }
    previous = row
  }
  assert.ok(transparent, 'notification badge needs a transparent background')
  assert.ok(opaqueWhitePixels > 500, 'notification badge must contain a visible gamepad silhouette')
}

const index = read('index.html')
const manifest = JSON.parse(read('manifest.webmanifest'))
const pushWorker = read('firebase-messaging-sw.js')
const pushClientSource = readFileSync(resolve('src/services/fcm.js'), 'utf8')
const pushBridgeSource = readFileSync(resolve('src/services/push.js'), 'utf8')
const dmPageSource = readFileSync(resolve('src/pages/DirectMessages.jsx'), 'utf8')
const dmDataSource = readFileSync(resolve('src/services/db.js'), 'utf8')
const gamePlayerSource = readFileSync(resolve('src/pages/GamePlayer.jsx'), 'utf8')
const eaglerTokenBridgeSource = readFileSync(resolve('src/utils/eagler-token-bridge.js'), 'utf8')
const eaglerTokenSmokeSource = readFileSync(resolve('tools/eagler-token-bridge-smoke.mjs'), 'utf8')
const eaglerReadinessSource = readFileSync(resolve('src/utils/eagler-readiness.js'), 'utf8')
const eaglerReadinessSmokeSource = readFileSync(resolve('tools/eagler-readiness-smoke.mjs'), 'utf8')
const eaglerWorkerSource = readFileSync(resolve('workers/eagler-zeus/src/index.js'), 'utf8')
const eaglerGuideSource = readFileSync(resolve('guides/EAGLERCRAFT_26_4.md'), 'utf8')
const avatarSource = readFileSync(resolve('src/components/Avatar.jsx'), 'utf8')
const roleCssSource = readFileSync(resolve('src/index.css'), 'utf8')
const privacySource = readFileSync(resolve('src/pages/Privacy.jsx'), 'utf8')
const loginSource = readFileSync(resolve('src/pages/Login.jsx'), 'utf8')
const authActionSource = readFileSync(resolve('src/pages/AuthAction.jsx'), 'utf8')
const fixAccountSource = readFileSync(resolve('src/pages/FixAccount.jsx'), 'utf8')
const pdfViewerSource = readFileSync(resolve('src/components/PdfViewer.jsx'), 'utf8')
const viteConfigSource = readFileSync(resolve('vite.config.js'), 'utf8')
const verifyWorkflowSource = readFileSync(resolve('.github/workflows/verify.yml'), 'utf8')
const deployWorkflowSource = readFileSync(resolve('.github/workflows/deploy.yml'), 'utf8')
const dmServerSource = readFileSync(resolve('server/direct-messages.js'), 'utf8')
const homeToastSource = readFileSync(resolve('src/components/HomeMessageToast.jsx'), 'utf8')
const playerProfileSource = readFileSync(resolve('src/pages/PlayerProfile.jsx'), 'utf8')
const leaderboardPageSource = readFileSync(resolve('src/pages/Leaderboard.jsx'), 'utf8')
const authContextSource = readFileSync(resolve('src/context/AuthContext.jsx'), 'utf8')
const cookieConsentSource = readFileSync(resolve('src/components/CookieConsent.jsx'), 'utf8')
const firebaseSource = readFileSync(resolve('src/firebase.js'), 'utf8')
const dailyChallengeSource = readFileSync(resolve('src/services/daily-challenge.js'), 'utf8')
const pacmanGameSource = readFileSync(resolve('public/games/pacman/src/game.js'), 'utf8')
const pacmanAdapterSource = readFileSync(resolve('src/games/PacMan.jsx'), 'utf8')
const chatMarkdownSource = readFileSync(resolve('src/utils/chat-markdown.js'), 'utf8')
const sharedCacheSource = readFileSync(resolve('src/services/shared-data-cache.js'), 'utf8')
const noticesPageSource = readFileSync(resolve('src/pages/ThirdPartyNotices.jsx'), 'utf8')
const signupSource = readFileSync(resolve('src/pages/Signup.jsx'), 'utf8')
const completeProfileSource = readFileSync(resolve('src/pages/CompleteProfile.jsx'), 'utf8')
const serverSource = readFileSync(resolve('server/index.js'), 'utf8')
const sitemap = read('sitemap.xml')
const robots = read('robots.txt')
const license = read('LICENSE.txt')
const notices = read('THIRD_PARTY_NOTICES.txt')
const notFound = read('404.html')
const pacmanReadme = read('games/pacman/README.md')
const pacmanSecurity = read('games/pacman/SECURITY.md')
const pacmanHtml = read('games/pacman/index.html')
const pacmanFrameCheck = read('games/pacman/src/main.js')
const pacman404 = read('games/pacman/404.html')
const pacmanStyles = read('games/pacman/style.css')
const pdfjsReadme = read('pdfjs6/README-ARCADE.md')
const demoPdf = readFileSync(resolve(root, 'pdfjs6/web/arcade-demo.pdf'))
const layoutSource = readFileSync(resolve('src/components/Layout.jsx'), 'utf8')
const appPackage = JSON.parse(readFileSync(resolve('package.json'), 'utf8'))
const appLock = JSON.parse(readFileSync(resolve('package-lock.json'), 'utf8'))
const serverPackage = JSON.parse(readFileSync(resolve('server/package.json'), 'utf8'))
const serverLock = JSON.parse(readFileSync(resolve('server/package-lock.json'), 'utf8'))

assert.match(index, /<title>Arcade Hub — Free Online Arcade Games &amp; Multiplayer<\/title>/)
assert.ok(index.includes("analytics_storage: analyticsGranted ? 'granted' : 'denied'"), 'the document must set analytics consent before loading app or tag-manager code')
assert.ok(index.includes('if (!analyticsGranted) return;'), 'the GTM network request must not happen before an affirmative stored choice')
assert.ok(!/<script[^>]+src=["']https:\/\/www\.googletagmanager\.com\/gtm\.js/.test(index), 'GTM must not be a parser-loaded unconditional script')
assert.ok(cookieConsentSource.includes("window.gtag('consent', 'update'") && cookieConsentSource.includes("ah:cookie-settings"), 'consent actions must update Google consent and allow users to reopen preferences')
assert.ok(!firebaseSource.includes('getAnalytics') && !firebaseSource.includes('analyticsSupported'), 'Firebase Analytics must not bypass the consent gate')
assert.ok(privacySource.includes('Google Tag Manager is not requested until you accept'), 'the privacy policy must describe the consent gate')
const canonicalHref = index.match(/<link rel="canonical" href="([^"]+)"/)?.[1]
assert.equal(
  canonicalHref,
  siteUrl,
  `canonical URL must match the production origin (expected ${siteUrl}, got ${canonicalHref ?? 'missing'})`,
)
assert.ok(!index.includes('__ARCADE_HUB_SITE_URL__'), 'the configured production origin placeholder must be replaced at build time')
assert.ok(index.includes('<meta name="author" content="bittuhere"'), 'public author metadata must use the online name')
assert.ok(index.includes(`<meta property="og:url" content="${siteUrl}"`), 'Open Graph URL must match the production origin')
assert.ok(index.includes(`<meta property="og:image" content="${siteUrl}assets/og-arcade-hub.jpg"`), 'Open Graph image must be absolute and canonical')
assert.equal(readFileSync(resolve('.node-version'), 'utf8').trim(), '24', 'GitHub Pages and CI use the pinned Node 24 build runtime')
assert.equal(resolveSiteBaseUrl('./', 'https://bittuhere.github.io/testing/#/login').href, 'https://bittuhere.github.io/testing/', 'relative Vite base resolves to the GitHub Pages project path, not the hostname root')
assert.equal(resolveSiteBaseUrl('./', 'https://bittuhere.github.io/testing/index.html?source=mail#/auth/action').href, 'https://bittuhere.github.io/testing/', 'auth return links must discard page query/hash while retaining the project path')
assert.equal(resolveSiteBaseUrl('./', 'http://localhost:5173/#/login').href, 'http://localhost:5173/', 'relative app base must still resolve at the development root')
assert.ok([loginSource, authActionSource, fixAccountSource, pushClientSource].every((source) => source.includes('resolveSiteBaseUrl(import.meta.env.BASE_URL, window.location.href)')), 'password reset, auth action, account repair, and push links must use the project-aware base resolver')
assert.ok(viteConfigSource.includes("outDir: 'build'") && viteConfigSource.includes("base: './'"), 'GitHub Pages receives the project-site build directory and relative asset paths')
assert.ok(viteConfigSource.includes("const DEFAULT_SITE_URL = 'https://bittuhere.github.io/testing'"), 'Vite defaults to the confirmed GitHub Pages project URL')
assert.ok(!/deploy-pages|wrangler pages deploy/.test(verifyWorkflowSource), 'the verification workflow must not publish; GitHub Pages deployment is handled separately')
assert.ok(deployWorkflowSource.includes('actions/deploy-pages@v5'), 'the active GitHub Pages deployment workflow must remain available')
assert.ok(deployWorkflowSource.includes('VITE_SITE_URL: https://bittuhere.github.io/testing'), 'the publishing workflow must build metadata for the confirmed project URL')
assert.ok(verifyWorkflowSource.includes('VITE_SITE_URL: https://bittuhere.github.io/testing'), 'CI must validate the same production URL as the publishing workflow')
assert.ok(deployWorkflowSource.includes('VITE_EAGLER_ZEUS_WORKER_URL'), 'GitHub Pages deployment must accept the optional real Eagler Worker URL')
assert.ok(verifyWorkflowSource.includes('npm run test:eagler-worker'), 'CI must run the optional Eagler Worker contract smoke')
assert.ok(verifyWorkflowSource.includes('npm run test:eagler-token-bridge'), 'CI must run the Firebase token-handoff contract smoke')
assert.ok(verifyWorkflowSource.includes('npm run test:eagler-readiness'), 'CI must run the client readiness contract smoke')
assert.ok(appPackage.scripts['test:eagler-token-bridge'] && appPackage.scripts['test:eagler-readiness'], 'Eagler security/readiness smokes must be runnable with npm')
assert.ok(!gamePlayerSource.includes('createObjectURL') && !gamePlayerSource.includes('fetch(src') && gamePlayerSource.includes('new URL(`${import.meta.env.BASE_URL}games/minecraft/index.html`'), 'the game host must iframe the static client instead of blob-wrapping its relative EPK URLs')
assert.ok(gamePlayerSource.includes('respondToEaglerTokenRequest') && eaglerTokenBridgeSource.includes('event.source !== frame.contentWindow') && eaglerTokenBridgeSource.includes('user.getIdToken()'), 'the optional cloud gateway must validate the iframe source and retrieve a fresh Firebase token')
assert.ok(eaglerTokenBridgeSource.includes('activeUser?.uid === uid') && eaglerTokenBridgeSource.includes('isCurrentFrame()'), 'the token handoff must recheck current identity and iframe after token refresh')
assert.ok(eaglerTokenBridgeSource.includes('tokenTimeoutMs = 12_000'), 'token handoff must not outlive Eaglercraft’s child request deadline')
assert.ok(eaglerTokenSmokeSource.includes('profile changes') && eaglerTokenSmokeSource.includes('iframe replacement'), 'token handoff tests must cover stale identities and replaced frames')
assert.ok(gamePlayerSource.includes('inspectEaglerReadiness') && eaglerReadinessSource.includes("stage.dataset?.efReady === 'true'"), 'the game host must wait for the explicit Eagler 26.4 readiness marker')
assert.ok(eaglerReadinessSource.includes('COULD NOT START GAME') === false && eaglerReadinessSource.includes('could not start game'), 'startup failures must be recognized without matching CSS or hidden canvas state')
assert.ok(eaglerReadinessSmokeSource.includes('Textures and sounds are missing') && eaglerReadinessSmokeSource.includes('ready: true'), 'client readiness tests must cover boot errors and explicit ready state')
assert.ok(!gamePlayerSource.includes('MinecraftFriendsPanel') && !roleCssSource.includes('.mc-friends-trigger'), 'the host must not inject a second friends/chat interface over Eaglercraft')
assert.ok(eaglerWorkerSource.includes('lookupFirebaseIdentity') && eaglerWorkerSource.includes('accounts:lookup'), 'the Eagler Worker must verify Firebase identity rather than treating a bearer value as a UID')
assert.ok(eaglerWorkerSource.includes("'social/me/name'") && eaglerWorkerSource.includes("'social/profile/username'"), 'native Eagler account-name updates must map safely while Arcade Hub usernames stay managed')
assert.ok(eaglerWorkerSource.includes("'firstName', 'lastName', 'nameVisibility'") && eaglerWorkerSource.includes('USERNAME_MANAGED_BY_ARCADE_HUB'), 'native profile requests must accept Eagler profile fields without permitting username writes')
assert.ok(eaglerWorkerSource.includes('ALLOWED_ORIGINS') && eaglerWorkerSource.includes("peer.friendIds.includes(uid)"), 'the optional Worker must constrain CORS and return reciprocal friends only')
assert.ok(eaglerWorkerSource.includes('lastSeenAt: peer.online ? null : isoTime(peer.lastSeen)'), 'native friends presence must use the 26.4 ISO lastSeenAt field')
assert.ok(eaglerGuideSource.includes('Do not deploy the upstream') && eaglerGuideSource.includes('wrangler@4 deploy'), 'the Eagler guide must document the upstream security audit and Worker deployment steps')
const eaglerHtml = read('games/minecraft/index.html')
assert.ok(eaglerHtml.includes('Friends and Messages') && eaglerHtml.includes('zeusCloud'), 'the embedded 26.4 client must retain its native Friends & Messages interface and Zeus Cloud integration')
assert.ok(gamePlayerSource.includes("url.searchParams.set('arcadeWorker', CONFIG.eaglerZeusWorkerUrl)") && eaglerHtml.includes('arcadeWorker'), 'the native gateway URL must be supplied to the bundled client through the iframe URL')
const eaglerAssets = readFileSync(resolve(root, 'games/minecraft/assets.epk'))
const eaglerSounds = readFileSync(resolve(root, 'games/minecraft/sounds.epk'))
assert.ok(eaglerHtml.includes('<title>Eaglercraft 26.4'), 'the published game shell must be the Eaglercraft 26.4 build')
assert.ok(eaglerHtml.includes('lastSeenAt') && eaglerHtml.includes('Date.parse'), 'the bundled 26.4 social client consumes ISO presence timestamps')
assert.ok(eaglerHtml.includes('new URL("assets.epk"') && eaglerHtml.includes('new URL("sounds.epk"'), 'the 26.4 client must keep the adjacent EPK asset paths')
assert.ok(!eaglerHtml.includes('arcade-hub-worker-1.workers.dev') && !eaglerHtml.includes('arcade-hub-worker-2.workers.dev'), 'fake Cloudflare Worker URLs must not ship in the client')
assert.ok(!eaglerHtml.includes('arcade_hub_token') && !eaglerHtml.includes('firebase_auth_token'), 'Firebase ID tokens must not be read from localStorage in the Eagler page')
assert.ok(eaglerAssets.length > 10_000_000 && eaglerSounds.length > 10_000_000, 'both upstream Eagler 26.4 EPK resource packs must ship beside the HTML')
assert.ok(index.includes('<meta property="og:image:width" content="1200"'), 'Open Graph width must be set')
assert.ok(index.includes('<meta property="og:image:height" content="630"'), 'Open Graph height must be set')
assert.ok(index.includes('<meta name="twitter:card" content="summary_large_image"'), 'Twitter card must use a large image')
assert.ok(!index.includes('yourdomain.com'), 'placeholder site URLs must not ship')
assert.ok(index.includes('bittuhere.github.io/testing'), 'static metadata must include the exact GitHub Pages project path')

const appBundles = readdirSync(resolve(root, 'assets')).filter((name) => name.endsWith('.js'))
assert.ok(appBundles.length > 0, 'production JavaScript bundles must exist')
const formerPersonalName = new RegExp(['Anurag', 'Singh'].join('\\s+'), 'i')
assert.ok(appBundles.every((name) => !formerPersonalName.test(readFileSync(resolve(root, 'assets', name), 'utf8'))), 'public app bundles must not expose the former personal-name credit')

const schemaMatch = index.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)
assert.ok(schemaMatch, 'WebApplication JSON-LD must exist')
const schema = JSON.parse(schemaMatch[1])
assert.equal(schema['@type'], 'WebApplication')
assert.equal(schema.url, siteUrl)
assert.equal(schema.image, `${siteUrl}assets/og-arcade-hub.jpg`)

assert.equal(manifest.id, './', 'manifest id should preserve the current start_url-based PWA identity')
assert.equal(manifest.name, 'Arcade Hub')
assert.equal(manifest.short_name, 'Arcade Hub', 'installed app label should use the full Arcade Hub name')
assert.equal(manifest.start_url, './')
assert.equal(manifest.scope, './')
assert.equal(manifest.display, 'standalone')
assert.ok(manifest.icons.some((icon) => icon.sizes === '192x192' && icon.purpose === 'any'))
assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'any'))
assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'maskable'))
for (const file of ['firebase-messaging-sw.js', 'notification-badge.svg', 'notification-badge-96.png']) exists(file)
const badgePng = readFileSync(resolve(root, 'notification-badge-96.png'))
verifyMonochromeBadge(badgePng)
assert.ok(pushWorker.includes("'./notification-badge-96.png'"), 'background push must use the monochrome notification badge')
assert.ok(!pushWorker.includes('favicon-96.png'), 'background push must not use the full-colour favicon as a badge')
assert.ok(pushWorker.includes('options.actions = [action]'), 'background notifications should expose a contextual action when supported')
assert.ok(pushWorker.includes('notificationData.actionUrls[event.action]'), 'notification action clicks must use their mapped deep link')
assert.ok(pushClientSource.includes("'notification-badge-96.png'"), 'foreground push must use the same monochrome badge')
assert.ok(pushClientSource.includes("navigator.serviceWorker.register(scriptUrl, { scope: base.pathname })"), 'foreground and background push must use the manifest base scope')
assert.ok(!/navigator\.serviceWorker\.ready\s*(?:\.|\()/.test(pushClientSource), 'foreground push must not accidentally use a nested game worker')
assert.ok(pushClientSource.includes("title: 'Open chat'"))
assert.ok(pushClientSource.includes("title: 'Join game'"))
assert.ok(pushClientSource.includes("title: 'View update'"))
assert.ok(serverSource.includes("badge: './notification-badge-96.png'"), 'FCM server payload must select the dedicated badge')
assert.ok(serverSource.includes("deliveryAckUrl: `${SERVER_PUBLIC_URL}/push/direct-message/ack`"), 'DM push must include a service-worker receipt endpoint')
assert.ok(serverSource.includes("app.post('/push/direct-message/ack'"), 'server must accept signed, one-message push receipts')
assert.ok(dmServerSource.includes('deliveryRequiresAck: true'), 'every new DM must wait for recipient acknowledgement, regardless of push settings')
assert.ok(dmServerSource.includes('const deliveryAckToken = pushEnabled ?'), 'the push receipt capability is minted only when background push is enabled')
assert.ok(dmServerSource.includes('markChatDeliveredBatch'), 'the server must persist authenticated recipient delivery acknowledgements')
assert.ok(dmDataSource.includes("socket.emit('dm:delivered'"), 'the open recipient app must acknowledge received messages')
assert.ok(dmServerSource.includes("socket.on('dm:reaction:set'") && dmServerSource.includes("emit('dm:reaction'"), 'DM reactions must be rate-limited, persisted and broadcast by the server')
assert.ok(dmDataSource.includes("socket.on('dm:reaction', onReaction)") && dmPageSource.includes('setDirectMessageReaction'), 'DM clients must reload and save shared reaction state')
assert.ok(dmServerSource.includes("emit('dm:new', safeMessage)"), 'the server must notify a recipient who is not currently in the thread')
assert.ok(homeToastSource.includes("ah.push.enabled.v2.${uid}") && authContextSource.includes('ah.push.enabled.v2.${oldUid}'), 'push-enabled checks and logout cleanup must use the current per-account storage key')
assert.ok(homeToastSource.includes('getSocket(profile)'), 'the home toast must use the authenticated shared Socket.IO connection')
assert.ok(homeToastSource.includes("window.addEventListener('ah:push-enabled'"), 'the home toast must stop when this device enables push')
assert.ok(layoutSource.includes("location.pathname === '/' && <HomeMessageToast />"), 'the non-push DM toast must appear only on the home route')
assert.ok(playerProfileSource.includes('const presenceVisible = self || mutualFriend') && playerProfileSource.includes('presenceVisible && !player.online && player.lastSeen'), 'public profiles must hide presence and last-seen details from non-friends')
assert.ok(leaderboardPageSource.includes('viewingIsMutualFriend && viewing.online === true') && leaderboardPageSource.includes('viewingIsMutualFriend && !viewing.online && viewing.lastSeen'), 'leaderboard cards must hide presence and last-seen details from non-friends')
assert.ok(homeToastSource.includes("socket.on('dm:new'"), 'the home toast must subscribe to the recipient-only incoming-message event')
assert.ok(dailyChallengeSource.includes("gameId: 'tictactoe'") && !dailyChallengeSource.includes("gameId: 'ttt'"), 'daily challenge links must use registered game route IDs')
assert.ok(dailyChallengeSource.includes('Clear Stage 1 in Campaign') && pacmanGameSource.includes("hubEvent('stage-clear'" ) && pacmanAdapterSource.includes("'ah-pacman-stage-clear'"), 'Pac-Man Stage 1 completion must reach local daily progress without a leaderboard save')
assert.ok(dmPageSource.includes('onContextMenu=') && dmPageSource.includes('onPointerDown=') && dmPageSource.includes('onPointerMove='), 'outgoing context menu and touch reply gestures must support desktop and mobile pointer events')
assert.ok(dmPageSource.includes('Message info') && dmPageSource.includes('role="menuitem"') && dmPageSource.includes('setReply(message)'), 'message action menu must expose Message info (own) and Reply actions')
assert.ok(dmPageSource.includes("hourCycle: 'h12'"), 'chat timestamps must force a 12-hour clock')
assert.ok(dmPageSource.includes('direct-date-separator') && dmPageSource.includes('direct-system-pill'), 'conversation must show date separators and system pills')
assert.ok(dmPageSource.includes('ChatMarkdown') && dmPageSource.includes('direct-composer-preview'), 'messages and the composer must render a live rich-text preview')
assert.ok(dmPageSource.includes('continueMarkdownLine') && dmPageSource.includes('applyFormat'), 'composer must continue list/quote syntax and provide inline formatting controls')
assert.ok(chatMarkdownSource.includes('codeBlock') && chatMarkdownSource.includes('ordered') && chatMarkdownSource.includes("type: 'quote'"), 'chat parser must implement code, numbered lists, and quote blocks')
assert.ok(chatMarkdownSource.includes('https?:') && chatMarkdownSource.includes('parsed.protocol'), 'chat parser must identify and validate HTTP(S) links')
assert.ok(dmPageSource.includes('CheckCheck') && dmPageSource.includes('direct-message-ticks'), 'the DM UI must render WhatsApp-style sent/delivered/read ticks')
assert.ok(dmPageSource.includes('const delivered = read || Number(message.deliveredAt) > 0'), 'double ticks require a recipient delivery/read receipt')
assert.ok(dmPageSource.includes('Number(message.createdAt) < Number(receipt.messageAt)'), 'timestamp fallback must not mark same-millisecond later messages read')
assert.ok(!dmPageSource.includes('!message.deliveryRequiresAck'), 'lack of a required receipt must never be interpreted as delivered')
assert.ok(dmPageSource.includes('getDirectMessageInfo') && dmDataSource.includes("'dm:info'"), 'message info must be fetched from the authenticated server rather than sender-local state')
assert.ok(dmServerSource.includes("socket.on('dm:info'") && dmServerSource.includes('readAt: readThrough') && dmServerSource.includes('isPushEnabledForFriend'), 'server message info must use authoritative recipient read, delivery, and push status')
assert.ok(dmServerSource.includes('resolveReplyTo') && dmServerSource.includes('replyTo'), 'replies must be resolved and snapshotted by the server')
assert.ok(pushClientSource.includes('acknowledgeDirectMessagePush'), 'foreground FCM receipts must be acknowledged by the app')
assert.ok(pushBridgeSource.includes("postPush('/push/direct-message/ack'"), 'foreground receipt bridge must use the unguessable push capability')

let backgroundHandler
let notificationClickHandler
const shownNotifications = []
const receiptRequests = []
let navigatedTo = ''
const sameOriginClient = {
  url: siteUrl,
  navigate(url) { navigatedTo = url; return Promise.resolve(this) },
  focus() { return Promise.resolve(this) },
}
const workerSelf = {
  location: new URL(`${siteUrl}firebase-messaging-sw.js`),
  registration: {
    showNotification(title, options) {
      shownNotifications.push({ title, options })
      return Promise.resolve()
    },
  },
  addEventListener(type, listener) {
    if (type === 'notificationclick') notificationClickHandler = listener
  },
}
runInNewContext(pushWorker, {
  importScripts() {},
  firebase: {
    initializeApp() {},
    messaging() { return { onBackgroundMessage(handler) { backgroundHandler = handler } } },
  },
  self: workerSelf,
  clients: { matchAll: async () => [sameOriginClient], openWindow: async (url) => { navigatedTo = url } },
  URL,
  AbortController,
  setTimeout,
  clearTimeout,
  fetch: async (url, options) => { receiptRequests.push({ url, options }); return { ok: true, status: 200 } },
  Notification: { maxActions: 2 },
  encodeURIComponent,
  console: { log() {}, warn() {} },
})
assert.equal(typeof backgroundHandler, 'function', 'FCM background handler should install')
await backgroundHandler({ data: {
  type: 'game-invite', game: 'ttt', code: 'ABC123',
  url: './index.html#/game/ttt?room=ABC123',
} })
const inviteNotification = shownNotifications.at(-1)
assert.equal(inviteNotification.options.badge, `${siteUrl}notification-badge-96.png`)
assert.equal(inviteNotification.options.actions[0].action, 'join-game')
assert.equal(inviteNotification.options.actions[0].title, 'Join game')
const inviteTarget = `${siteUrl}index.html#/game/ttt?room=ABC123`
assert.equal(inviteNotification.options.data.actionUrls['join-game'], inviteTarget)
const receiptToken = 'a'.repeat(64)
await backgroundHandler({ data: {
  type: 'direct-message',
  fromUid: 'friend-uid',
  chatId: 'chat-uid',
  messageId: 'message-uid',
  deliveryAckToken: receiptToken,
  deliveryAckUrl: 'https://arcade-hub-bittuhere.onrender.com/push/direct-message/ack',
  url: './index.html#/messages/friend-uid',
} })
assert.equal(receiptRequests.length, 1, 'service worker should acknowledge an FCM receipt after it receives it')
assert.equal(receiptRequests[0].options.method, 'POST')
assert.equal(JSON.parse(receiptRequests[0].options.body).deliveryAckToken, receiptToken)
assert.equal(shownNotifications.at(-1).options.data.deliveryAckToken, undefined, 'ack capability must not be attached to notification click data')
let clickPromise
notificationClickHandler({
  action: 'join-game',
  notification: { data: inviteNotification.options.data, close() {} },
  waitUntil(promise) { clickPromise = promise },
})
await clickPromise
assert.equal(navigatedTo, inviteTarget, 'the contextual Join game action should open the invitation deep link')
assert.ok(robots.includes(`Sitemap: ${siteUrl}sitemap.xml`), 'robots sitemap URL must use the current GitHub Pages project URL')
assert.ok(privacySource.includes('GitHub Pages (static hosting)') && !privacySource.includes('Cloudflare Pages (static hosting)'), 'privacy page names the current static host')
assert.ok(pacmanReadme.includes('parent site\'s static build') && pacmanReadme.includes('GitHub Pages'), 'bundled Pac-Man instructions describe the current parent-site deployment')
assert.ok(pacmanSecurity.includes('share an origin') && pacmanSecurity.includes('GitHub Pages'), 'bundled Pac-Man security notes describe the current same-origin static hosting model')
assert.ok(!/Cloudflare Pages/.test([pacmanHtml, pacmanFrameCheck, pacman404, pacmanStyles, pdfjsReadme].join('\n')), 'bundled hosting comments and PDF.js notes must not retain the deferred Cloudflare-host assumptions')
assert.ok(demoPdf.includes(Buffer.from('bittuhere.github.io')) && !demoPdf.includes(Buffer.from('bittuhere.pages.dev')), 'branded demo PDF must use the current GitHub Pages hostname')
assert.ok(sitemap.includes(`<loc>${siteUrl}</loc>`))
assert.match(notFound, /<meta name="robots" content="noindex, nofollow"/)
assert.ok(!/rel="canonical"/.test(notFound), '404 document must not canonicalize to itself or the homepage')
assert.ok(notFound.includes('href="/testing/"') && notFound.includes('href="/testing/#/games"'), '404 navigation must return to the GitHub Pages /testing/ project path from any missing URL')
assert.ok(pacman404.includes('href="/testing/games/pacman/"') && pacman404.includes('href="/testing/games/pacman/style.css"') && !pacman404.includes('/arcade-game/'), 'bundled Pac-Man 404 paths must resolve from arbitrary missing paths under the project-site prefix')

assert.ok(gamePlayerSource.includes('getLeaderboard(scoreBoardId, 5, { includeCurrentRoles: true })'), 'game panels request current leaderboard roles')
assert.ok(gamePlayerSource.includes('role={entry.role}') && !gamePlayerSource.includes('entry.uid === profile?.uid ? profile?.role : entry.role'), 'game-panel badges use the hydrated entry role instead of a possibly stale local profile')
assert.ok(avatarSource.includes('role-badge-'), 'leaderboard avatars render their supplied current role')
assert.ok(roleCssSource.includes('.role-badge-viewer { color:#72e2ff; border-color:#3bd6ff; background:#123543;') && roleCssSource.includes('.role-badge-admin { color:#e1c7ff; border-color:#b388ff; background:#35244b;'), 'viewer/admin role badges use opaque solid fills')
assert.ok(pdfViewerSource.includes("res.headers.get('content-length')") && pdfViewerSource.includes('setBytesDownloaded(received)'), 'PDF transfer counts response bytes and uses the reported total when available')
assert.ok(pdfViewerSource.includes('Downloaded ${downloadedLabel} of ${totalLabel}') && pdfViewerSource.includes('total size unavailable'), 'PDF transfer status reports actual downloaded-versus-total bytes or explicitly reports an unknown total')
assert.ok(!pdfViewerSource.includes('Math.random') && !pdfViewerSource.includes('setInterval'), 'PDF progress contains no synthetic timer-based advancement')

assert.ok(license.includes('Arcade Hub Proprietary Project License — Personal Use Only'))
assert.ok(license.includes('Copyright (c) 2026 bittuhere'))
assert.ok(license.includes('All rights reserved.'), 'proprietary license must state all rights reserved')
assert.ok(layoutSource.includes('new Date().getFullYear()'), 'footer copyright year must be dynamic')
assert.ok(layoutSource.includes('All rights reserved.'), 'footer copyright must include all-rights-reserved wording')
assert.ok(layoutSource.includes('<Link to="/license">Source license</Link>'), 'source license must open inside the app router')
assert.equal((layoutSource.match(/target="_blank" rel="noopener noreferrer"/g) || []).length, 0, 'all legal footer links stay inside the app')
assert.ok(layoutSource.includes('<Link to="/third-party-notices">Third-party notices</Link>'))
assert.ok(!layoutSource.includes('./legal-document.html?doc=notices'))
const appSource = readFileSync(resolve('src/App.jsx'), 'utf8')
const licensePageSource = readFileSync(resolve('src/pages/License.jsx'), 'utf8')
assert.match(appSource, /path="\/license" element=\{<License \/>\}/, 'license route must render inside the React app')
assert.ok(licensePageSource.includes('className="prose license-page-content"'), 'license page must use the existing styled policy-page prose')
assert.match(appSource, /path="\/third-party-notices" element=\{<ThirdPartyNotices \/>\}/, 'third-party notices must have an in-app route')
assert.ok(noticesPageSource.includes('THIRD_PARTY_NOTICES.txt') && noticesPageSource.includes('noticesMarkdown'), 'third-party notices must render inside the React app')
assert.ok(licensePageSource.includes("../../LICENSE?raw") && !licensePageSource.includes('fetch('), 'license text is bundled from the canonical source to avoid route-relative fetch failures')
assert.ok(noticesPageSource.includes("../../THIRD_PARTY_NOTICES.md?raw") && !noticesPageSource.includes('fetch('), 'notices text is bundled from the canonical source to avoid route-relative fetch failures')
for (const [name, source] of [['email signup', signupSource], ['Google profile completion', completeProfileSource]]) {
  assert.ok(source.includes('registrationBootstrapStatus') && source.includes('operatorCode'), `${name} must support one-time bootstrap-code claim`)
  assert.ok(source.includes('maxLength={40}'), `${name} must accept the complete 40-character code`)
}
assert.ok(licensePageSource.includes('/third-party-notices'), 'license references must link back into the app')
assert.ok(licensePageSource.includes('LICENSE.txt'), 'in-app license must load the canonical public license copy')
assert.ok(license.includes('private, personal, non-commercial use'))
assert.ok(license.includes('prior written permission'))
assert.ok(license.includes('All rights not expressly granted above are reserved'))
assert.ok(!license.includes('PolyForm'), 'the old license must not remain in the published copy')
assert.ok(license.includes('The complete original Arcade Hub source repository is not publicly released'))
assert.ok(notices.includes('The complete original Arcade Hub source repository is not publicly released'))
assert.ok(notices.includes('does **not** relicense third-party code'))
assert.ok(notices.includes('Each third-party component remains under its own license or terms'))
assert.ok(notices.includes('Minecraft / Eaglercraft'))
assert.equal(read('LICENSE.txt'), readFileSync(resolve('public/LICENSE.txt'), 'utf8'), 'deployed plain-text license copy must match the public source copy')
assert.equal(read('THIRD_PARTY_NOTICES.txt'), readFileSync(resolve('public/THIRD_PARTY_NOTICES.txt'), 'utf8'), 'deployed third-party notices must match the public source copy')
assert.equal(SHARED_DATA_CACHE_MAX_BYTES, 7 * 1024 * 1024)
assert.equal(SHARED_DATA_CACHE_TTL_MS, 6_000)
assert.ok(sharedCacheSource.includes('SHARED_DATA_CACHE_MAX_BYTES = 7 * 1024 * 1024') && sharedCacheSource.includes('SHARED_DATA_CACHE_TTL_MS = 6_000'), 'shared profile cache must use the requested byte and freshness bounds')
assert.ok(dmDataSource.includes('sharedDataCache.getOrLoad(`profile:${id}`'), 'profile reads must reuse the shared short-lived cache')
assert.equal(appPackage.license, 'SEE LICENSE IN LICENSE')
assert.equal(appLock.packages[''].license, appPackage.license, 'main package-lock license metadata must match package.json')
assert.equal(serverPackage.license, 'SEE LICENSE IN ../LICENSE')
assert.equal(serverLock.packages[''].license, serverPackage.license, 'server package-lock license metadata must match package.json')
assert.equal(license, readFileSync(resolve('LICENSE'), 'utf8'), 'published license must match the repository license')
assert.equal(notices, readFileSync(resolve('THIRD_PARTY_NOTICES.md'), 'utf8'), 'published notices must match repository notices')

for (const file of [
  'favicon.ico', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png',
  'LICENSE.txt', 'THIRD_PARTY_NOTICES.txt', 'legal-document.html', '404.html', '.nojekyll',
  '.well-known/security.txt', 'robots.txt', 'sitemap.xml', 'manifest.webmanifest',
]) exists(file)
const legalViewer = read('legal-document.html')
assert.ok(legalViewer.includes('<meta charset="utf-8"'), 'legal-document viewer must declare UTF-8')
assert.ok(legalViewer.includes('fetch(selected.file)'), 'legal-document viewer must display the canonical public text files')
const socialPath = 'assets/og-arcade-hub.jpg'
exists(socialPath)
const socialBytes = readFileSync(resolve(root, socialPath))
assert.ok(socialBytes.length > 50_000, 'social preview should not be an empty/tiny placeholder')
assert.equal(socialBytes[0], 0xff)
assert.equal(socialBytes[1], 0xd8)
assert.ok(socialBytes.at(-2) === 0xff && socialBytes.at(-1) === 0xd9, 'social preview must be a complete JPEG')
assert.ok(statSync(resolve(root, socialPath)).size < 200_000, 'social preview should remain optimized while keeping the full 1200×630 artwork')

const security = read('.well-known/security.txt')
assert.ok(security.includes('Contact: mailto:'))
assert.ok(security.includes(`Canonical: ${siteUrl}.well-known/security.txt`))

console.log('Site smoke passed: GitHub Pages project-site build/origin, Eaglercraft 26.4 assets/native Friends & Messages UI without a host overlay, secure optional gateway/token contracts, project-aware auth/push links, role badges/leaderboard previews, truthful PDF transfer UI, canonical metadata, host documentation/demo-PDF origin, legal routes, signup/security contracts, PWA assets, project-relative 404 routes, sitemap/robots, and security.txt.')
