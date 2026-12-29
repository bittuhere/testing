'use strict'

const crypto = require('crypto')
const { RateLimiterMemory } = require('rate-limiter-flexible')
const { filterChatText } = require('./chat-filter')

const RETENTION_MS = 15 * 24 * 60 * 60 * 1000
const HISTORY_LIMIT = 50
const CHAT_LIST_LIMIT = 100
const MAX_TEXT_LENGTH = 500
const MAX_REPLY_PREVIEW_LENGTH = 220
const REACTION_EMOJIS = Object.freeze(['👍', '❤️', '😂', '🔥'])
const REACTION_EMOJI_SET = new Set(REACTION_EMOJIS)
const MAX_BATCH_MESSAGES = 50
const MAX_BATCH_BYTES = 900 * 1024 // Leave margin beneath Firestore's 1 MiB request limit.
const PENDING_MAX_MESSAGES = envInt('DM_PENDING_MAX_MESSAGES', 400, 50, 2000)
const PENDING_MAX_BYTES = envInt('DM_PENDING_MAX_BYTES', 4 * 1024 * 1024, 512 * 1024, 8 * 1024 * 1024)
const HOT_CACHE_MAX_CHATS = envInt('DM_CACHE_MAX_CHATS', 40, 5, 100)
const HOT_CACHE_MAX_MESSAGES = envInt('DM_CACHE_MAX_MESSAGES', 2000, 100, 5000)
const HOT_CACHE_MAX_BYTES = envInt('DM_CACHE_MAX_BYTES', 4 * 1024 * 1024, 512 * 1024, 16 * 1024 * 1024)
const FLUSH_COUNT = envInt('DM_FLUSH_COUNT', 25, 1, MAX_BATCH_MESSAGES)
const FLUSH_INTERVAL_MS = envInt('DM_FLUSH_INTERVAL_MS', 2500, 500, 30_000)
const FLUSH_RETRY_MAX_MS = 30_000

function envInt(name, fallback, min, max) {
  const value = Number.parseInt(process.env[name] || '', 10)
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback
}

function toMillis(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (value && typeof value.toMillis === 'function') return value.toMillis()
  if (value instanceof Date) return value.getTime()
  return 0
}

function chatIdFor(a, b) {
  return [String(a), String(b)].sort().map((part) => `${part.length}_${part}`).join('__')
}

function userRoom(uid) { return `uid:${uid}` }
function dmRoom(chatId) { return `dm:${chatId}` }
function presenceRoom(uid) { return `presence:${uid}` }

function normalizeChat(id, data, now = Date.now()) {
  const lastMessageAt = toMillis(data.lastMessageAt)
  const freshPreview = Number.isFinite(lastMessageAt) && lastMessageAt > now - RETENTION_MS
  const members = Array.isArray(data.members) ? data.members.map(String) : []
  const readReceipts = {}
  for (const uid of members) {
    const receipt = data.readReceipts?.[uid]
    if (!receipt || typeof receipt !== 'object') continue
    readReceipts[uid] = {
      messageId: String(receipt.messageId || '').slice(0, 160),
      messageAt: toMillis(receipt.messageAt),
      readAt: toMillis(receipt.readAt),
    }
  }
  return {
    id,
    members,
    lastMessage: freshPreview ? String(data.lastMessage || '').slice(0, 180) : '',
    lastSenderUid: freshPreview ? String(data.lastSenderUid || '') : '',
    lastMessageId: freshPreview ? String(data.lastMessageId || '').slice(0, 160) : '',
    lastMessageAt,
    readReceipts,
    createdAt: toMillis(data.createdAt) || now,
    updatedAt: toMillis(data.updatedAt) || toMillis(data.createdAt) || now,
  }
}

function normalizeReactions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const entries = []
  for (const [uid, rawEmojis] of Object.entries(value).slice(0, 2)) {
    if (!uid || uid.length > 128 || !Array.isArray(rawEmojis)) continue
    const emojis = [...new Set(rawEmojis.map(String).filter((emoji) => REACTION_EMOJI_SET.has(emoji)))].slice(0, REACTION_EMOJIS.length)
    if (emojis.length) entries.push([uid, emojis])
  }
  return Object.fromEntries(entries)
}

function toggleReaction(reactions, uid, emoji) {
  const current = normalizeReactions(reactions)
  const own = current[String(uid)] || []
  const nextOwn = own.includes(emoji) ? own.filter((item) => item !== emoji) : [...own, emoji]
  if (nextOwn.length) current[String(uid)] = nextOwn
  else delete current[String(uid)]
  return current
}

function normalizeMessage(id, chatId, data, now = Date.now()) {
  const createdAt = toMillis(data.createdAt)
  const expiresAt = toMillis(data.expiresAt) || (createdAt ? createdAt + RETENTION_MS : 0)
  return {
    id: String(id),
    chatId: String(chatId),
    senderUid: String(data.senderUid || ''),
    senderName: String(data.senderName || 'player').slice(0, 20),
    avatarColor: String(data.avatarColor || '#3BD6FF').slice(0, 16),
    text: String(data.text || '').slice(0, MAX_TEXT_LENGTH),
    createdAt,
    expiresAt,
    pending: !!data.pending,
    flagged: !!data.flagged,
    reactions: normalizeReactions(data.reactions),
    deliveryRequiresAck: data.deliveryRequiresAck === true,
    deliveredAt: toMillis(data.deliveredAt),
    replyTo: data.replyTo && typeof data.replyTo === 'object' ? {
      id: String(data.replyTo.id || '').slice(0, 160),
      senderUid: String(data.replyTo.senderUid || '').slice(0, 160),
      senderName: String(data.replyTo.senderName || 'player').slice(0, 20),
      text: String(data.replyTo.text || '').slice(0, MAX_REPLY_PREVIEW_LENGTH),
    } : null,
    fresh: expiresAt > now && createdAt > now - RETENTION_MS,
  }
}

function clientMessage(message) {
  const { deliveryAckToken, deliveryAckTokenHash, deliveryAckTokenExpiresAt, ...safe } = message || {}
  return safe
}

function matchesDeliveryAckToken(token, expectedHash) {
  const value = String(token || '')
  const hash = String(expectedHash || '')
  if (!/^[a-f0-9]{64}$/i.test(value) || !/^[a-f0-9]{64}$/i.test(hash)) return false
  const actual = crypto.createHash('sha256').update(value).digest()
  const expected = Buffer.from(hash, 'hex')
  return expected.length === actual.length && crypto.timingSafeEqual(actual, expected)
}

function asSocketError(error, fallback = 'The friends chat service could not complete that request.') {
  if (error?.dmCode) return { ok: false, code: error.dmCode, error: error.message }
  const code = String(error?.code || '')
  if (/permission-denied|unauthenticated/i.test(code)) return { ok: false, code: 'authorization', error: 'Your access to this conversation could not be verified. Check your sign-in and friendship, then try again.' }
  if (/unavailable|deadline-exceeded|network/i.test(code)) return { ok: false, code: 'unavailable', error: 'The friends chat server or database is temporarily unavailable. Please retry in a moment.' }
  return { ok: false, code: 'server-error', error: fallback }
}

function dmError(code, message) {
  const error = new Error(message)
  error.dmCode = code
  return error
}

function createDirectMessageService({ admin, io, onMessageSaved = () => {}, isPushEnabledForFriend = async () => false, logger = console }) {
  const enabled = !!(admin && io)
  const store = enabled ? admin.firestore() : null
  const pending = []
  let pendingBytes = 0
  let flushTimer = null
  let retryTimer = null
  let retryDelayMs = 1000
  let flushPromise = null
  let shuttingDown = false

  // A small LRU holds only the newest messages for recently opened threads.
  // Pending writes are separately capped so Firestore outages cannot grow RAM
  // without bound on Render's 512 MB instance.
  const hotCache = new Map()
  let hotCacheBytes = 0
  const onlineSockets = new Map() // uid -> Set<socket.id>, presence is online if any visible tab is online

  const sendLimiter = new RateLimiterMemory({ points: 8, duration: 10, blockDuration: 10, keyPrefix: 'dm-send' })
  const readLimiter = new RateLimiterMemory({ points: 30, duration: 60, blockDuration: 10, keyPrefix: 'dm-read' })
  const infoLimiter = new RateLimiterMemory({ points: 20, duration: 60, blockDuration: 10, keyPrefix: 'dm-info' })
  const reactionLimiter = new RateLimiterMemory({ points: 40, duration: 60, blockDuration: 10, keyPrefix: 'dm-reaction' })
  const typingLimiter = new RateLimiterMemory({ points: 1, duration: 1, blockDuration: 0, keyPrefix: 'dm-typing' })
  const presenceLimiter = new RateLimiterMemory({ points: 12, duration: 60, blockDuration: 10, keyPrefix: 'presence' })

  function timestamp(ms) { return admin.firestore.Timestamp.fromMillis(ms) }

  function ack(socket, callback, payload) {
    if (typeof callback === 'function') callback(payload)
    else if (payload?.ok === false) socket.emit('dm:error', payload)
  }

  async function takeRate(limiter, uid, callback, socket) {
    try {
      await limiter.consume(String(uid))
      return true
    } catch (result) {
      const wait = Math.max(1, Math.ceil(Number(result?.msBeforeNext || 1000) / 1000))
      ack(socket, callback, { ok: false, code: 'rate-limited', error: `Please wait ${wait} second${wait === 1 ? '' : 's'} before trying again.`, retryAfterMs: wait * 1000 })
      return false
    }
  }

  async function userProfile(uid) {
    if (!enabled || !uid) throw dmError('server-auth-unavailable', 'Private chat requires Firebase Admin authentication and a configured Render service account.')
    const snap = await store.doc(`users/${uid}`).get()
    if (!snap.exists) throw dmError('profile-missing', 'Your Arcade Hub profile could not be found. Sign out and back in, then retry.')
    return snap.data() || {}
  }

  async function assertMutualFriends(uid, friendUid) {
    if (!enabled) throw dmError('server-auth-unavailable', 'Private chat requires Firebase Admin authentication and a configured Render service account.')
    const me = String(uid || '')
    const peer = String(friendUid || '')
    if (!me || !peer || me === peer || peer.length > 128 || peer.includes('/')) {
      throw dmError('invalid-friend', 'Choose a valid friend to message.')
    }
    const [meProfile, peerProfile] = await Promise.all([userProfile(me), userProfile(peer)])
    if (meProfile.banned) throw dmError('banned', 'This account cannot send messages.')
    if (peerProfile.banned) throw dmError('friend-unavailable', 'This friend is not available for messages.')
    if (!(Array.isArray(meProfile.friendIds) && meProfile.friendIds.includes(peer)
      && Array.isArray(peerProfile.friendIds) && peerProfile.friendIds.includes(me))) {
      throw dmError('not-friends', 'Direct messages are only available between accepted friends.')
    }
    return { me: meProfile, peer: peerProfile }
  }

  async function getOrCreateChat(uid, friendUid, profiles = null) {
    const pair = profiles || await assertMutualFriends(uid, friendUid)
    const members = [String(uid), String(friendUid)].sort()
    const id = chatIdFor(members[0], members[1])
    const ref = store.doc(`directChats/${id}`)
    const now = Date.now()
    await store.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (snap.exists) {
        const existing = snap.data() || {}
        const savedMembers = Array.isArray(existing.members) ? [...existing.members].map(String).sort() : []
        if (savedMembers.length !== 2 || savedMembers[0] !== members[0] || savedMembers[1] !== members[1]) {
          throw dmError('thread-invalid', 'This conversation has invalid membership data. Contact the operator.')
        }
        return
      }
      const stamp = timestamp(now)
      tx.set(ref, {
        members,
        createdAt: stamp,
        updatedAt: stamp,
        lastMessageAt: stamp,
        lastMessage: '',
        lastSenderUid: '',
        lastMessageId: '',
        readReceipts: {},
      })
    })
    const snap = await ref.get()
    if (!snap.exists) throw dmError('thread-unavailable', 'The conversation could not be opened. Please retry.')
    const data = snap.data() || {}
    const actualMembers = Array.isArray(data.members) ? [...data.members].map(String).sort() : []
    if (actualMembers.length !== 2 || actualMembers[0] !== members[0] || actualMembers[1] !== members[1]) {
      throw dmError('thread-invalid', 'This conversation has invalid membership data. Contact the operator.')
    }
    // Use profiles already validated to avoid leaking display names supplied by a client.
    return normalizeChat(id, data)
  }

  async function assertChatAccess(uid, chatId) {
    if (!enabled) throw dmError('server-auth-unavailable', 'Private chat requires Firebase Admin authentication and a configured Render service account.')
    if (typeof chatId !== 'string' || !chatId || chatId.length > 300 || chatId.includes('/')) {
      throw dmError('invalid-thread', 'Choose a valid conversation.')
    }
    const snap = await store.doc(`directChats/${chatId}`).get()
    if (!snap.exists) throw dmError('thread-missing', 'This conversation could not be found. Try opening it again from Friends.')
    const data = snap.data() || {}
    const members = Array.isArray(data.members) ? data.members.map(String) : []
    if (members.length !== 2 || !members.includes(String(uid)) || chatIdFor(members[0], members[1]) !== chatId) {
      throw dmError('not-a-member', 'You are not a member of this conversation.')
    }
    const friendUid = members.find((item) => item !== String(uid))
    await assertMutualFriends(uid, friendUid)
    return { id: chatId, ref: snap.ref, data, members, friendUid, chat: normalizeChat(chatId, data) }
  }

  async function loadMessageForServer(chatId, messageId, { freshRead = false } = {}) {
    const queuedItem = pending.find((item) => item.message.chatId === chatId && item.message.id === messageId)
    if (queuedItem) return queuedItem.message
    if (!freshRead) {
      const cached = hotCache.get(chatId)?.get(messageId)
      if (cached) return normalizeMessage(messageId, chatId, cached)
    }
    const snap = await store.doc(`directChats/${chatId}/messages/${messageId}`).get()
    if (!snap.exists) return null
    return normalizeMessage(messageId, chatId, snap.data() || {})
  }

  async function setMessageReaction(uid, chatId, rawMessageId, rawEmoji) {
    await assertChatAccess(uid, chatId)
    const id = String(rawMessageId || '')
    const emoji = String(rawEmoji || '')
    if (!id || id.length > 160 || id.includes('/')) throw dmError('invalid-message', 'Choose a valid message.')
    if (!REACTION_EMOJI_SET.has(emoji)) throw dmError('invalid-reaction', 'Choose one of the available quick reactions.')
    if (pending.some((item) => item.message.chatId === chatId && item.message.id === id)) {
      throw dmError('message-pending', 'Wait until this message finishes saving before reacting.')
    }

    const messageRef = store.doc(`directChats/${chatId}/messages/${id}`)
    const updated = await store.runTransaction(async (tx) => {
      const snap = await tx.get(messageRef)
      if (!snap.exists) throw dmError('message-missing', 'That message is no longer available.')
      const message = normalizeMessage(id, chatId, snap.data() || {})
      if (!message.fresh) throw dmError('message-expired', 'That message has expired.')
      const reactions = toggleReaction(message.reactions, uid, emoji)
      tx.set(messageRef, { reactions }, { merge: true })
      return { ...message, reactions, fresh: true }
    })

    rememberMessage(updated)
    io.to(dmRoom(chatId)).emit('dm:reaction', { chatId, messageId: id, reactions: updated.reactions })
    return { chatId, messageId: id, reactions: updated.reactions }
  }

  async function resolveReplyTo(chatId, rawMessageId) {
    const id = String(rawMessageId || '')
    if (!id) return null
    if (id.length > 160 || id.includes('/')) throw dmError('invalid-reply', 'Choose a valid message to reply to.')
    const message = await loadMessageForServer(chatId, id)
    if (!message || !message.fresh) throw dmError('reply-message-missing', 'That message is no longer available to reply to.')
    return {
      id: message.id,
      senderUid: message.senderUid,
      senderName: message.senderName,
      text: message.text.slice(0, MAX_REPLY_PREVIEW_LENGTH),
    }
  }

  async function messageInfo(uid, chatId, rawMessageId) {
    const access = await assertChatAccess(uid, chatId)
    const id = String(rawMessageId || '')
    if (!id || id.length > 160 || id.includes('/')) throw dmError('invalid-message', 'Choose a valid message.')

    // For persisted messages, bypass the sender's hot cache so the information
    // view reflects the current Firestore receipt, not a stale local snapshot.
    const queued = pending.find((item) => item.message.chatId === chatId && item.message.id === id)
    const message = queued
      ? normalizeMessage(id, chatId, queued.message)
      : await loadMessageForServer(chatId, id, { freshRead: true })
    if (!message || !message.fresh) throw dmError('message-missing', 'That message is no longer available.')
    if (message.senderUid !== String(uid)) throw dmError('not-sender', 'Message info is available only for your outgoing messages.')

    let pushEnabled
    try {
      // Message info reports whether the recipient has push enabled at all.
      // A friend-specific mute only suppresses the notification for this sender;
      // it must not be mislabeled as push being switched off.
      pushEnabled = !!(await isPushEnabledForFriend({ senderUid: String(uid), recipientUid: access.friendUid, includeMuted: true }))
    } catch (error) {
      logger.warn('[dm] recipient push status unavailable for message info:', error?.code || error?.message || error)
      throw dmError('push-state-unavailable', 'Recipient push status could not be checked. Please try again.')
    }

    const receipt = access.chat.readReceipts?.[access.friendUid] || null
    const receiptMessageAt = Number(receipt?.messageAt) || 0
    const readThrough = receipt && (String(receipt.messageId || '') === id
      || (receiptMessageAt > 0 && message.createdAt < receiptMessageAt))
    return {
      chatId,
      messageId: id,
      createdAt: message.createdAt,
      deliveredAt: message.deliveredAt,
      readAt: readThrough ? Number(receipt.readAt) || 0 : 0,
      pushEnabled,
    }
  }

  function touchHot(chatId) {
    const entry = hotCache.get(chatId)
    if (!entry) return null
    hotCache.delete(chatId)
    hotCache.set(chatId, entry)
    return entry
  }

  function rememberMessage(message) {
    if (!message?.chatId || !message?.id || !message.fresh) return
    let entry = hotCache.get(message.chatId)
    if (!entry) entry = new Map()
    else hotCache.delete(message.chatId)

    const previous = entry.get(message.id)
    if (previous) hotCacheBytes -= Buffer.byteLength(JSON.stringify(previous), 'utf8')
    const copy = clientMessage(message)
    delete copy.fresh
    entry.set(copy.id, copy)
    hotCacheBytes += Buffer.byteLength(JSON.stringify(copy), 'utf8')

    const ordered = [...entry.values()].sort((a, b) => a.createdAt - b.createdAt)
    while (ordered.length > HISTORY_LIMIT) {
      const removed = ordered.shift()
      entry.delete(removed.id)
      hotCacheBytes -= Buffer.byteLength(JSON.stringify(removed), 'utf8')
    }
    hotCache.set(message.chatId, entry)
    trimHotCache()
  }

  function trimHotCache() {
    while (hotCache.size > HOT_CACHE_MAX_CHATS || hotCacheBytes > HOT_CACHE_MAX_BYTES || hotMessageCount() > HOT_CACHE_MAX_MESSAGES) {
      const oldest = hotCache.entries().next().value
      if (!oldest) break
      const [chatId, entry] = oldest
      hotCache.delete(chatId)
      for (const message of entry.values()) hotCacheBytes -= Buffer.byteLength(JSON.stringify(message), 'utf8')
    }
    hotCacheBytes = Math.max(0, hotCacheBytes)
  }

  function hotMessageCount() {
    let count = 0
    for (const entry of hotCache.values()) count += entry.size
    return count
  }

  function pruneExpiredHotCache(at = Date.now()) {
    for (const [chatId, entry] of hotCache) {
      for (const [id, message] of entry) {
        if (message.expiresAt > at && message.createdAt > at - RETENTION_MS) continue
        entry.delete(id)
        hotCacheBytes -= Buffer.byteLength(JSON.stringify(message), 'utf8')
      }
      if (!entry.size) hotCache.delete(chatId)
    }
    hotCacheBytes = Math.max(0, hotCacheBytes)
    trimHotCache()
  }

  const cacheSweepTimer = setInterval(() => pruneExpiredHotCache(), 60 * 60_000)
  cacheSweepTimer.unref?.()

  function messagesFromHotCache(chatId, now = Date.now()) {
    pruneExpiredHotCache(now)
    const entry = touchHot(chatId)
    if (!entry) return []
    const fresh = []
    for (const message of entry.values()) {
      if (message.expiresAt > now && message.createdAt > now - RETENTION_MS) fresh.push({ ...message, fresh: true })
      else hotCacheBytes -= Buffer.byteLength(JSON.stringify(message), 'utf8')
    }
    for (const message of [...entry.values()]) {
      if (message.expiresAt <= now || message.createdAt <= now - RETENTION_MS) entry.delete(message.id)
    }
    return fresh
  }

  function mergeMessages(chatId, ...groups) {
    const byId = new Map()
    for (const group of groups) {
      for (const item of group || []) {
        const msg = item?.fresh === undefined ? normalizeMessage(item.id, chatId, item) : item
        if (!msg.fresh || msg.expiresAt <= Date.now()) continue
        byId.set(msg.id, msg)
      }
    }
    return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt).slice(-HISTORY_LIMIT)
  }

  function pendingForChat(chatId) {
    return pending.filter((item) => item.message.chatId === chatId).map((item) => ({ ...clientMessage(item.message), fresh: true }))
  }

  function pruneExpiredPending(at = Date.now()) {
    let writeIndex = 0
    for (const item of pending) {
      const { message } = item
      if (message.expiresAt > at && message.createdAt > at - RETENTION_MS) {
        pending[writeIndex++] = item
        continue
      }
      pendingBytes -= item.bytes
      io.to(dmRoom(message.chatId)).emit('dm:message:expired', { chatId: message.chatId, id: message.id })
    }
    pending.length = writeIndex
    pendingBytes = Math.max(0, pendingBytes)
    pruneExpiredHotCache(at)
  }

  function emitChatUpdate(chat) {
    for (const member of chat.members || []) io.to(userRoom(member)).emit('dm:chat-updated', chat)
  }

  function scheduleFlush(delay = FLUSH_INTERVAL_MS) {
    if (!enabled || shuttingDown || flushTimer || retryTimer || pending.length === 0) return
    flushTimer = setTimeout(() => {
      flushTimer = null
      void flushPending('timer')
    }, delay)
    flushTimer.unref?.()
  }

  function scheduleRetry() {
    if (shuttingDown || retryTimer || pending.length === 0) return
    const delay = retryDelayMs
    retryDelayMs = Math.min(FLUSH_RETRY_MAX_MS, retryDelayMs * 2)
    retryTimer = setTimeout(() => {
      retryTimer = null
      void flushPending('retry')
    }, delay)
    retryTimer.unref?.()
  }

  function buildChunk() {
    const chunk = []
    let estimatedBytes = 0
    const previewIds = new Set()
    for (const item of pending) {
      if (chunk.length >= MAX_BATCH_MESSAGES) break
      const estimated = Buffer.byteLength(JSON.stringify({
        messagePath: `directChats/${item.message.chatId}/messages/${item.message.id}`,
        message: item.firestoreMessage,
        chatPath: `directChats/${item.message.chatId}`,
      }), 'utf8') + 384
      const newPreview = !previewIds.has(item.message.chatId)
      const cost = estimated + (newPreview ? 256 : 0)
      if (chunk.length > 0 && estimatedBytes + cost > MAX_BATCH_BYTES) break
      if (cost > MAX_BATCH_BYTES) throw dmError('message-too-large', 'This message is too large to save safely.')
      chunk.push(item)
      estimatedBytes += cost
      previewIds.add(item.message.chatId)
    }
    return { chunk, estimatedBytes }
  }

  async function commitChunk(chunk) {
    const batch = store.batch()
    const latestByChat = new Map()
    for (const item of chunk) {
      const { message } = item
      const messageRef = store.doc(`directChats/${message.chatId}/messages/${message.id}`)
      batch.set(messageRef, item.firestoreMessage)
      const previous = latestByChat.get(message.chatId)
      if (!previous || previous.message.createdAt <= message.createdAt) latestByChat.set(message.chatId, item)
    }
    for (const [chatId, item] of latestByChat) {
      const stamp = timestamp(item.message.createdAt)
      batch.update(store.doc(`directChats/${chatId}`), {
        lastMessage: 'New message',
        lastMessageAt: stamp,
        lastSenderUid: item.message.senderUid,
        lastMessageId: item.message.id,
        updatedAt: stamp,
      })
    }
    await batch.commit()
  }

  async function flushPending(reason = 'manual') {
    pruneExpiredPending()
    if (!enabled || pending.length === 0) return true
    if (flushPromise) return flushPromise
    flushPromise = (async () => {
      while (pending.length > 0) {
        let chunk
        try {
          chunk = buildChunk().chunk
          if (!chunk.length) return true
          await commitChunk(chunk)
          const queuedAcks = chunk.filter((item) => item.message.deliveryRequiresAck && item.message.deliveredAt > 0)
          if (queuedAcks.length) {
            const receiptBatch = store.batch()
            for (const item of queuedAcks) {
              receiptBatch.update(store.doc(`directChats/${item.message.chatId}/messages/${item.message.id}`), {
                deliveredAt: timestamp(item.message.deliveredAt),
              })
            }
            await receiptBatch.commit()
          }
        } catch (error) {
          logger.error(`[dm-cache] ${reason} flush failed; retaining ${pending.length} queued message(s):`, error?.code || error?.message || error)
          scheduleRetry()
          return false
        }

        const committed = new Set(chunk.map((item) => item.message.id))
        const removed = []
        while (pending.length && committed.has(pending[0].message.id)) {
          const item = pending.shift()
          removed.push(item)
          pendingBytes -= item.bytes
        }
        pendingBytes = Math.max(0, pendingBytes)
        retryDelayMs = 1000

        for (const item of removed) {
          const message = { ...item.message, pending: false, fresh: true }
          rememberMessage(message)
          io.to(dmRoom(message.chatId)).emit('dm:message:saved', { chatId: message.chatId, id: message.id, createdAt: message.createdAt })
          try { void Promise.resolve(onMessageSaved({ ...message, members: item.members })).catch((error) => logger.warn('[dm-cache] post-save callback failed:', error?.code || error?.message)) } catch (error) {
            logger.warn('[dm-cache] post-save callback failed:', error?.code || error?.message)
          }
        }
      }
      return true
    })()
    try {
      return await flushPromise
    } finally {
      flushPromise = null
      if (pending.length && !shuttingDown) scheduleFlush(FLUSH_INTERVAL_MS)
    }
  }

  function queueMessage(socket, chat, profiles, textResult, callback, pushEnabled = false, replyTo = null) {
    const uid = String(socket.data.uid)
    const now = Date.now()
    // Every message starts as sent-only. A recipient socket or the service
    // worker must explicitly acknowledge it before the sender sees delivery.
    // Mint the extra one-message capability only when a background push may be sent.
    const deliveryAckToken = pushEnabled ? crypto.randomBytes(32).toString('hex') : ''
    const deliveryAckTokenHash = deliveryAckToken
      ? crypto.createHash('sha256').update(deliveryAckToken).digest('hex')
      : ''
    const deliveryAckTokenExpiresAt = deliveryAckToken ? now + 48 * 60 * 60 * 1000 : 0
    const message = {
      id: crypto.randomUUID(),
      chatId: chat.id,
      senderUid: uid,
      senderName: String(profiles.me.username || socket.data.username || 'player').slice(0, 20),
      avatarColor: String(profiles.me.avatarColor || '#3BD6FF').slice(0, 16),
      text: textResult.text,
      createdAt: now,
      expiresAt: now + RETENTION_MS,
      pending: true,
      flagged: textResult.flagged,
      reactions: {},
      deliveryRequiresAck: true,
      deliveredAt: 0,
      ...(replyTo ? { replyTo } : {}),
      ...(deliveryAckToken ? { deliveryAckToken, deliveryAckTokenHash, deliveryAckTokenExpiresAt } : {}),
      fresh: true,
    }
    const firestoreMessage = {
      senderUid: message.senderUid,
      senderName: message.senderName,
      avatarColor: message.avatarColor,
      text: message.text,
      createdAt: timestamp(message.createdAt),
      expiresAt: timestamp(message.expiresAt),
      flagged: message.flagged,
      reactions: {},
      deliveryRequiresAck: message.deliveryRequiresAck,
      ...(replyTo ? { replyTo } : {}),
      ...(deliveryAckTokenHash ? {
        deliveryAckTokenHash,
        deliveryAckTokenExpiresAt: timestamp(deliveryAckTokenExpiresAt),
      } : {}),
    }
    const bytes = Buffer.byteLength(JSON.stringify({ message: clientMessage(message), firestoreMessage }), 'utf8') + 512
    if (pending.length >= PENDING_MAX_MESSAGES || pendingBytes + bytes > PENDING_MAX_BYTES) {
      return ack(socket, callback, {
        ok: false,
        code: 'write-queue-full',
        error: 'The server is catching up saving messages. Your message was not queued; please retry shortly.',
      })
    }

    const item = { message, firestoreMessage, bytes, members: chat.members }
    pending.push(item)
    pendingBytes += bytes
    rememberMessage(message)

    const updated = normalizeChat(chat.id, {
      ...chat,
      lastMessage: 'New message',
      lastMessageAt: message.createdAt,
      lastSenderUid: uid,
      lastMessageId: message.id,
      updatedAt: message.createdAt,
    })
    const safeMessage = clientMessage(message)
    emitChatUpdate(updated)
    io.to(dmRoom(chat.id)).emit('dm:message', safeMessage)
    const recipientUid = chat.members.find((member) => String(member) !== uid)
    if (recipientUid) io.to(userRoom(String(recipientUid))).emit('dm:new', safeMessage)
    ack(socket, callback, { ok: true, queued: true, message: safeMessage })

    if (pending.length >= FLUSH_COUNT) void flushPending('count')
    else scheduleFlush()
  }

  async function listChats(socket) {
    const uid = String(socket.data.uid || '')
    const me = await userProfile(uid)
    if (me.banned) throw dmError('banned', 'This account cannot access private messages.')
    const snap = await store.collection('directChats')
      .where('members', 'array-contains', uid)
      .limit(CHAT_LIST_LIMIT)
      .get()
    const docs = snap.docs.filter((item) => {
      const members = item.data()?.members
      return Array.isArray(members) && members.length === 2 && members.includes(uid)
        && (Array.isArray(me.friendIds) && me.friendIds.includes(members.find((member) => member !== uid)))
    })
    const peerIds = [...new Set(docs.map((item) => item.data().members.find((member) => member !== uid)).filter(Boolean))]
    const peerSnaps = peerIds.length ? await store.getAll(...peerIds.map((id) => store.doc(`users/${id}`))) : []
    const peerMap = new Map(peerSnaps.map((item) => [item.id, item.exists ? item.data() : null]))
    const chats = docs.filter((item) => {
      const peerUid = item.data().members.find((member) => member !== uid)
      const peer = peerMap.get(peerUid)
      return !!peer && !peer.banned && Array.isArray(peer.friendIds) && peer.friendIds.includes(uid)
    }).map((item) => normalizeChat(item.id, item.data()))
    chats.sort((a, b) => b.updatedAt - a.updatedAt)
    return chats
  }

  async function subscribeToChat(socket, chatId) {
    const uid = String(socket.data.uid || '')
    const access = await assertChatAccess(uid, chatId)
    const now = Date.now()
    const messagesRef = store.collection(`directChats/${chatId}/messages`)
    const snap = await messagesRef.orderBy('createdAt', 'desc').limit(HISTORY_LIMIT).get()
    const firestoreMessages = snap.docs
      .map((item) => normalizeMessage(item.id, chatId, item.data(), now))
      .filter((item) => item.fresh)
      .reverse()
    for (const message of firestoreMessages) rememberMessage(message)
    const cachedMessages = messagesFromHotCache(chatId, now)
    const queuedMessages = pendingForChat(chatId)
    const messages = mergeMessages(chatId, firestoreMessages, cachedMessages, queuedMessages)
    socket.join(dmRoom(chatId))
    return { chat: access.chat, messages }
  }

  async function markChatDelivered(uid, chatId, messageId, ackToken = '') {
    const access = await assertChatAccess(uid, chatId)
    const id = String(messageId || '')
    if (!id || id.length > 160 || id.includes('/')) {
      throw dmError('invalid-message', 'Choose a valid message to acknowledge.')
    }
    const queuedItem = pending.find((item) => item.message.chatId === chatId && item.message.id === id)
    const cached = hotCache.get(chatId)?.get(id)
    const messageRef = store.doc(`directChats/${chatId}/messages/${id}`)
    let rawMessage = queuedItem?.message || (!ackToken ? cached : null) || null
    if (!rawMessage) {
      const messageSnap = await messageRef.get()
      if (!messageSnap.exists) throw dmError('message-missing', 'That message is no longer available.')
      rawMessage = messageSnap.data() || {}
    }
    const message = normalizeMessage(id, chatId, rawMessage)
    if (!message.fresh) throw dmError('message-expired', 'That message has expired.')
    if (message.senderUid === String(uid)) throw dmError('not-recipient', 'Only the other conversation member can acknowledge delivery.')
    if (!message.deliveryRequiresAck) return { ok: true, skipped: true, chatId, messageId: id, deliveredAt: 0 }

    const validateToken = (data) => {
      if (!ackToken) return true
      const tokenExpiry = toMillis(data.deliveryAckTokenExpiresAt)
      return tokenExpiry > Date.now() && matchesDeliveryAckToken(ackToken, data.deliveryAckTokenHash)
    }
    if (!validateToken(rawMessage)) {
      throw dmError('invalid-delivery-ack', 'This delivery acknowledgement is invalid or expired.')
    }

    let deliveredAt = message.deliveredAt
    let changed = false
    if (!deliveredAt && queuedItem) {
      deliveredAt = Date.now()
      queuedItem.message.deliveredAt = deliveredAt
      queuedItem.firestoreMessage.deliveredAt = timestamp(deliveredAt)
      changed = true
    } else if (!deliveredAt) {
      deliveredAt = Date.now()
      const result = await store.runTransaction(async (tx) => {
        const snap = await tx.get(messageRef)
        if (!snap.exists) throw dmError('message-missing', 'That message is no longer available.')
        const current = snap.data() || {}
        const currentMessage = normalizeMessage(id, chatId, current)
        if (!currentMessage.fresh) throw dmError('message-expired', 'That message has expired.')
        if (currentMessage.senderUid === String(uid)) throw dmError('not-recipient', 'Only the other conversation member can acknowledge delivery.')
        if (!currentMessage.deliveryRequiresAck) return { deliveredAt: 0, changed: false }
        if (!validateToken(current)) throw dmError('invalid-delivery-ack', 'This delivery acknowledgement is invalid or expired.')
        if (currentMessage.deliveredAt) return { deliveredAt: currentMessage.deliveredAt, changed: false }
        tx.set(messageRef, { deliveredAt: timestamp(deliveredAt) }, { merge: true })
        return { deliveredAt, changed: true }
      })
      deliveredAt = result.deliveredAt
      changed = result.changed
    }

    if (deliveredAt) {
      rememberMessage({ ...message, deliveredAt, fresh: true })
      if (changed) {
        io.to(dmRoom(chatId)).emit('dm:delivery', { chatId, messageId: id, deliveredAt })
      }
    }
    return { ok: true, chatId, messageId: id, deliveredAt, changed }
  }

  async function markChatDeliveredBatch(uid, chatId, rawMessageIds) {
    const access = await assertChatAccess(uid, chatId)
    const ids = [...new Set((Array.isArray(rawMessageIds) ? rawMessageIds : [rawMessageIds])
      .map((value) => String(value || ''))
      .filter((value) => value && value.length <= 160 && !value.includes('/')))].slice(0, HISTORY_LIMIT)
    const queued = []
    const persisted = []
    for (const id of ids) {
      const item = pending.find((entry) => entry.message.chatId === chatId && entry.message.id === id)
      if (item) {
        const message = normalizeMessage(id, chatId, item.message)
        if (message.fresh && message.senderUid !== String(uid) && message.deliveryRequiresAck && !message.deliveredAt) {
          const deliveredAt = Date.now()
          item.message.deliveredAt = deliveredAt
          item.firestoreMessage.deliveredAt = timestamp(deliveredAt)
          queued.push({ id, deliveredAt, message })
        }
      } else {
        persisted.push({ id, ref: store.doc(`directChats/${chatId}/messages/${id}`) })
      }
    }

    let saved = []
    if (persisted.length) {
      saved = await store.runTransaction(async (tx) => {
        const snapshots = await Promise.all(persisted.map((item) => tx.get(item.ref)))
        const changes = []
        for (let index = 0; index < snapshots.length; index += 1) {
          const snap = snapshots[index]
          if (!snap.exists) continue
          const raw = snap.data() || {}
          const message = normalizeMessage(persisted[index].id, chatId, raw)
          if (!message.fresh || message.senderUid === String(uid) || !message.deliveryRequiresAck || message.deliveredAt) continue
          const deliveredAt = Date.now()
          tx.set(persisted[index].ref, { deliveredAt: timestamp(deliveredAt) }, { merge: true })
          changes.push({ id: message.id, deliveredAt, message })
        }
        return changes
      })
    }

    for (const item of [...queued, ...saved]) {
      rememberMessage({ ...item.message, deliveredAt: item.deliveredAt, fresh: true })
      io.to(dmRoom(chatId)).emit('dm:delivery', { chatId, messageId: item.id, deliveredAt: item.deliveredAt })
    }
    return { ok: true, chatId, deliveredCount: queued.length + saved.length }
  }

  async function markChatDeliveredByToken(chatId, messageId, ackToken) {
    const id = String(messageId || '')
    const cleanChatId = String(chatId || '')
    if (!cleanChatId || cleanChatId.length > 300 || cleanChatId.includes('/')
      || !id || id.length > 160 || id.includes('/')) {
      throw dmError('invalid-message', 'Choose a valid message to acknowledge.')
    }
    const messageRef = store.doc(`directChats/${cleanChatId}/messages/${id}`)
    const messageSnap = await messageRef.get()
    if (!messageSnap.exists) throw dmError('message-missing', 'That message is no longer available.')
    const message = messageSnap.data() || {}
    if (!matchesDeliveryAckToken(ackToken, message.deliveryAckTokenHash)
      || toMillis(message.deliveryAckTokenExpiresAt) <= Date.now()) {
      throw dmError('invalid-delivery-ack', 'This delivery acknowledgement is invalid or expired.')
    }
    const chatSnap = await store.doc(`directChats/${cleanChatId}`).get()
    if (!chatSnap.exists) throw dmError('thread-missing', 'This conversation could not be found.')
    const members = Array.isArray(chatSnap.data()?.members) ? chatSnap.data().members.map(String) : []
    if (members.length !== 2 || !members.includes(String(message.senderUid))) {
      throw dmError('thread-invalid', 'This conversation has invalid membership data.')
    }
    const recipientUid = members.find((member) => member !== String(message.senderUid))
    if (!recipientUid) throw dmError('thread-invalid', 'This conversation has invalid membership data.')
    return markChatDelivered(recipientUid, cleanChatId, id, ackToken)
  }

  async function markChatRead(uid, chatId, messageId) {
    const access = await assertChatAccess(uid, chatId)
    const id = String(messageId || '')
    if (!id || id.length > 160 || id.includes('/')) {
      throw dmError('invalid-message', 'Choose a valid message to mark as read.')
    }

    const queued = pending.find((item) => item.message.chatId === chatId && item.message.id === id)?.message
    const cached = hotCache.get(chatId)?.get(id)
    let rawMessage = queued || cached || null
    if (!rawMessage) {
      const messageSnap = await store.doc(`directChats/${chatId}/messages/${id}`).get()
      if (!messageSnap.exists) throw dmError('message-missing', 'That message is no longer available.')
      rawMessage = messageSnap.data() || {}
    }
    const message = normalizeMessage(id, chatId, rawMessage)
    if (!message.fresh) throw dmError('message-expired', 'That message has expired.')
    if (message.senderUid === String(uid)) throw dmError('not-recipient', 'Only an incoming message can be marked as read.')

    if (message.deliveryRequiresAck && !message.deliveredAt) {
      await markChatDelivered(uid, chatId, id)
    }

    const readAt = Date.now()
    const chat = await store.runTransaction(async (tx) => {
      const snap = await tx.get(access.ref)
      if (!snap.exists) throw dmError('thread-missing', 'This conversation could not be found.')
      const data = snap.data() || {}
      const members = Array.isArray(data.members) ? data.members.map(String) : []
      if (!members.includes(String(uid)) || members.length !== 2) {
        throw dmError('not-a-member', 'You are not a member of this conversation.')
      }
      const receipts = { ...(data.readReceipts || {}) }
      const previous = receipts[String(uid)] || {}
      const previousMessageAt = toMillis(previous.messageAt)
      if (String(previous.messageId || '') === id || previousMessageAt > message.createdAt) {
        return normalizeChat(chatId, data)
      }
      const receipt = {
        messageId: id,
        messageAt: timestamp(message.createdAt),
        readAt: timestamp(readAt),
      }
      receipts[String(uid)] = receipt
      tx.set(access.ref, { readReceipts: receipts }, { merge: true })
      return normalizeChat(chatId, { ...data, readReceipts: receipts })
    })

    emitChatUpdate(chat)
    io.to(dmRoom(chatId)).emit('dm:read', {
      chatId,
      uid: String(uid),
      messageId: id,
      messageAt: message.createdAt,
      readAt,
    })
    return chat
  }

  function onPresenceChanged(uid, online, lastSeen = Date.now()) {
    const event = { uid, online: !!online, lastSeen: online ? null : lastSeen }
    io.to(presenceRoom(uid)).emit('presence:state', event)
  }

  function isOnline(uid) { return (onlineSockets.get(String(uid))?.size || 0) > 0 }

  async function persistPresence(uid, online) {
    if (!enabled) return
    try {
      await store.doc(`users/${uid}`).update({
        online: !!online,
        lastSeen: admin.firestore.FieldValue.serverTimestamp(),
      })
    } catch (error) {
      logger.warn('[presence] Firestore update failed:', error?.code || error?.message)
    }
  }

  function setSocketPresence(socket, online) {
    const uid = String(socket.data.uid || '')
    if (!uid) return false
    let set = onlineSockets.get(uid)
    if (!set) set = new Set()
    const wasOnline = set.size > 0
    if (online) set.add(socket.id)
    else set.delete(socket.id)
    if (set.size) onlineSockets.set(uid, set)
    else onlineSockets.delete(uid)
    socket.data.presenceOnline = !!online
    const nowOnline = set.size > 0
    if (wasOnline !== nowOnline) {
      const stamp = Date.now()
      void persistPresence(uid, nowOnline)
      onPresenceChanged(uid, nowOnline, stamp)
    }
    return true
  }

  async function watchPresence(socket, uids) {
    const uid = String(socket.data.uid || '')
    const me = await userProfile(uid)
    if (me.banned) throw dmError('banned', 'This account cannot access friend presence.')
    const requested = [...new Set((Array.isArray(uids) ? uids : []).map(String).filter((id) => id && id !== uid && id.length <= 128 && !id.includes('/')))].slice(0, 100)
    const allowed = requested.filter((id) => Array.isArray(me.friendIds) && me.friendIds.includes(id))
    const peerSnaps = allowed.length ? await store.getAll(...allowed.map((id) => store.doc(`users/${id}`))) : []
    const peers = new Map(peerSnaps.map((item) => [item.id, item.exists ? item.data() : null]))
    const valid = allowed.filter((id) => {
      const peer = peers.get(id)
      return !!peer && !peer.banned && Array.isArray(peer.friendIds) && peer.friendIds.includes(uid)
    })
    const watching = socket.data.watchingPresence || new Set()
    for (const old of watching) socket.leave(presenceRoom(old))
    watching.clear()
    const states = valid.map((id) => {
      watching.add(id)
      socket.join(presenceRoom(id))
      const online = isOnline(id)
      return { uid: id, online, lastSeen: online ? null : toMillis(peers.get(id)?.lastSeen) || null }
    })
    socket.data.watchingPresence = watching
    return states
  }

  async function handleSocketError(socket, callback, error, fallback) {
    const result = asSocketError(error, fallback)
    logger.warn('[dm] socket request failed:', error?.code || error?.dmCode || error?.message || error)
    ack(socket, callback, result)
  }

  function attachSocket(socket) {
    const uid = String(socket.data.uid || '')
    if (!uid) return
    socket.join(userRoom(uid))
    socket.data.dmTypingTimers = new Map()
    socket.data.watchingPresence = new Set()

    socket.on('dm:list', async (_payload, callback) => {
      if (!await takeRate(readLimiter, uid, callback, socket)) return
      try { ack(socket, callback, { ok: true, chats: await listChats(socket) }) }
      catch (error) { await handleSocketError(socket, callback, error, 'Your conversations could not be loaded. Check your connection and retry.') }
    })

    socket.on('dm:open', async (payload, callback) => {
      if (!await takeRate(readLimiter, uid, callback, socket)) return
      try {
        const friendUid = String(payload?.friendUid || '')
        const profiles = await assertMutualFriends(uid, friendUid)
        const chat = await getOrCreateChat(uid, friendUid, profiles)
        ack(socket, callback, { ok: true, chat })
      } catch (error) { await handleSocketError(socket, callback, error, 'This conversation could not be opened. Check the connection and friendship, then retry.') }
    })

    socket.on('dm:subscribe', async (payload, callback) => {
      if (!await takeRate(readLimiter, uid, callback, socket)) return
      try {
        const result = await subscribeToChat(socket, String(payload?.chatId || ''))
        ack(socket, callback, { ok: true, ...result })
      } catch (error) { await handleSocketError(socket, callback, error, 'Messages could not be loaded. Check the connection and retry.') }
    })

    socket.on('dm:delivered', async (payload, callback) => {
      if (!await takeRate(readLimiter, uid, callback, socket)) return
      try {
        if (!enabled) throw dmError('server-auth-unavailable', 'Private chat requires Firebase Admin authentication and a configured Render service account.')
        const result = await markChatDeliveredBatch(uid, String(payload?.chatId || ''), payload?.messageIds || payload?.messageId)
        ack(socket, callback, { ok: true, ...result })
      } catch (error) { await handleSocketError(socket, callback, error, 'The delivery receipt could not be saved. Please retry.') }
    })

    socket.on('dm:read', async (payload, callback) => {
      if (!await takeRate(readLimiter, uid, callback, socket)) return
      try {
        if (!enabled) throw dmError('server-auth-unavailable', 'Private chat requires Firebase Admin authentication and a configured Render service account.')
        const chatId = String(payload?.chatId || '')
        const chat = await markChatRead(uid, chatId, payload?.messageId)
        ack(socket, callback, { ok: true, chat })
      } catch (error) { await handleSocketError(socket, callback, error, 'The read receipt could not be saved. Please retry.') }
    })

    socket.on('dm:info', async (payload, callback) => {
      if (!await takeRate(infoLimiter, uid, callback, socket)) return
      try {
        if (!enabled) throw dmError('server-auth-unavailable', 'Private chat requires Firebase Admin authentication and a configured Render service account.')
        const info = await messageInfo(uid, String(payload?.chatId || ''), payload?.messageId)
        ack(socket, callback, { ok: true, info })
      } catch (error) { await handleSocketError(socket, callback, error, 'Message information could not be loaded. Please retry.') }
    })

    socket.on('dm:reaction:set', async (payload, callback) => {
      if (!await takeRate(reactionLimiter, uid, callback, socket)) return
      try {
        if (!enabled) throw dmError('server-auth-unavailable', 'Private chat requires Firebase Admin authentication and a configured Render service account.')
        const result = await setMessageReaction(uid, String(payload?.chatId || ''), payload?.messageId, payload?.emoji)
        ack(socket, callback, { ok: true, ...result })
      } catch (error) { await handleSocketError(socket, callback, error, 'The message reaction could not be saved. Please retry.') }
    })

    socket.on('dm:unsubscribe', (payload) => {
      const chatId = String(payload?.chatId || '')
      if (chatId && chatId.length <= 300 && !chatId.includes('/')) {
        const timer = socket.data.dmTypingTimers?.get(chatId)
        if (timer) {
          clearTimeout(timer)
          io.to(dmRoom(chatId)).emit('dm:typing', { chatId, uid, username: socket.data.username, typing: false })
        }
        socket.data.dmTypingTimers?.delete(chatId)
        socket.leave(dmRoom(chatId))
      }
    })

    socket.on('dm:send', async (payload, callback) => {
      if (!await takeRate(sendLimiter, uid, callback, socket)) return
      try {
        if (!enabled) throw dmError('server-auth-unavailable', 'Private chat requires Firebase Admin authentication and a configured Render service account.')
        const friendUid = String(payload?.friendUid || '')
        const filtered = filterChatText(payload?.text, MAX_TEXT_LENGTH)
        if (!filtered.text) throw dmError('empty-message', 'Write a message before sending.')
        const profiles = await assertMutualFriends(uid, friendUid)
        const chat = await getOrCreateChat(uid, friendUid, profiles)
        const replyTo = await resolveReplyTo(chat.id, payload?.replyToId)
        let pushEnabled = false
        try {
          pushEnabled = !!(await isPushEnabledForFriend({ senderUid: uid, recipientUid: friendUid }))
        } catch (error) {
          logger.warn('[dm] recipient push status unavailable; background push skipped, recipient acknowledgement still required:', error?.code || error?.message || error)
        }
        queueMessage(socket, chat, profiles, filtered, callback, pushEnabled, replyTo)
      } catch (error) { await handleSocketError(socket, callback, error, 'Your message could not be sent. Please retry in a moment.') }
    })

    socket.on('dm:typing', async (payload) => {
      const chatId = String(payload?.chatId || '')
      const typing = payload?.typing === true
      if (!chatId || chatId.length > 300 || chatId.includes('/')) return
      try {
        if (typing && !await takeRate(typingLimiter, uid, null, socket)) return
        await assertChatAccess(uid, chatId)
        const timers = socket.data.dmTypingTimers
        const existing = timers.get(chatId)
        if (existing) clearTimeout(existing)
        socket.to(dmRoom(chatId)).emit('dm:typing', { chatId, uid, username: socket.data.username, typing })
        if (typing) {
          const timer = setTimeout(() => {
            timers.delete(chatId)
            socket.to(dmRoom(chatId)).emit('dm:typing', { chatId, uid, username: socket.data.username, typing: false })
          }, 4000)
          timer.unref?.()
          timers.set(chatId, timer)
        } else {
          timers.delete(chatId)
        }
      } catch { /* Typing is best effort; never interrupt message composition. */ }
    })

    socket.on('presence:set', async (payload, callback) => {
      if (!await takeRate(presenceLimiter, uid, callback, socket)) return
      try {
        if (!enabled) throw dmError('server-auth-unavailable', 'Authenticated presence requires the Render service account.')
        await userProfile(uid)
        const online = payload?.online !== false
        setSocketPresence(socket, online)
        ack(socket, callback, { ok: true, online })
      } catch (error) { await handleSocketError(socket, callback, error, 'Your online status could not be updated. The connection will retry.') }
    })

    socket.on('presence:watch', async (payload, callback) => {
      if (!await takeRate(presenceLimiter, uid, callback, socket)) return
      try {
        const states = await watchPresence(socket, payload?.uids)
        ack(socket, callback, { ok: true, states })
      } catch (error) { await handleSocketError(socket, callback, error, 'Friend presence could not be loaded. Retry when the server is online.') }
    })

    socket.on('presence:unwatch', (payload) => {
      const requested = new Set((Array.isArray(payload?.uids) ? payload.uids : []).map(String))
      const watching = socket.data.watchingPresence || new Set()
      for (const friendUid of [...watching]) {
        if (!requested.size || requested.has(friendUid)) {
          socket.leave(presenceRoom(friendUid))
          watching.delete(friendUid)
        }
      }
    })
  }

  function onConnect(socket) {
    if (!enabled || !socket.data.uid) return
    socket.join(userRoom(String(socket.data.uid)))
    setSocketPresence(socket, true)
  }

  function onDisconnect(socket) {
    const uid = String(socket.data.uid || '')
    for (const [chatId, timer] of socket.data.dmTypingTimers || []) {
      clearTimeout(timer)
      io.to(dmRoom(chatId)).emit('dm:typing', { chatId, uid, username: socket.data.username, typing: false })
    }
    socket.data.dmTypingTimers?.clear()
    if (uid && socket.data.presenceOnline) setSocketPresence(socket, false)
    const watching = socket.data.watchingPresence || new Set()
    for (const friendUid of watching) socket.leave(presenceRoom(friendUid))
    watching.clear()
  }

  async function flushOnShutdown(timeoutMs = 20_000) {
    shuttingDown = true
    clearInterval(cacheSweepTimer)
    if (flushTimer) clearTimeout(flushTimer)
    if (retryTimer) clearTimeout(retryTimer)
    flushTimer = retryTimer = null
    const deadline = Date.now() + Math.max(1000, timeoutMs)
    while (pending.length && Date.now() < deadline) {
      const ok = await flushPending('SIGTERM')
      if (!pending.length) break
      if (!ok) await new Promise((resolve) => setTimeout(resolve, Math.min(500, Math.max(50, deadline - Date.now()))))
    }
    return { flushed: pending.length === 0, pendingMessages: pending.length, pendingBytes }
  }

  function stats() {
    pruneExpiredPending()
    return {
      enabled,
      pendingMessages: pending.length,
      pendingBytes,
      hotCacheChats: hotCache.size,
      hotCacheMessages: hotMessageCount(),
      hotCacheBytes: hotCacheBytes,
      onlinePresenceUsers: onlineSockets.size,
    }
  }

  return {
    enabled,
    attachSocket,
    onConnect,
    onDisconnect,
    flushPending,
    flushOnShutdown,
    markChatDeliveredByToken,
    markChatDeliveredBatch,
    stats,
    constants: {
      retentionMs: RETENTION_MS,
      historyLimit: HISTORY_LIMIT,
      maxBatchMessages: MAX_BATCH_MESSAGES,
      maxBatchBytes: MAX_BATCH_BYTES,
      pendingMaxMessages: PENDING_MAX_MESSAGES,
      pendingMaxBytes: PENDING_MAX_BYTES,
      hotCacheMaxChats: HOT_CACHE_MAX_CHATS,
      hotCacheMaxBytes: HOT_CACHE_MAX_BYTES,
      flushCount: FLUSH_COUNT,
      flushIntervalMs: FLUSH_INTERVAL_MS,
    },
  }
}

module.exports = { createDirectMessageService, chatIdFor, normalizeChat, normalizeMessage }
