'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { directMessagePushExcerpt } = require('../chat-filter')
const { createPushPreferenceService, shouldSuppressPushForMute } = require('../push-preferences')

class FakeStore {
  constructor() {
    this.docs = new Map([
      ['users/alice', { uid: 'alice', friendIds: ['bob'], banned: false }],
      ['users/bob', { uid: 'bob', friendIds: ['alice'], banned: false }],
      ['users/operator', { uid: 'operator', friendIds: ['alice'], role: 'operator', banned: false }],
    ])
  }
  doc(path) {
    const store = this
    return {
      path,
      async get() {
        const value = store.docs.get(path)
        return { exists: value !== undefined, data: () => value }
      },
    }
  }
  async runTransaction(callback) {
    const writes = []
    const tx = {
      get: (ref) => ref.get(),
      set: (ref, data, options = {}) => writes.push({ ref, data, options }),
    }
    const result = await callback(tx)
    for (const write of writes) {
      const previous = this.docs.get(write.ref.path) || {}
      this.docs.set(write.ref.path, write.options.merge ? { ...previous, ...structuredClone(write.data) } : structuredClone(write.data))
    }
    return result
  }
}

async function main() {
  const store = new FakeStore()
  const preferences = createPushPreferenceService({ store, now: () => 1234 })
  assert.deepEqual((await preferences.listMutedDirectMessageSenders('alice')).mutedDirectMessageSenders, [])
  const muted = await preferences.setMutedDirectMessageSender({ uid: 'alice', friendUid: 'bob', muted: true })
  assert.deepEqual(muted.mutedDirectMessageSenders, ['bob'])
  const saved = store.docs.get('pushPreferences/alice')
  assert.deepEqual(saved.mutedDirectMessageSenders, ['bob'])
  assert.equal(saved.updatedAt, 1234)
  assert.equal(shouldSuppressPushForMute({ type: 'direct-message', fromUid: 'bob' }, saved), true)
  assert.equal(shouldSuppressPushForMute({ type: 'direct-message', fromUid: 'operator' }, saved), false)
  assert.equal(shouldSuppressPushForMute({ type: 'admin-private', fromUid: 'bob' }, saved), false)
  assert.equal(shouldSuppressPushForMute({ type: 'admin-global', fromUid: 'bob' }, saved), false)
  assert.equal(shouldSuppressPushForMute({ type: 'game-invite', fromUid: 'bob' }, saved), false)
  assert.deepEqual((await preferences.listMutedDirectMessageSenders('alice')).mutedDirectMessageSenders, ['bob'])
  const unmuted = await preferences.setMutedDirectMessageSender({ uid: 'alice', friendUid: 'bob', muted: false })
  assert.deepEqual(unmuted.mutedDirectMessageSenders, [])
  assert.equal(shouldSuppressPushForMute({ type: 'direct-message', fromUid: 'bob' }, store.docs.get('pushPreferences/alice')), false)
  await assert.rejects(preferences.setMutedDirectMessageSender({ uid: 'alice', friendUid: 'operator', muted: true }), (error) => error.code === 'not-friends')
  await assert.rejects(preferences.setMutedDirectMessageSender({ uid: 'missing', friendUid: 'bob', muted: true }), (error) => error.code === 'profile-required')

  assert.equal(directMessagePushExcerpt('  Hello\tthere\r\nfriend\u202E  '), 'Hello there friend')
  assert.equal(directMessagePushExcerpt('   '), 'New message')
  const longExcerpt = directMessagePushExcerpt('🙂'.repeat(140))
  assert.equal(Array.from(longExcerpt).length, 120, 'push preview is truncated by Unicode code point')
  assert.equal(longExcerpt.endsWith('…'), true)
  assert.equal(directMessagePushExcerpt('a'.repeat(300), 999).length, 160, 'custom maximum remains hard-capped')

  const serverSource = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8')
  const dmSource = fs.readFileSync(path.join(__dirname, '..', 'direct-messages.js'), 'utf8')
  assert.equal((serverSource.match(/body:\s*directMessagePushExcerpt\(message\.text\)/g) || []).length, 1, 'server-side post-save delivery uses the safe message excerpt once')
  assert.ok(serverSource.includes('deliveryAckToken: message.deliveryAckToken'), 'push payload carries the per-message acknowledgement capability')
  assert.ok(serverSource.includes("app.post('/push/direct-message/ack'"), 'service-worker acknowledgement endpoint is registered')
  assert.ok(dmSource.includes('deliveryAckTokenHash') && dmSource.includes('matchesDeliveryAckToken'), 'Firestore stores only a hash of the one-message receipt capability')
  assert.ok(dmSource.includes("socket.on('dm:delivered'"), 'authenticated open-app receipts share the delivery tick path')
  assert.doesNotMatch(serverSource, /Open Arcade Hub to read it\./)

  console.log('Push-features smoke passed: per-friend DM muting, operator-notice exemption, and normalized/truncated excerpts.')
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
