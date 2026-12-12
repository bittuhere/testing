// Arcade Hub — notifications: operator broadcasts + targeted private alerts
// Game invites deep-link straight into the room. Repeated invites from the
// same player for the same game collapse into ONE card — the Join button
// always opens the newest room. Room liveness is probed against the
// multiplayer server; once a room expires its Join button becomes "Expired".
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { listMyNotifications, markNotificationsReadByIds, deleteNotificationsByIds } from '../services/db.js'
import { pushSupported, enablePushNotifications } from '../services/fcm.js'
import { useAuth } from '../context/AuthContext.jsx'
import SEO from '../components/SEO.jsx'
import CONFIG from '../config.js'
import { getGame } from '../data/games.js'
import { Megaphone, Lock, Gamepad2, BellOff, Loader2, Bell, BellRing, Trash2, X } from 'lucide-react'
import { sfx } from '../services/sfx.js'
import { useUI } from '../context/UIContext.jsx'

const dayLabel = (ts) => {
  const d = new Date(ts)
  const now = new Date()
  const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === now.toDateString()) return `Today · ${time}`
  const y = new Date(now); y.setDate(now.getDate() - 1)
  if (d.toDateString() === y.toDateString()) return `Yesterday · ${time}`
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

export default function Notifications() {
  const { profile, unreadNotif, refreshBadges } = useAuth()
  const { toast, confirm } = useUI()
  const [pushBusy, setPushBusy] = useState(false)
  const pushStorageKey = profile?.uid ? `ah.push.enabled.v2.${profile.uid}` : null
  const [pushDone, setPushDone] = useState(false)
  const [tab, setTab] = useState('all') // all | global | private
  const [data, setData] = useState({ global: [], private: [] })
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [joiningKey, setJoiningKey] = useState(null)
  const [deletingKey, setDeletingKey] = useState(null)
  // roomCode → 'checking' | true | false | 'unknown'
  const [roomsAlive, setRoomsAlive] = useState({})
  const navigate = useNavigate()

  useEffect(() => {
    setPushDone(!!pushStorageKey && localStorage.getItem(pushStorageKey) === '1')
  }, [pushStorageKey])

  const enablePush = async () => {
    setPushBusy(true)
    const result = await enablePushNotifications()
    setPushBusy(false)
    if (result.ok) {
      if (pushStorageKey) localStorage.setItem(pushStorageKey, '1')
      setPushDone(true)
      toast('Push enabled — friend messages, operator broadcasts and game invites can reach this device.', 'success')
      sfx.coin()
    } else {
      toast(result.reason || 'Push could not be enabled.', 'error')
    }
  }

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      setData(await listMyNotifications(80))
    } catch (error) {
      console.error('[notifications] failed to load:', error?.code || error?.message || error)
      const message = error?.userMessage || 'Could not load notifications. Check your connection and retry.'
      setLoadError(message)
      toast(message, 'error')
    } finally { setLoading(false) }
  }, [toast])

  useEffect(() => { load() }, [load])

  const visible = useMemo(() => {
    if (tab === 'global') return data.global.map((n) => ({ ...n, scope: 'global' }))
    if (tab === 'private') return data.private.map((n) => ({ ...n, scope: 'private' }))
    return [...data.global.map((n) => ({ ...n, scope: 'global' })), ...data.private.map((n) => ({ ...n, scope: 'private' }))].sort((a, b) => b.ts - a.ts)
  }, [data, tab])

  const isUnread = useCallback((n) => !(n.readBy || []).includes(profile?.uid), [profile?.uid])

  // Auto-mark notifications as read the moment they render on screen.
  useEffect(() => {
    if (loading) return
    const uid = profile?.uid
    if (!uid) return
    const unread = [...data.global, ...data.private].filter((n) => !(n.readBy || []).includes(uid))
    if (unread.length === 0) return
    const ids = unread.map((n) => n.id).filter(Boolean)
    setData((d) => ({
      global: d.global.map((n) => (ids.includes(n.id) ? { ...n, readBy: [...(n.readBy || []), uid] } : n)),
      private: d.private.map((n) => (ids.includes(n.id) ? { ...n, readBy: [...(n.readBy || []), uid] } : n)),
    }))
    refreshBadges()
    if (ids.length) markNotificationsReadByIds(ids).catch(() => {})
  }, [data, loading, profile?.uid, refreshBadges])

  // Collapse repeated invites: one card per (sender, game), newest room wins.
  const cards = useMemo(() => {
    const gameNameFor = (n) => {
      const g = getGame(n.gameId)
      if (g?.name) return g.name
      const m = /invited you to play (.+?)$/i.exec(n.title || '')
      return m ? m[1].trim() : 'a multiplayer game'
    }
    const invites = visible.filter((n) => n.type === 'invite')
    const singles = visible.filter((n) => n.type !== 'invite').map((n) => ({
      kind: 'single', key: n.id ?? `${n.scope}-${n.ts}`, ts: n.ts, scope: n.scope, n, unread: isUnread(n),
    }))
    const groups = new Map()
    for (const n of invites) {
      const k = `${n.createdBy || '?'}::${n.gameId || 'game'}`
      if (!groups.has(k)) groups.set(k, [])
      groups.get(k).push(n)
    }
    const inviteCards = [...groups.entries()].map(([k, list]) => {
      const items = [...list].sort((a, b) => b.ts - a.ts)
      const latest = items[0]
      const ids = items.map((x) => x.id).filter(Boolean)
      return {
        kind: 'inviteGroup',
        key: k,
        ids,
        count: items.length,
        n: latest,
        ts: latest.ts,
        scope: 'private',
        roomCode: latest.roomCode || null,
        gameId: latest.gameId,
        gameName: gameNameFor(latest),
        unread: items.some(isUnread),
      }
    })
    return [...singles, ...inviteCards].sort((a, b) => b.ts - a.ts)
  }, [visible, isUnread])

  // Probe room liveness for invite room codes (unique set, hard-capped at 40).
  useEffect(() => {
    const codes = [...new Set(
      cards.filter((c) => c.kind === 'inviteGroup' && c.roomCode).map((c) => c.roomCode)
    )].slice(0, 40)
    const missing = codes.filter((c) => roomsAlive[c] === undefined)
    if (!missing.length) return undefined
    setRoomsAlive((r) => {
      const next = { ...r }
      for (const c of missing) next[c] = 'checking'
      return next
    })
    let cancelled = false
    ;(async () => {
      await Promise.all(missing.map(async (code) => {
        const ctrl = new AbortController()
        const t = setTimeout(() => ctrl.abort(), 6000)
        try {
          const res = await fetch(`${CONFIG.socketUrl}/room/${encodeURIComponent(code)}`, { signal: ctrl.signal })
          const j = await res.json().catch(() => null)
          if (cancelled) return
          setRoomsAlive((r) => ({ ...r, [code]: j?.exists === true ? true : j?.exists === false ? false : 'unknown' }))
        } catch {
          if (!cancelled) setRoomsAlive((r) => ({ ...r, [code]: 'unknown' })) // probe failed — let the user try
        } finally {
          clearTimeout(t)
        }
      }))
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards])

  const handleJoinGroup = async (card) => {
    if (joiningKey) return
    setJoiningKey(card.key)
    const uid = profile?.uid
    if (card.ids.length && uid) {
      setData((d) => ({
        global: d.global,
        private: d.private.map((x) => (card.ids.includes(x.id) && !(x.readBy || []).includes(uid)
          ? { ...x, readBy: [...(x.readBy || []), uid] }
          : x)),
      }))
      markNotificationsReadByIds(card.ids).catch(() => {})
    }
    refreshBadges()
    if (card.gameId && card.roomCode) navigate(`/game/${card.gameId}?room=${card.roomCode}`)
    setJoiningKey(null)
  }

  const removeInvites = async (card) => {
    if (deletingKey) return
    if (card.count > 1) {
      const ok = await confirm({
        title: `Delete ${card.count} invites?`,
        message: `This removes every ${card.gameName} invite from ${card.n.createdBy} (including older rooms). This cannot be undone.`,
        confirmText: 'Delete all',
        tone: 'danger',
      })
      if (!ok) return
    }
    setDeletingKey(card.key)
    try {
      await deleteNotificationsByIds(card.ids)
      setData((d) => ({ global: d.global, private: d.private.filter((x) => !card.ids.includes(x.id)) }))
      refreshBadges()
      toast(card.count > 1 ? `${card.count} invites removed.` : 'Invite removed.', 'success')
      sfx.coin()
    } catch {
      toast('Could not delete — the invite is still here. Try again.', 'error')
    } finally {
      setDeletingKey(null)
    }
  }

  return (
    <div className="page container">
      <SEO title="Notifications" description="Arcade Hub notifications — global broadcasts from the operator, private alerts, and game invites." path="notifications" />
      <div className="page-head">
        <div>
          <span className="eyebrow">Your inbox</span>
          <h1 className="page-title">Notifications <span className="hl">{unreadNotif > 0 ? `(${unreadNotif})` : ''}</span></h1>
          <p className="page-sub"><strong>Global</strong> = announcements from the operator to every player. <strong>Private</strong> = alerts and game invites visible only to you. Repeat invites from the same player are grouped together.</p>
        </div>
        <div className="notif-head-actions">
          {pushSupported() && (
            <button className="btn btn-ghost btn-sm" onClick={enablePush} disabled={pushBusy || pushDone} title={pushDone ? 'Push notifications are on for this device' : 'Get push alerts for friend messages, operator broadcasts and game invites'}>
              {pushBusy ? <Loader2 size={15} className="spin" /> : pushDone ? <BellRing size={15} /> : <Bell size={15} />}
              {pushDone ? 'Push on' : 'Enable push'}
            </button>
          )}

        </div>
      </div>

      <div className="lb-tabs" role="tablist">
        {['all', 'global', 'private'].map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`lb-tab ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>
            {t === 'all' ? <Bell size={14} /> : t === 'global' ? <Megaphone size={14} /> : <Lock size={14} />}
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="page-loading"><Loader2 size={28} className="spin" /><p>Checking the wire…</p></div>
      ) : loadError ? (
        <div className="drive-empty">
          <BellOff size={46} strokeWidth={1.4} />
          <h3>Inbox couldn’t load</h3>
          <p>{loadError}</p>
          <button className="btn btn-secondary" style={{ marginTop: 14 }} onClick={load}>Retry</button>
        </div>
      ) : cards.length === 0 ? (
        <div className="drive-empty">
          <BellOff size={46} strokeWidth={1.4} />
          <h3>All quiet on the arcade front</h3>
          <p>Operator broadcasts and private game invites land here. If push is enabled, friend messages and broadcasts can also reach your device.</p>
          <Link to="/friends" className="btn btn-secondary" style={{ marginTop: 14 }}>Go to Friends</Link>
        </div>
      ) : (
        <div className="notif-list">
          {cards.map((card) => {
            const n = card.n
            const unread = card.unread
            const invite = card.kind === 'inviteGroup'
            const alive = invite && card.roomCode ? roomsAlive[card.roomCode] : undefined
            return (
              <article key={card.key} className={`notif-card ${unread ? 'unread' : ''}`}>
                <div className={`notif-icon ${invite ? 'invite' : card.scope === 'private' ? 'private' : ''}`}>
                  {invite ? <Gamepad2 size={20} /> : card.scope === 'global' ? <Megaphone size={20} /> : <Lock size={20} />}
                </div>
                <div className="notif-body">
                  <div className="notif-head">
                    <strong>
                      {n.title}
                      {invite && card.count > 1 && <span className="notif-count-badge">×{card.count}</span>}
                    </strong>
                    <span className="notif-time">{dayLabel(n.ts)}</span>
                  </div>
                  <p>
                    {invite && card.count > 1
                      ? `${card.count} invites from ${n.createdBy} — joining opens the newest ${card.gameName} room${card.roomCode ? ` (${card.roomCode})` : ''}.`
                      : n.body}
                  </p>
                  <div className="notif-foot">
                    <span className={`notif-scope ${card.scope}`}>{card.scope === 'global' ? 'GLOBAL · from operator' : invite ? 'GAME INVITE' : 'PRIVATE'} · by {n.createdBy}</span>
                    {invite && card.roomCode && (
                      alive === false ? (
                        <button type="button" className="btn btn-secondary btn-sm notif-expired" disabled title="This room expired — ask for a fresh invite">
                          <X size={14} /> Expired
                        </button>
                      ) : (alive === 'checking' || alive === undefined) ? (
                        <button type="button" className="btn btn-secondary btn-sm" disabled title="Checking whether the room is still open…">
                          <Loader2 size={14} className="spin" /> Checking…
                        </button>
                      ) : (
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => handleJoinGroup(card)} disabled={!!joiningKey}>
                          {joiningKey === card.key ? <Loader2 size={14} className="spin" /> : null} Join game <span className="room-code">{card.roomCode}</span>
                        </button>
                      )
                    )}
                    {invite && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm notif-delete-btn"
                        onClick={() => removeInvites(card)}
                        disabled={deletingKey === card.key}
                        aria-label={card.count > 1 ? `Delete all ${card.count} invites from ${n.createdBy}` : 'Delete invite'}
                        title={card.count > 1 ? `Delete all ${card.count} invites` : 'Delete invite'}
                      >
                        {deletingKey === card.key ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />}
                      </button>
                    )}
                  </div>
                </div>
                {unread && <span className="unread-dot" aria-label="Unread" />}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
