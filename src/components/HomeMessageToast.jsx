// Arcade Hub — Android-style heads-up DM notification toast (Home screen only)
// Shown when push notifications are NOT enabled and a friend sends a direct message.
import { useEffect, useState, useCallback, useRef } from 'react'
import { Link } from 'react-router-dom'
import { MessageCircle, X } from 'lucide-react'
import { useAuth } from '../context/AuthContext.jsx'
import { sfx } from '../services/sfx.js'
import { getSocket } from '../services/socket.js'

function isBrowserPushEnabled(uid) {
  if (!uid) return false
  try {
    return localStorage.getItem(`ah.push.enabled.v2.${uid}`) === '1'
      && typeof Notification !== 'undefined'
      && Notification.permission === 'granted'
  } catch {
    return false
  }
}

const AUTO_HIDE_MS = 5500

export default function HomeMessageToast() {
  const { profile } = useAuth()
  const [incoming, setIncoming] = useState(null)
  const [pushPrefsRevision, setPushPrefsRevision] = useState(0)
  const timerRef = useRef(null)

  useEffect(() => {
    const refreshPushPrefs = (event) => {
      if (event?.type === 'storage' && event.key && !event.key.startsWith('ah.push.enabled.v2.')) return
      setPushPrefsRevision((revision) => revision + 1)
    }
    window.addEventListener('ah:push-enabled', refreshPushPrefs)
    window.addEventListener('storage', refreshPushPrefs)
    return () => {
      window.removeEventListener('ah:push-enabled', refreshPushPrefs)
      window.removeEventListener('storage', refreshPushPrefs)
    }
  }, [])

  const dismiss = useCallback(() => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    setIncoming(null)
  }, [])

  useEffect(() => {
    if (!profile?.uid || isBrowserPushEnabled(profile.uid)) return undefined

    let socket = null
    try {
      socket = getSocket(profile)
    } catch {
      return undefined
    }
    if (!socket) return undefined

    const onMessage = (payload) => {
      const msg = payload?.message || payload
      if (!msg || !msg.senderUid || msg.senderUid === profile.uid) return
      const text = String(msg.text || 'Sent you a message').replace(/\s+/g, ' ').trim()
      const preview = text.length > 96 ? `${text.slice(0, 95)}…` : text
      setIncoming({
        id: msg.id || `${Date.now()}`,
        senderUid: msg.senderUid,
        senderName: msg.senderName || 'Friend',
        preview,
      })
      sfx.notify()
      if (timerRef.current) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => setIncoming(null), AUTO_HIDE_MS)
    }

    socket.on('dm:new', onMessage)
    socket.on('dm:message', onMessage)
    return () => {
      socket.off('dm:new', onMessage)
      socket.off('dm:message', onMessage)
      if (timerRef.current) window.clearTimeout(timerRef.current)
      timerRef.current = null
      setIncoming(null)
    }
  }, [profile?.uid, profile?.username, pushPrefsRevision])

  if (!incoming) return null

  return (
    <div className="home-android-toast" role="status" aria-live="polite">
      <div className="home-android-toast-icon" aria-hidden="true">
        <MessageCircle size={18} />
      </div>
      <Link
        to={`/messages/${encodeURIComponent(incoming.senderUid)}`}
        className="home-android-toast-body"
        onClick={dismiss}
      >
        <div className="home-android-toast-top">
          <strong>@{incoming.senderName}</strong>
          <span>now</span>
        </div>
        <p>{incoming.preview}</p>
      </Link>
      <button type="button" className="home-android-toast-close" onClick={dismiss} aria-label="Dismiss notification">
        <X size={16} />
      </button>
    </div>
  )
}
