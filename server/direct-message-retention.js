'use strict'

const RETENTION_MS = 15 * 24 * 60 * 60 * 1000
const MAX_BATCH_OPERATIONS = 500

function envLimit(name, fallback) {
  const parsed = Number.parseInt(process.env[name] || '', 10)
  return Number.isFinite(parsed) ? Math.max(1, Math.min(MAX_BATCH_OPERATIONS, parsed)) : fallback
}

function isDirectMessagePath(path) {
  const parts = String(path || '').split('/')
  return parts.length === 4 && parts[0] === 'directChats' && parts[2] === 'messages'
}

function errorSummary(error, stage, progress) {
  return {
    stage,
    code: error?.code ?? null,
    name: error?.name ?? null,
    message: error?.message || String(error),
    details: error?.details == null ? null : String(error.details),
    progress,
    stack: error?.stack ?? null,
  }
}

/**
 * Create a bounded, single-flight Firestore retention sweep.
 *
 * Spark-conscious defaults intentionally cap each run well below Firestore's
 * 500-operation batch limit. The per-run caps are configurable, but total
 * project usage still depends on all clients and server instances.
 */
function createDirectMessageRetentionSweep({ admin, logger = console, now = Date.now } = {}) {
  const messageLimit = envLimit('DM_RETENTION_MESSAGE_LIMIT', 100)
  const previewLimit = envLimit('DM_RETENTION_PREVIEW_LIMIT', 50)
  let running = false
  let previewCursor = null

  return async function sweepExpiredDirectMessages() {
    if (!admin) return { messages: 0, previews: 0, skipped: 'firebase-admin-unavailable' }
    if (running) {
      logger.warn('[retention] skipped overlapping direct-message sweep')
      return { messages: 0, previews: 0, skipped: 'sweep-already-running' }
    }

    running = true
    const startedAt = Date.now()
    let stage = 'message-query'
    const result = {
      messages: 0,
      previews: 0,
      messageLimit,
      previewLimit,
      queries: 0,
      documentsReturned: 0,
      estimatedDocumentReads: 0,
    }

    try {
      const store = admin.firestore()
      const cutoff = admin.firestore.Timestamp.fromMillis(now() - RETENTION_MS)

      // Every server-written message has a createdAt timestamp, and both the
      // current and legacy records use the same 15-day retention window. One
      // collection-group query therefore covers both without reading the same
      // documents twice through overlapping expiresAt/createdAt queries.
      const messageSnap = await store.collectionGroup('messages')
        .where('createdAt', '<=', cutoff)
        .limit(messageLimit)
        .get()
      result.queries += 1
      result.documentsReturned += messageSnap.size
      result.estimatedDocumentReads += Math.max(1, messageSnap.size) // Firestore charges at least one read per query.

      const expired = messageSnap.docs.filter((item) => isDirectMessagePath(item.ref?.path))
      if (expired.length) {
        stage = 'message-delete'
        const batch = store.batch()
        for (const item of expired) batch.delete(item.ref)
        await batch.commit()
        result.messages = expired.length
      }

      // The response layer already masks previews older than 15 days. This
      // low-volume cleanup only removes their stored placeholder/metadata.
      // A cursor prevents old chats with an already-empty preview from
      // permanently occupying the first limited page.
      stage = 'preview-query'
      let previewQuery = store.collection('directChats')
        .where('lastMessageAt', '<=', cutoff)
        .orderBy('lastMessageAt', 'asc')
        .limit(previewLimit)
      if (previewCursor) previewQuery = previewQuery.startAfter(previewCursor)

      const previewSnap = await previewQuery.get()
      result.queries += 1
      result.documentsReturned += previewSnap.size
      result.estimatedDocumentReads += Math.max(1, previewSnap.size)

      if (previewSnap.empty) {
        previewCursor = null
      } else {
        previewCursor = previewSnap.docs[previewSnap.docs.length - 1]
        if (previewSnap.size < previewLimit) previewCursor = null

        const stale = previewSnap.docs.filter((item) => String(item.data()?.lastMessage || '').length > 0)
        if (stale.length) {
          stage = 'preview-update'
          const batch = store.batch()
          for (const item of stale) batch.update(item.ref, { lastMessage: '', lastSenderUid: '' })
          await batch.commit()
          result.previews = stale.length
        }
      }

      logger.info('[retention] direct-message sweep complete:', JSON.stringify({
        ...result,
        durationMs: Date.now() - startedAt,
        maxDeletesThisRun: messageLimit,
        maxPreviewWritesThisRun: previewLimit,
      }))
      return result
    } catch (error) {
      // Keep the complete Firestore message/details (including a possible
      // generated index link) visible in Render logs; error.code alone is not
      // enough to distinguish a missing index from another precondition.
      const diagnostic = errorSummary(error, stage, {
        queries: result.queries,
        documentsReturned: result.documentsReturned,
        estimatedDocumentReads: result.estimatedDocumentReads,
        messagesDeleted: result.messages,
        previewsUpdated: result.previews,
      })
      logger.error('[retention] direct-message sweep failed:', JSON.stringify(diagnostic))
      return { ...result, failed: true, stage }
    } finally {
      running = false
    }
  }
}

module.exports = { createDirectMessageRetentionSweep, isDirectMessagePath }
