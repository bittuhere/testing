'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const { createRequire } = require('node:module')
const serverDir = path.resolve(__dirname, '..')
const projectRequire = createRequire(path.join(serverDir, 'package.json'))
const directMessagesPath = path.join(serverDir, 'direct-messages.js')
const QUEUE_ENV_KEYS = [
  'DM_PENDING_MAX_MESSAGES', 'DM_PENDING_MAX_BYTES',
  'DM_CACHE_MAX_CHATS', 'DM_CACHE_MAX_MESSAGES', 'DM_CACHE_MAX_BYTES',
  'DM_FLUSH_COUNT', 'DM_FLUSH_INTERVAL_MS',
]
const { RateLimiterMemory } = projectRequire('rate-limiter-flexible')
// Isolate queue testing from production rate limits; rate limiting has its own smoke.
RateLimiterMemory.prototype.consume = async function () { return { remainingPoints: 1 } }

function deferred() {
  let resolve
  const promise = new Promise((r) => { resolve = r })
  return { promise, resolve }
}

function createFakeAdmin({ holdFirstCommit = false } = {}) {
  const docs = new Map()
  docs.set('users/alice', { uid: 'alice', username: 'alice', avatarColor: '#FFB400', friendIds: ['bobby'], banned: false })
  docs.set('users/bobby', { uid: 'bobby', username: 'bobby', avatarColor: '#3BD6FF', friendIds: ['alice'], banned: false })
  const commits = []
  const firstCommit = deferred()
  let firstCommitUsed = false
  const snap = (ref) => ({
    id: ref.id,
    ref,
    exists: docs.has(ref.path),
    data: () => docs.get(ref.path),
  })
  const store = {
    doc(path) {
      return {
        path,
        id: path.split('/').at(-1),
        async get() { return snap(this) },
      }
    },
    async runTransaction(fn) {
      const writes = []
      const result = await fn({
        get: async (ref) => snap(ref),
        set: (ref, value, options = {}) => writes.push({ ref, value, options }),
      })
      for (const write of writes) {
        const previous = docs.get(write.ref.path) || {}
        docs.set(write.ref.path, write.options.merge ? { ...previous, ...write.value } : write.value)
      }
      return result
    },
    batch() {
      const writes = []
      const updates = []
      return {
        set(ref, value) { writes.push({ path: ref.path, value }); return this },
        update(ref, value) { updates.push({ path: ref.path, value }); return this },
        async commit() {
          const entry = { writes, updates }
          commits.push(entry)
          if (holdFirstCommit && !firstCommitUsed) {
            firstCommitUsed = true
            await firstCommit.promise
          }
          for (const write of writes) docs.set(write.path, write.value)
          for (const update of updates) docs.set(update.path, { ...(docs.get(update.path) || {}), ...update.value })
          return { writeTime: new Date() }
        },
      }
    },
  }
  const firestore = () => store
  firestore.Timestamp = { fromMillis: (ms) => new Date(ms) }
  firestore.FieldValue = { serverTimestamp: () => new Date() }
  return {
    admin: { firestore }, docs, commits,
    releaseFirstCommit: () => firstCommit.resolve(),
  }
}

function makeSocket(uid, username) {
  const handlers = new Map()
  const socket = {
    id: `socket-${uid}`,
    data: { uid, username },
    handlers,
    on: (event, handler) => handlers.set(event, handler),
    join() {}, leave() {}, emit() {},
    to: () => ({ emit() {} }),
  }
  return socket
}

function loadService(env, holdFirstCommit = false) {
  for (const key of QUEUE_ENV_KEYS) {
    if (Object.prototype.hasOwnProperty.call(env, key)) process.env[key] = String(env[key])
    else delete process.env[key]
  }
  const fake = createFakeAdmin({ holdFirstCommit })
  const events = []
  const io = { to: (room) => ({ emit: (event, payload) => events.push({ room, event, payload }) }) }
  delete require.cache[directMessagesPath]
  const { createDirectMessageService } = require(directMessagesPath)
  const service = createDirectMessageService({
    admin: fake.admin,
    io,
    logger: { error() {}, warn() {}, info() {} },
  })
  const socket = makeSocket('alice', 'alice')
  service.attachSocket(socket)
  return { ...fake, service, socket, events }
}

async function send(socket, text = 'hello') {
  const handler = socket.handlers.get('dm:send')
  assert.equal(typeof handler, 'function')
  let response
  await handler({ friendUid: 'bobby', text }, (value) => { response = value })
  assert.ok(response, 'dm:send returned an acknowledgement')
  return response
}

async function finish(loaded) {
  loaded.releaseFirstCommit()
  await loaded.service.flushPending('test-release')
  const shutdown = await loaded.service.flushOnShutdown(2000)
  assert.equal(shutdown.flushed, true)
  assert.equal(shutdown.pendingMessages, 0)
  assert.equal(shutdown.pendingBytes, 0)
}

;(async () => {
  const common = { DM_FLUSH_COUNT: 50, DM_FLUSH_INTERVAL_MS: 30000 }

  // Default count cap: hold the first Firestore commit so the queue cannot
  // drain while it fills to the documented 400-message limit.
  const countTest = loadService({ ...common, DM_PENDING_MAX_BYTES: 4194304 }, true)
  for (let i = 0; i < 400; i++) assert.equal((await send(countTest.socket, `count-${i}`)).ok, true)
  assert.equal(countTest.commits.length, 1)
  assert.equal(countTest.commits[0].writes.length, 50)
  assert.equal(countTest.service.stats().pendingMessages, 400)
  const countRejected = await send(countTest.socket, 'over-count-cap')
  assert.equal(countRejected.ok, false)
  assert.equal(countRejected.code, 'write-queue-full')
  assert.equal(countTest.service.stats().pendingMessages, 400)
  await finish(countTest)
  assert.deepEqual(countTest.commits.map((batch) => batch.writes.length), Array(8).fill(50))

  // Byte cap: use maximum-size valid text and hold Firestore's first commit.
  const byteTest = loadService({ ...common, DM_PENDING_MAX_MESSAGES: 400, DM_PENDING_MAX_BYTES: 524288 }, true)
  let byteAccepted = 0
  let byteRejection
  for (let i = 0; i < 400; i++) {
    const response = await send(byteTest.socket, `${String(i).padStart(3, '0')}${'x'.repeat(497)}`)
    if (!response.ok) { byteRejection = response; break }
    byteAccepted++
  }
  assert.ok(byteRejection, 'the byte cap rejected a message before the count cap')
  assert.equal(byteRejection.code, 'write-queue-full')
  assert.ok(byteAccepted > 50 && byteAccepted < 400, `expected byte cap between limits; accepted ${byteAccepted}`)
  assert.ok(byteTest.service.stats().pendingBytes <= 524288)
  assert.equal(byteTest.service.stats().pendingMessages, byteAccepted)
  await finish(byteTest)

  // Chunking: 120 queued messages are committed as 50 + 50 + 20.
  const chunkTest = loadService({ ...common, DM_PENDING_MAX_MESSAGES: 400, DM_PENDING_MAX_BYTES: 4194304 }, true)
  for (let i = 0; i < 120; i++) assert.equal((await send(chunkTest.socket, `chunk-${i}`)).ok, true)
  assert.equal(chunkTest.commits.length, 1)
  assert.equal(chunkTest.service.stats().pendingMessages, 120)
  await finish(chunkTest)
  assert.deepEqual(chunkTest.commits.map((batch) => batch.writes.length), [50, 50, 20])
  assert.ok(chunkTest.commits.every((batch) => batch.writes.length <= 50))

  // Graceful shutdown: one message below the periodic flush threshold is still persisted.
  const shutdownTest = loadService({ ...common, DM_PENDING_MAX_MESSAGES: 400, DM_PENDING_MAX_BYTES: 4194304 }, false)
  assert.equal((await send(shutdownTest.socket, 'shutdown-flush')).ok, true)
  assert.equal(shutdownTest.service.stats().pendingMessages, 1)
  assert.equal(shutdownTest.commits.length, 0)
  const shutdownResult = await shutdownTest.service.flushOnShutdown(2000)
  assert.equal(shutdownResult.flushed, true)
  assert.equal(shutdownResult.pendingMessages, 0)
  assert.deepEqual(shutdownTest.commits.map((batch) => batch.writes.length), [1])

  // A recipient opening the thread writes a durable read cursor and sends the
  // updated receipt to both participants' conversation lists.
  const receiptTest = loadService({ ...common, DM_PENDING_MAX_MESSAGES: 400, DM_PENDING_MAX_BYTES: 4194304 }, false)
  const peerSocket = makeSocket('bobby', 'bobby')
  receiptTest.service.attachSocket(peerSocket)
  const sent = await send(receiptTest.socket, 'receipt-test-message')
  assert.equal(sent.ok, true)
  await new Promise((resolve) => setTimeout(resolve, 5))
  const newest = await send(receiptTest.socket, 'newest-receipt-test-message')
  assert.equal(newest.ok, true)
  assert.ok(newest.message.createdAt > sent.message.createdAt, 'the monotonic-cursor test uses messages with distinct timestamps')
  const chatId = sent.message.chatId
  assert.equal(newest.message.chatId, chatId)
  await receiptTest.service.flushPending('receipt-test')
  const readHandler = peerSocket.handlers.get('dm:read')
  assert.equal(typeof readHandler, 'function')
  let readResult
  await readHandler({ chatId, messageId: newest.message.id }, (value) => { readResult = value })
  assert.equal(readResult?.ok, true)
  assert.equal(readResult.chat.readReceipts.bobby.messageId, newest.message.id)
  await readHandler({ chatId, messageId: sent.message.id }, (value) => { readResult = value })
  assert.equal(readResult?.ok, true)
  assert.equal(readResult.chat.readReceipts.bobby.messageId, newest.message.id, 'an out-of-order older read cannot regress the durable cursor')
  const savedChat = receiptTest.docs.get(`directChats/${chatId}`)
  assert.equal(savedChat.lastMessageId, newest.message.id)
  assert.equal(savedChat.readReceipts.bobby.messageId, newest.message.id)
  assert.ok(receiptTest.events.some((event) => event.room === 'uid:alice'
    && event.event === 'dm:chat-updated'
    && event.payload.readReceipts?.bobby?.messageId === newest.message.id), 'sender inbox receives the updated seen receipt')
  await receiptTest.service.flushOnShutdown(2000)

  console.log(`DM queue smoke passed: default count cap (400), byte cap (${byteAccepted} x 500-char messages), 50-item chunking (50/50/20), shutdown flush, durable read receipts, and monotonic cursor ordering.`)
})().catch((error) => { console.error(error); process.exitCode = 1 })
