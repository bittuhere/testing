import assert from 'node:assert/strict'
import { readFileSync, statSync, existsSync, readdirSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { runInNewContext } from 'node:vm'
import { resolve } from 'node:path'

const root = resolve('build')
const read = (relative) => readFileSync(resolve(root, relative), 'utf8')
const exists = (relative) => assert.ok(existsSync(resolve(root, relative)), `missing build/${relative}`)
const siteUrl = 'https://bittuhere.github.io/'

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
const dmServerSource = readFileSync(resolve('server/direct-messages.js'), 'utf8')
const noticesPageSource = readFileSync(resolve('src/pages/ThirdPartyNotices.jsx'), 'utf8')
const signupSource = readFileSync(resolve('src/pages/Signup.jsx'), 'utf8')
const completeProfileSource = readFileSync(resolve('src/pages/CompleteProfile.jsx'), 'utf8')
const serverSource = readFileSync(resolve('server/index.js'), 'utf8')
const sitemap = read('sitemap.xml')
const robots = read('robots.txt')
const license = read('LICENSE.txt')
const notices = read('THIRD_PARTY_NOTICES.txt')
const notFound = read('404.html')
const layoutSource = readFileSync(resolve('src/components/Layout.jsx'), 'utf8')
const appPackage = JSON.parse(readFileSync(resolve('package.json'), 'utf8'))
const appLock = JSON.parse(readFileSync(resolve('package-lock.json'), 'utf8'))
const serverPackage = JSON.parse(readFileSync(resolve('server/package.json'), 'utf8'))
const serverLock = JSON.parse(readFileSync(resolve('server/package-lock.json'), 'utf8'))

assert.match(index, /<title>Arcade Hub — Free Online Arcade Games &amp; Multiplayer<\/title>/)
assert.ok(index.includes(`<link rel="canonical" href="${siteUrl}"`), 'canonical URL must match the production origin')
assert.ok(index.includes('<meta name="author" content="bittuhere"'), 'public author metadata must use the online name')
assert.ok(index.includes(`<meta property="og:url" content="${siteUrl}"`), 'Open Graph URL must match the production origin')
assert.ok(index.includes(`<meta property="og:image" content="${siteUrl}assets/og-arcade-hub.jpg"`), 'Open Graph image must be absolute and canonical')
assert.ok(index.includes('<meta property="og:image:width" content="1200"'), 'Open Graph width must be set')
assert.ok(index.includes('<meta property="og:image:height" content="630"'), 'Open Graph height must be set')
assert.ok(index.includes('<meta name="twitter:card" content="summary_large_image"'), 'Twitter card must use a large image')
assert.ok(!index.includes('yourdomain.com'), 'placeholder site URLs must not ship')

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
assert.ok(dmPageSource.includes('onContextMenu=') && dmPageSource.includes('onTouchStart='), 'message timestamps must open on desktop right-click and mobile long-press')
assert.ok(dmPageSource.includes('CheckCheck') && dmPageSource.includes('direct-message-ticks'), 'the DM UI must render WhatsApp-style sent/delivered/read ticks')
assert.ok(dmPageSource.includes('const delivered = read || Number(message.deliveredAt) > 0'), 'double ticks require a recipient delivery/read receipt')
assert.ok(dmPageSource.includes('Number(message.createdAt) < Number(receipt.messageAt)'), 'timestamp fallback must not mark same-millisecond later messages read')
assert.ok(!dmPageSource.includes('!message.deliveryRequiresAck'), 'lack of a required receipt must never be interpreted as delivered')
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
assert.ok(robots.includes(`Sitemap: ${siteUrl}sitemap.xml`))
assert.ok(sitemap.includes(`<loc>${siteUrl}</loc>`))
assert.match(notFound, /<meta name="robots" content="noindex, nofollow"/)
assert.ok(!/rel="canonical"/.test(notFound), '404 document must not canonicalize to itself or the homepage')

assert.ok(license.includes('Arcade Hub Proprietary License — Personal Use Only'))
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
assert.ok(noticesPageSource.includes('THIRD_PARTY_NOTICES.txt') && noticesPageSource.includes('renderLicense(notices)'), 'third-party notices must render inside the React app')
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
assert.ok(notices.includes('proprietary license for original Arcade Hub work does not grant rights to the Minecraft/Eaglercraft bundle'))
assert.ok(notices.includes('Minecraft / Eaglercraft'))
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

console.log('Site smoke passed: canonical metadata, in-app license/notices routes, signup bootstrap-code fields, receipt-based DM ticks and timestamp gestures, service-worker DM acknowledgements, PWA push contracts, icons, 404, sitemap/robots, and security.txt.')
