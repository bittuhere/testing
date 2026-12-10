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
      body = data.body || 'Open Arcade Hub to read it.'
      url = data.url || ('./index.html#/messages/' + encodeURIComponent(data.fromUid || ''))
      tag = data.tag || ('friend-message-' + (data.fromUid || 'friend'))
    } else if (type === 'admin-global') {
      tag = data.tag || ('global-' + (data.notificationId || 'arcade-hub'))
    } else if (type === 'game-invite' || data.code) {
      url = data.url || (data.game ? './index.html#/game/' + encodeURIComponent(data.game) + '?room=' + encodeURIComponent(data.code || '') : url)
      tag = data.tag || ('invite-' + (data.code || 'arcade-hub'))
    }

    var resolvedUrl = new URL(url, self.location.href).href
    var icon = new URL(data.icon || './icon-192.png', self.location.href).href
    var badge = new URL(data.badge || './favicon-96.png', self.location.href).href
    self.registration.showNotification(title, {
      body: body,
      icon: icon,
      badge: badge,
      tag: tag,
      renotify: false,
      data: { url: resolvedUrl },
    })
  })

  self.addEventListener('notificationclick', function (event) {
    event.notification.close()
    var target = (event.notification.data && event.notification.data.url) || new URL('./index.html', self.location.href).href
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
