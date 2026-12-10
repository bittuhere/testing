// Best-effort bridge to the authenticated server-side FCM dispatcher.
// A persisted message/announcement must remain successful if push is offline.
import { auth } from '../firebase.js'
import CONFIG, { isFirebaseConfigured } from '../config.js'

async function postPush(path, payload, timeoutMs) {
  if (import.meta.env?.VITE_USE_FIREBASE_EMULATOR === 'true') {
    return { ok: false, reason: 'emulator' }
  }
  if (!isFirebaseConfigured || !auth?.currentUser || typeof fetch !== 'function') {
    return { ok: false, reason: 'push-unavailable' }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const token = await auth.currentUser.getIdToken()
    const response = await fetch(`${CONFIG.socketUrl.replace(/\/+$/, '')}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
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

/** Notify opted-in devices for a committed direct message; never blocks sending. */
export function dispatchDirectMessagePush({ chatId, messageId }) {
  return postPush('/push/direct-message', { chatId, messageId }, 4_000)
}

/** Fan an already-persisted operator broadcast out to opted-in devices. */
export function dispatchGlobalNotificationPush({ notificationId }) {
  return postPush('/push/global-notification', { notificationId }, 12_000)
}
