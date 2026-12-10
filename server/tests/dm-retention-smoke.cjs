'use strict'

const assert = require('node:assert/strict')

process.env.DM_RETENTION_MESSAGE_LIMIT = '100'
process.env.DM_RETENTION_PREVIEW_LIMIT = '1'
const { createDirectMessageRetentionSweep } = require('../direct-message-retention')

const DAY = 24 * 60 * 60 * 1000
const now = Date.now()
const cutoff = now - 15 * DAY

function stamp(ms) { return { toMillis: () => ms, ms } }
function makeDoc(path, data) { return { ref: { path }, data: () => data } }

function fakeFirestore({ messages = [], chats = [], failMessageQuery = null } = {}) {
  const queries = []
  const docsByPath = new Map([...messages, ...chats].map((item) => [item.ref.path, item]))
  const state = { messages, chats, queries, deleted: [], updated: [] }

  function source(kind) { return kind === 'messages' ? state.messages : state.chats }

  function makeQuery(kind, name) {
    const query = { kind, name, filters: [], ordered: null, max: Infinity, cursorPath: null }
    const api = {
      where(field, op, value) { query.filters.push({ field, op, value }); return api },
      orderBy(field, direction) { query.ordered = { field, direction }; return api },
      limit(value) { query.max = value; return api },
      startAfter(doc) { query.cursorPath = doc.ref.path; return api },
      async get() {
        queries.push({ ...query })
        if (kind === 'group' && failMessageQuery) throw failMessageQuery
        let items = source(name).filter((item) => query.filters.every(({ field, op, value }) => {
          const actual = item.data()[field]
          const actualMs = actual?.ms ?? actual?.toMillis?.() ?? actual
          const valueMs = value?.ms ?? value?.toMillis?.() ?? value
          if (op === '<=') return actualMs <= valueMs
          return false
        }))
        if (query.ordered) {
          const field = query.ordered.field
          items = items.slice().sort((a, b) => {
            const av = a.data()[field]?.ms ?? a.data()[field]?.toMillis?.() ?? a.data()[field]
            const bv = b.data()[field]?.ms ?? b.data()[field]?.toMillis?.() ?? b.data()[field]
            return av - bv
          })
        }
        if (query.cursorPath) {
          const index = items.findIndex((item) => item.ref.path === query.cursorPath)
          if (index >= 0) items = items.slice(index + 1)
        }
        const page = items.slice(0, query.max)
        return { docs: page, size: page.length, empty: page.length === 0 }
      },
    }
    return api
  }

  const store = {
    collectionGroup(name) { return makeQuery('group', name) },
    collection(name) { return makeQuery('collection', name) },
    batch() {
      const operations = []
      return {
        delete(ref) { operations.push({ type: 'delete', ref }); return this },
        update(ref, data) { operations.push({ type: 'update', ref, data }); return this },
        async commit() {
          for (const operation of operations) {
            const item = docsByPath.get(operation.ref.path)
            if (!item) continue
            if (operation.type === 'delete') {
              state.deleted.push(operation.ref.path)
              state.messages.splice(state.messages.indexOf(item), 1)
              state.chats.splice(state.chats.indexOf(item), 1)
              docsByPath.delete(operation.ref.path)
            } else {
              Object.assign(item.data(), operation.data)
              state.updated.push(operation.ref.path)
            }
          }
        },
      }
    },
  }
  return { store, state }
}

function makeAdmin(store) {
  const firestore = () => store
  firestore.Timestamp = { fromMillis: (ms) => stamp(ms) }
  return { firestore }
}

async function main() {
  const old = cutoff - DAY
  const newerOld = old + 1
  const expired = makeDoc('directChats/chat-a/messages/expired', { createdAt: stamp(old) })
  const unrelated = makeDoc('mailboxes/user-a/messages/old', { createdAt: stamp(old) })
  const fresh = makeDoc('directChats/chat-b/messages/fresh', { createdAt: stamp(now - DAY) })
  const emptyOldChat = makeDoc('directChats/chat-empty', { lastMessage: '', lastMessageAt: stamp(old) })
  const oldChat1 = makeDoc('directChats/chat-old-1', { lastMessage: 'New message', lastMessageAt: stamp(newerOld) })
  const oldChat2 = makeDoc('directChats/chat-old-2', { lastMessage: 'New message', lastMessageAt: stamp(newerOld + 1) })
  const freshChat = makeDoc('directChats/chat-fresh', { lastMessage: 'New message', lastMessageAt: stamp(now - DAY) })

  const { store, state } = fakeFirestore({
    messages: [expired, unrelated, fresh],
    chats: [emptyOldChat, oldChat1, oldChat2, freshChat],
  })
  const logs = { info: [], warn: [], error: [] }
  const logger = Object.fromEntries(Object.entries(logs).map(([key, list]) => [key, (...args) => list.push(args.join(' '))]))
  const sweep = createDirectMessageRetentionSweep({ admin: makeAdmin(store), logger, now: () => now })

  const first = await sweep()
  assert.equal(first.messages, 1, 'expired direct message is deleted')
  assert.deepEqual(state.deleted, ['directChats/chat-a/messages/expired'])
  assert.equal(state.messages.includes(unrelated), true, 'other collection-group messages are not deleted')
  assert.equal(state.messages.includes(fresh), true, 'fresh direct messages are preserved')
  assert.equal(first.previews, 0, 'first cursor page has an already-empty preview')
  assert.equal(first.estimatedDocumentReads, 3, 'one query read per returned document plus one for the empty preview page')
  assert.equal(state.queries[0].name, 'messages')
  assert.deepEqual(state.queries[0].filters.map(({ field, op }) => [field, op]), [['createdAt', '<=']])
  assert.equal(state.queries[0].max, 100)

  const second = await sweep()
  assert.equal(second.previews, 1, 'cursor advances beyond the empty preview and clears the next stale one')
  assert.equal(oldChat1.data().lastMessage, '')
  assert.equal(oldChat2.data().lastMessage, 'New message', 'preview write cap is one per sweep')
  assert.equal(second.previewLimit, 1)
  assert.equal(state.queries[3].cursorPath, 'directChats/chat-empty')

  const third = await sweep()
  assert.equal(third.previews, 1, 'the next old preview is processed on the next bounded page')
  assert.equal(oldChat2.data().lastMessage, '')
  assert.equal(freshChat.data().lastMessage, 'New message', 'fresh previews are preserved')
  assert.equal(logs.info.length, 3, 'each run reports its bounded usage summary')

  const detailedError = {
    code: 9,
    name: 'Error',
    message: '9 FAILED_PRECONDITION: The query requires a COLLECTION_GROUP_ASC index for messages.createdAt',
    details: 'https://console.firebase.google.com/project/test/firestore/indexes',
  }
  const failing = fakeFirestore({ failMessageQuery: detailedError })
  const errorLogs = { error: [] }
  const failingSweep = createDirectMessageRetentionSweep({
    admin: makeAdmin(failing.store),
    logger: { info() {}, warn() {}, error: (...args) => errorLogs.error.push(args.join(' ')) },
    now: () => now,
  })
  const failed = await failingSweep()
  assert.equal(failed.failed, true)
  assert.equal(failed.stage, 'message-query')
  assert.match(errorLogs.error[0], /COLLECTION_GROUP_ASC index/)
  assert.match(errorLogs.error[0], /https:\/\/console\.firebase\.google\.com/)

  console.log('Direct-message retention smoke passed: 15-day cutoff, bounded reads/deletes/updates, preview pagination, and detailed Firestore diagnostics.')
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
