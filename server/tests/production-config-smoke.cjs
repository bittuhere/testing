'use strict'

const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const path = require('node:path')

const serverDir = path.resolve(__dirname, '..')
function runWith(env) {
  return spawnSync(process.execPath, ['-e', "require('./index.js')"], {
    cwd: serverDir,
    encoding: 'utf8',
    timeout: 5000,
    env: { ...process.env, PORT: '0', ...env },
  })
}

const missingCredentials = runWith({
  NODE_ENV: 'production',
  ALLOWED_ORIGINS: 'https://bittuhere.github.io',
  FIREBASE_SERVICE_ACCOUNT_JSON: '',
})
assert.notEqual(missingCredentials.status, 0, 'production must refuse to boot without Firebase Admin credentials')
assert.match(missingCredentials.stderr, /FIREBASE_SERVICE_ACCOUNT_JSON is required in production/)

const wildcardCors = runWith({
  NODE_ENV: 'production',
  ALLOWED_ORIGINS: '*',
  FIREBASE_SERVICE_ACCOUNT_JSON: '',
})
assert.notEqual(wildcardCors.status, 0, 'production must refuse wildcard CORS')
assert.match(wildcardCors.stderr, /Wildcard ALLOWED_ORIGINS is forbidden in production/)

const invalidCredentials = runWith({
  NODE_ENV: 'production',
  ALLOWED_ORIGINS: 'https://bittuhere.github.io',
  FIREBASE_SERVICE_ACCOUNT_JSON: 'not-valid-json',
})
assert.notEqual(invalidCredentials.status, 0, 'production must refuse malformed Firebase Admin credentials')
assert.match(invalidCredentials.stderr, /could not parse service-account JSON/)

console.log('ok: production startup fails closed without Firebase Admin credentials')
console.log('ok: production startup rejects wildcard CORS')
console.log('ok: production startup rejects malformed Firebase Admin credentials')
