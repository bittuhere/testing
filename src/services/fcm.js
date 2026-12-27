// Arcade Hub — web push notifications (FCM)
// FCM is optional: in-app notifications remain available without a VAPID key.
// This module enables push for friend messages, operator broadcasts and game
// invites (including when Arcade Hub is closed) once the operator
// generates a Web Push certificate key pair (Firebase console → Cloud
// Messaging → Web Push certificates) and sets VITE_FIREBASE_VAPID_KEY.
import CONFIG, { isFirebaseConfigured } from '../config.js'
import { saveFcmToken } from './db.js'
import { acknowledgeDirectMessagePush } from './push.js'

export function pushSupported() {
  return !!(
    isFirebaseConfigured &&
    CONFIG.firebase.vapidKey &&
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator
  )
}

function getAppBaseUrl() {
  const base = new URL(import.meta.env.BASE_URL || './', window.location.href)
  base.search = ''
  base.hash = ''
  if (!base.pathname.endsWith('/')) base.pathname += '/'
  return base
}

function notificationActionFor(type, data) {
  if (type === 'direct-message') return { action: 'open-chat', title: 'Open chat' }
  if (type === 'game-invite' || data.code) return { action: 'join-game', title: 'Join game' }
  if (type === 'admin-global') return { action: 'view-update', title: 'View update' }
  return { action: 'open-arcade', title: 'Open Arcade Hub' }
}

async function registerPushServiceWorker() {
  const base = getAppBaseUrl()
  const scriptUrl = new URL('firebase-messaging-sw.js', base).href
  // Keep the FCM worker at the exact scope of the installed app. In particular,
  // do not use `navigator.serviceWorker.ready` here: a nested game worker can
  // otherwise be selected for foreground notifications and their click events.
  const registration = await navigator.serviceWorker.register(scriptUrl, { scope: base.pathname })
  return waitForPushWorker(registration)
}

/** Show a single native notification for data-only pushes received in a foreground tab. */
export async function listenForForegroundPush() {
  if (!isFirebaseConfigured || typeof window === 'undefined' || !('serviceWorker' in navigator)) return () => {}
  const supported = await import('firebase/messaging').then((m) => m.isSupported()).catch(() => false)
  if (!supported) return () => {}
  const [{ getMessaging, onMessage }, { app }] = await Promise.all([
    import('firebase/messaging'),
    import('../firebase.js'),
  ])
  if (!app) return () => {}
  return onMessage(getMessaging(app), async (payload) => {
    const data = payload.data || {}
    const type = data.type || ''
    if (type === 'direct-message' && data.deliveryAckToken) {
      void acknowledgeDirectMessagePush({
        chatId: data.chatId,
        messageId: data.messageId,
        deliveryAckToken: data.deliveryAckToken,
      }).catch((error) => console.warn('[fcm] foreground delivery receipt failed:', error?.message))
    }
    if (!('Notification' in window) || Notification.permission !== 'granted') return
    const title = data.title || (type === 'direct-message' ? 'New friend message' : 'Arcade Hub')
    const body = data.body || (type === 'direct-message' ? 'New message' : 'You have a new Arcade Hub update.')
    const url = data.url || './index.html#/notifications'
    const tag = data.tag || (type === 'direct-message'
      ? `friend-message-${data.fromUid || 'friend'}`
      : type === 'admin-global'
        ? `global-${data.notificationId || 'arcade-hub'}`
        : `invite-${data.code || 'arcade-hub'}`)
    const base = getAppBaseUrl()
    const resolvedUrl = new URL(url, base).href
    const action = notificationActionFor(type, data)
    const options = {
      body,
      icon: new URL(data.icon || 'icon-192.png', base).href,
      badge: new URL(data.badge || 'notification-badge-96.png', base).href,
      tag,
      renotify: false,
      data: { url: resolvedUrl, actionUrls: { [action.action]: resolvedUrl } },
    }
    // These are app actions. Chrome may separately show its own Unsubscribe
    // control on Android; the site cannot suppress that user-safety UI.
    if (Number(Notification.maxActions) > 0) options.actions = [action]
    try {
      const registration = await registerPushServiceWorker()
      await registration.showNotification(title, options)
    } catch (error) {
      console.warn('[fcm] foreground notification could not be shown:', error?.message)
    }
  })
}

async function waitForPushWorker(registration, timeoutMs = 15_000) {
  if (registration?.active?.state === 'activated') return registration
  const worker = registration?.installing || registration?.waiting
  if (!worker) throw new Error('The push service worker did not start installing.')
  await new Promise((resolve, reject) => {
    let settled = false
    const finish = (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      worker.removeEventListener('statechange', inspect)
      error ? reject(error) : resolve()
    }
    const inspect = () => {
      if (registration.active?.state === 'activated' || worker.state === 'activated') finish()
      else if (worker.state === 'redundant') finish(new Error('The push service worker became redundant before activation.'))
    }
    const timer = setTimeout(() => finish(new Error('The push service worker took too long to activate.')), timeoutMs)
    worker.addEventListener('statechange', inspect)
    inspect()
  })
  if (registration.active?.state !== 'activated') throw new Error('The push service worker is not active.')
  return registration
}

/** Ask permission, register the SW, mint a token, save it against the user. */
export async function enablePushNotifications() {
  if (!pushSupported()) {
    return { ok: false, reason: 'Push is not set up yet — the operator must add a VAPID key (see README). In-app notifications still work.' }
  }
  try {
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') {
      return { ok: false, reason: 'Notifications were blocked. Enable them in your browser site settings, then try again.' }
    }
    const supported = await import('firebase/messaging').then((m) => m.isSupported()).catch(() => false)
    if (!supported) return { ok: false, reason: 'This browser does not support web push.' }

    const [{ getMessaging, getToken }, { app }] = await Promise.all([
      import('firebase/messaging'),
      import('../firebase.js'),
    ])
    if (!app) return { ok: false, reason: 'Firebase is not configured.' }

    const activeRegistration = await registerPushServiceWorker()
    const token = await getToken(getMessaging(app), {
      vapidKey: CONFIG.firebase.vapidKey,
      serviceWorkerRegistration: activeRegistration,
    })
    if (!token) return { ok: false, reason: 'No push token was issued. Check the VAPID key and try again.' }
    const saved = await saveFcmToken(token)
    if (!saved) return { ok: false, reason: 'This device could not be registered with the push server. Check your sign-in and server setup, then try again.' }
    return { ok: true }
  } catch (err) {
    console.error('[fcm]', err)
    return { ok: false, reason: 'Something went wrong enabling push. Try again in a moment.' }
  }
}
