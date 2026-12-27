// Best-effort bridge to the authenticated server-side FCM dispatcher.
// A persisted message/announcement must remain successful if push is offline.
import { auth } from '../firebase.js'
import CONFIG, { isFirebaseConfigured } from '../config.js'

async function postPush(path, payload, timeoutMs, { authRequired = true } = {}) {
  if (import.meta.env?.VITE_USE_FIREBASE_EMULATOR === 'true') {
    return { ok: false, reason: 'emulator' }
  }
  if (!isFirebaseConfigured || (authRequired && !auth?.currentUser) || typeof fetch !== 'function') {
    return { ok: false, reason: 'push-unavailable' }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const headers = { 'Content-Type': 'application/json' }
    if (authRequired) headers.Authorization = `Bearer ${await auth.currentUser.getIdToken()}`
    const response = await fetch(`${CONFIG.socketUrl.replace(/\/+$/, '')}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    const data = await response.json().catch(() => ({}))
    return response.ok ? data : { ok: false, reason: data.error || `http-${response.status}` }
  } catch (error) {
    return { ok: false, reason: error?.name === 'AbortError' ? 'timeout' : 'server-unreachable' }
  } finally {
    clearTimeout(timer)
  }
}

/** Register this browser's FCM token privately on the authenticated server. */
export function registerPushToken(token) {
  return postPush('/push/register', { token: String(token || '').trim() }, 8_000)
}

/** Acknowledge a data-only DM push after the foreground app receives it. The
 * one-message capability token is validated and consumed server-side. */
export function acknowledgeDirectMessagePush({ chatId, messageId, deliveryAckToken }) {
  if (!chatId || !messageId || !/^[a-f0-9]{64}$/i.test(String(deliveryAckToken || ''))) {
    return Promise.resolve({ ok: false, reason: 'invalid-receipt' })
  }
  return postPush('/push/direct-message/ack', { chatId, messageId, deliveryAckToken }, 8_000, { authRequired: false })
}

/** Fan an already-persisted operator broadcast out to opted-in devices. */
export function dispatchGlobalNotificationPush({ notificationId }) {
  return postPush('/push/global-notification', { notificationId }, 12_000)
}
