// Arcade Hub — auth context: session, presence, unread badges, site settings
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import * as api from '../services/db.js'
import { setPresence } from '../services/db.js'
import { closeSocket } from '../services/socket.js'

const AuthContext = createContext(null)
export const useAuth = () => {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}

export function AuthProvider({ children }) {
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [unreadNotif, setUnreadNotif] = useState(0)
  const [settings, setSettings] = useState({ maintenance: false, announcement: '' })
  const heartbeatRef = useRef(null)

  const refreshBadges = useCallback(async () => {
    try {
      setUnreadNotif(await api.unreadNotificationCount())
    } catch { /* non-fatal */ }
  }, [])

  const refreshSettings = useCallback(async () => {
    try { setSettings(await api.getSiteSettings()) } catch { /* keep defaults */ }
  }, [])

  const updateMyProfile = useCallback(async (partial) => {
    const updated = await api.updateMyProfile(partial)
    if (updated) setProfile((current) => current?.uid === updated.uid ? { ...current, ...updated } : current)
    return updated
  }, [])

  useEffect(() => {
    const unsub = api.subscribeAuth((p) => {
      setProfile(p)
      setLoading(false)
      if (p) refreshBadges()
      else setUnreadNotif(0)
    })
    refreshSettings()
    const settingsTimer = setInterval(refreshSettings, 30000)
    window.addEventListener('ah:settings', refreshSettings)
    return () => {
      unsub()
      clearInterval(settingsTimer)
      window.removeEventListener('ah:settings', refreshSettings)
    }
  }, [refreshBadges, refreshSettings])

  // Presence heartbeat + "last seen" — skip when tab is hidden
  useEffect(() => {
    if (!profile) { clearInterval(heartbeatRef.current); return }
    void setPresence(true).catch(() => {})
    clearInterval(heartbeatRef.current)
    heartbeatRef.current = setInterval(() => {
      if (document.visibilityState === 'visible') void setPresence(true).catch(() => {})
    }, 60 * 1000)
    const onUnload = () => { void setPresence(false).catch(() => {}) }
    const onVisibility = () => { void setPresence(document.visibilityState === 'visible').catch(() => {}) }
    window.addEventListener('beforeunload', onUnload)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearInterval(heartbeatRef.current)
      window.removeEventListener('beforeunload', onUnload)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [profile?.uid])

  // Poll badges while signed in — slow cadence + visibility-aware (Spark-plan friendly)
  useEffect(() => {
    if (!profile) return undefined
    const tick = () => { if (typeof document === 'undefined' || !document.hidden) refreshBadges() }
    const t = setInterval(tick, 90000)
    const onAny = () => refreshBadges()
    const onVisible = () => { if (!document.hidden) refreshBadges() }
    window.addEventListener('ah:notifications', onAny)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(t)
      window.removeEventListener('ah:notifications', onAny)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [profile?.uid, refreshBadges])

  const logout = useCallback(async () => {
    const oldUid = profile?.uid
    if (oldUid) {
      try { localStorage.removeItem(`ah.push.enabled.v2.${oldUid}`) } catch { /* ignore */ }
      try { localStorage.removeItem(`ah.push.${oldUid}`) } catch { /* ignore */ }
      try { window.dispatchEvent(new Event('ah:push-enabled')) } catch { /* ignore */ }
    }
    try {
      const { getApps } = await import('firebase/app')
      if (getApps().length > 0 && typeof window !== 'undefined' && 'serviceWorker' in navigator) {
        const { getMessaging, deleteToken, isSupported } = await import('firebase/messaging')
        if (await isSupported()) {
          await deleteToken(getMessaging()).catch(() => {})
        }
      }
    } catch { /* ignore */ }
    await api.signOutUser()
    closeSocket()
  }, [profile?.uid])

  const role = profile?.role || 'member'
  const isOperator = role === 'operator'
  const isAdmin = role === 'admin' || isOperator
  const isViewer = ['viewer', 'admin', 'operator'].includes(role)
  const canAccessAdmin = isViewer
  const value = {
    profile,
    role,
    loading,
    authReady: !loading,
    isOperator,
    isAdmin,
    isViewer,
    canAccessAdmin,
    mode: api.mode,
    unreadNotif,
    settings,
    refreshBadges,
    refreshSettings,
    logout,
    signUpWithEmail: api.signUpWithEmail,
    registrationBootstrapStatus: api.registrationBootstrapStatus,
    signInWithIdentifier: api.signInWithIdentifier,
    signInWithGoogle: api.signInWithGoogle,
    completeGoogleProfile: api.completeGoogleProfile,
    updateMyProfile,
    usernameAvailable: api.usernameAvailable,
    getProfileByUsername: api.getProfileByUsername,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
