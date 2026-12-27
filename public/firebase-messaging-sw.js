// Arcade Hub — Firebase Cloud Messaging background handler
// Served at the app root so the push subscription covers the whole site.
// Uses Firebase's compat CDN builds because service workers are classic scripts.
// Message bodies are intentionally not included in direct-message push payloads.
importScripts('https://www.gstatic.com/firebasejs/12.19.0/firebase-app-compat.js')
importScripts('https://www.gstatic.com/firebasejs/12.19.0/firebase-messaging-compat.js')

// Keep these public web-app values in sync with src/config.js.
var firebaseConfig = {
  apiKey: 'AIzaSyDCxIwIqiYc2FxT8qq1fbAsm2ym5DaFmsw',
  authDomain: 'formywebfirebase.firebaseapp.com',
  projectId: 'formywebfirebase',
  storageBucket: 'formywebfirebase.firebasestorage.app',
  messagingSenderId: '451953941862',
  appId: '1:451953941862:web:b5f8394f99e17b232f3ca7',
}

function getNotificationAction(type, data) {
  if (type === 'direct-message') return { action: 'open-chat', title: 'Open chat' }
  if (type === 'game-invite' || data.code) return { action: 'join-game', title: 'Join game' }
  if (type === 'admin-global') return { action: 'view-update', title: 'View update' }
  return { action: 'open-arcade', title: 'Open Arcade Hub' }
}

function acknowledgeDirectMessageReceipt(data) {
  if (data.type !== 'direct-message' || !data.chatId || !data.messageId
    || !/^[a-f0-9]{64}$/i.test(String(data.deliveryAckToken || '')) || !data.deliveryAckUrl) {
    return Promise.resolve()
  }
  var endpoint
  try { endpoint = new URL(data.deliveryAckUrl) } catch (_) { return Promise.resolve() }
  if (endpoint.protocol !== 'https:') return Promise.resolve()
  var controller = new AbortController()
  var timer = setTimeout(function () { controller.abort() }, 5000)
  return fetch(endpoint.href, {
    method: 'POST',
    mode: 'cors',
    credentials: 'omit',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chatId: data.chatId,
      messageId: data.messageId,
      deliveryAckToken: data.deliveryAckToken,
    }),
    signal: controller.signal,
  }).then(function (response) {
    if (!response.ok) console.warn('[firebase-messaging-sw] Delivery receipt was not accepted:', response.status)
  }).catch(function (err) {
    console.warn('[firebase-messaging-sw] Delivery receipt could not reach the server:', err && err.name || 'network-error')
  }).finally(function () { clearTimeout(timer) })
}

try {
  firebase.initializeApp(firebaseConfig)
  var messaging = firebase.messaging()
  messaging.onBackgroundMessage(function (payload) {
    var data = payload.data || {}
    var type = data.type || ''
    // The server sends data-only messages; the service worker owns display so
    // background notifications are shown exactly once with a privacy-safe body.
    var title = data.title || 'Arcade Hub'
    var body = data.body || 'You have a new Arcade Hub update.'
    var url = data.url || './index.html#/notifications'
    var tag = data.tag || 'arcade-hub'

    if (type === 'direct-message') {
      title = data.title || 'New friend message'
      body = data.body || 'New message'
      url = data.url || ('./index.html#/messages/' + encodeURIComponent(data.fromUid || ''))
      tag = data.tag || ('friend-message-' + (data.fromUid || 'friend'))
    } else if (type === 'admin-global') {
      tag = data.tag || ('global-' + (data.notificationId || 'arcade-hub'))
    } else if (type === 'game-invite' || data.code) {
      url = data.url || (data.game ? './index.html#/game/' + encodeURIComponent(data.game) + '?room=' + encodeURIComponent(data.code || '') : url)
      tag = data.tag || ('invite-' + (data.code || 'arcade-hub'))
    }

    var resolvedUrl = new URL(url, self.location.href).href
    var action = getNotificationAction(type, data)
    var actionUrls = {}
    actionUrls[action.action] = resolvedUrl
    var icon = new URL(data.icon || './icon-192.png', self.location.href).href
    // Android treats `badge` as a monochrome alpha mask. Keep this dedicated
    // transparent white silhouette separate from the full-colour app icon.
    var badge = new URL(data.badge || './notification-badge-96.png', self.location.href).href
    var options = {
      body: body,
      icon: icon,
      badge: badge,
      tag: tag,
      renotify: false,
      data: { url: resolvedUrl, actionUrls: actionUrls },
    }
    // Chrome's Android Unsubscribe control is browser-owned. These are the
    // separate, app-provided actions and cannot replace the browser control.
    if (typeof Notification !== 'undefined' && Number(Notification.maxActions) > 0) {
      options.actions = [action]
    }
    var notificationPromise = self.registration.showNotification(title, options)
    var receiptPromise = acknowledgeDirectMessageReceipt(data)
    return Promise.all([notificationPromise, receiptPromise]).then(function () { return undefined })
  })

  self.addEventListener('notificationclick', function (event) {
    event.notification.close()
    var notificationData = event.notification.data || {}
    // A contextual action opens the same deep link as tapping the notification.
    var actionUrl = event.action && notificationData.actionUrls && notificationData.actionUrls[event.action]
    var target = actionUrl || notificationData.url || new URL('./index.html', self.location.href).href
    event.waitUntil(
      clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
        for (var i = 0; i < list.length; i++) {
          if (new URL(list[i].url).origin === self.location.origin && 'focus' in list[i]) {
            list[i].navigate(target)
            return list[i].focus()
          }
        }
        return clients.openWindow(target)
      })
    )
  })
} catch (err) {
  // Local Demo Mode does not use FCM.
  console.log('[firebase-messaging-sw] Push disabled:', err)
}
