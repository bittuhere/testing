import assert from 'node:assert/strict'
import { readFileSync, statSync, existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve('build')
const read = (relative) => readFileSync(resolve(root, relative), 'utf8')
const exists = (relative) => assert.ok(existsSync(resolve(root, relative)), `missing build/${relative}`)
const siteUrl = 'https://bittuhere.github.io/'
const index = read('index.html')
const manifest = JSON.parse(read('manifest.webmanifest'))
const sitemap = read('sitemap.xml')
const robots = read('robots.txt')
const license = read('LICENSE.txt')
const notices = read('THIRD_PARTY_NOTICES.txt')
const notFound = read('404.html')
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

assert.equal(manifest.name, 'Arcade Hub')
assert.equal(manifest.start_url, './')
assert.equal(manifest.scope, './')
assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512'))
assert.ok(robots.includes(`Sitemap: ${siteUrl}sitemap.xml`))
assert.ok(sitemap.includes(`<loc>${siteUrl}</loc>`))
assert.match(notFound, /<meta name="robots" content="noindex, nofollow"/)
assert.ok(!/rel="canonical"/.test(notFound), '404 document must not canonicalize to itself or the homepage')

assert.ok(license.includes('Arcade Hub Proprietary License — Personal Use Only'))
assert.ok(license.includes('Copyright (c) 2026 bittuhere'))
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
  'LICENSE.txt', 'THIRD_PARTY_NOTICES.txt', '404.html', '.nojekyll',
  '.well-known/security.txt', 'robots.txt', 'sitemap.xml', 'manifest.webmanifest',
]) exists(file)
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

console.log('Site smoke passed: root canonical/social metadata, author branding, proprietary license metadata/copies, manifest, icons, 404, sitemap/robots, and security.txt.')
