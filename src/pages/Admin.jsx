// Arcade Hub — operator admin panel
// Sections: Overview · Users · Leaderboards · Notifications · Inbox · Settings
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../context/AuthContext.jsx'
import { useUI } from '../context/UIContext.jsx'
import SEO from '../components/SEO.jsx'
import Avatar from '../components/Avatar.jsx'
import CustomSelect from '../components/CustomSelect.jsx'
import { LEADERBOARD_GAMES } from '../data/games.js'
import { PACMAN_DIFFICULTIES, PACMAN_LEADERBOARDS, PACMAN_MODES, pacmanLeaderboardId } from '../data/pacmanLeaderboard.js'
import { getLeaderboard, getProfileByUsername } from '../services/db.js'
import * as admin from '../services/db.js'
import {
  LayoutDashboard, Users, Trophy, Megaphone, Inbox, Settings,
  Loader2, Search, Download, Ban, Trash2, ShieldCheck,
  Send, Globe2, Lock, Wrench, Save, AlertTriangle, UserRoundX, KeyRound,
} from 'lucide-react'
import { sfx } from '../services/sfx.js'

const ROLE_LEVEL = { member: 0, viewer: 1, admin: 2, operator: 3 }
const SECTIONS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'leaderboards', label: 'Leaderboards', icon: Trophy },
  { id: 'notifications', label: 'Notifications', icon: Megaphone },
  { id: 'inbox', label: 'Inbox', icon: Inbox },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'legacy-restore', label: 'Legacy restore', icon: KeyRound },
]
const ADMIN_SCORE_BOARDS = [
  ...LEADERBOARD_GAMES.filter((game) => game.id !== 'pacman').map((game) => ({ id: game.id, name: game.name })),
  ...PACMAN_LEADERBOARDS.map((board) => ({ id: board.id, name: `Pac-Man · ${board.label}` })),
]

export default function Admin() {
  const { role } = useAuth()
  const { toast } = useUI()
  const [section, setSection] = useState('overview')
  const [stats, setStats] = useState(null)
  const [lbSnapshot, setLbSnapshot] = useState(null)
  const isOperator = role === 'operator'
  const canManage = (ROLE_LEVEL[role] || 0) >= ROLE_LEVEL.admin
  const sections = useMemo(() => SECTIONS.filter((item) => {
    if (item.id === 'settings') return isOperator
    if (item.id === 'legacy-restore') return isOperator && admin.isFirebaseConfigured
    return true
  }), [isOperator])

  const refreshStats = useCallback(async () => {
    try {
      const result = await admin.adminDashboard()
      setStats(result.stats)
      setLbSnapshot(result.boards)
    } catch (e) { toast(e?.userMessage || 'Could not load admin stats.', 'error') }
  }, [toast])

  useEffect(() => { refreshStats() }, [refreshStats])
  useEffect(() => {
    if (!sections.some((item) => item.id === section)) setSection('overview')
  }, [sections, section])

  if ((ROLE_LEVEL[role] || 0) < ROLE_LEVEL.viewer) return null

  const roleDescription = isOperator
    ? 'Full control: roles, lower-role moderation, boards, broadcasts, legacy restore, contact inbox, and site health.'
    : canManage
      ? 'Admin tools: moderate members and viewers, send private notices, and edit notification display times.'
      : 'Read-only access: inspect users, leaderboards, notifications, and contact messages.'

  return (
    <div className="page container">
      <SEO title="Admin Panel" description="Arcade Hub role-aware administration." path="admin" />
      <div className="page-head">
        <div>
          <span className="eyebrow">{role[0].toUpperCase() + role.slice(1)} console</span>
          <h1 className="page-title">Admin <span className="hl">Panel</span></h1>
          <p className="page-sub">{roleDescription}</p>
        </div>
        <span className="chip chip-leaderboard"><ShieldCheck size={13} /> {role[0].toUpperCase() + role.slice(1)} mode</span>
      </div>

      <div className="admin-layout">
        <nav className="admin-nav" aria-label="Admin sections">
          {sections.map((s) => (
            <button key={s.id} className={section === s.id ? 'active' : ''} onClick={() => { setSection(s.id); sfx.click() }}>
              <s.icon size={17} /> {s.label}
            </button>
          ))}
        </nav>

        <div className="admin-content">
          {section === 'overview' && <Overview stats={stats} lbSnapshot={lbSnapshot} onRefresh={refreshStats} />}
          {section === 'users' && <UsersSection role={role} />}
          {section === 'leaderboards' && <LeaderboardsSection isOperator={isOperator} />}
          {section === 'notifications' && <NotificationsSection role={role} />}
          {section === 'inbox' && <InboxSection />}
          {section === 'settings' && isOperator && <SettingsSection />}
          {section === 'legacy-restore' && isOperator && admin.isFirebaseConfigured && <LegacyRestoreSection />}
        </div>
      </div>
    </div>
  )
}

/* ─────────────────────────── Overview ─────────────────────────── */
function Overview({ stats, lbSnapshot, onRefresh }) {
  if (!stats) return <div className="page-loading"><Loader2 size={28} className="spin" /><p>Crunching the numbers…</p></div>
  const cards = [
    { b: stats.users, s: 'total players' },
    { b: stats.online, s: 'online now' },
    { b: stats.banned, s: 'banned' },
    { b: stats.plays, s: 'ranked runs' },
    { b: stats.scoreEntries, s: 'leaderboard entries' },
    { b: stats.contact, s: 'contact messages' },
  ]
  return (
    <div>
      <div className="stat-cards">
        {cards.map((c, i) => <div key={i} className="stat-card"><b>{c.b}</b><span>{c.s}</span></div>)}
      </div>
      <div className="panel">
        <div className="mini-lb-head">
          <h4>Leaderboard snapshot</h4>
          <button className="tiny-btn" onClick={onRefresh}>Refresh</button>
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <thead><tr><th>Game</th><th>Entries</th><th>Total plays</th><th>Top score</th></tr></thead>
            <tbody>
              {ADMIN_SCORE_BOARDS.map((board) => {
                const s = lbSnapshot?.[board.id]
                return <tr key={board.id}><td>{board.name}</td><td>{s?.entries ?? 0}</td><td>{s?.plays ?? 0}</td><td>{s?.top ?? 0}</td></tr>
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

/* ─────────────────────────── Users ─────────────────────────── */
function UsersSection({ role }) {
  const { profile: currentProfile } = useAuth()
  const { toast, confirm } = useUI()
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [roleDrafts, setRoleDrafts] = useState({})
  const isOperator = role === 'operator'

  const load = useCallback(async (q = '') => {
    setLoading(true)
    try {
      setUsers(await admin.adminListUsers({ search: q, max: 80 }))
      setRoleDrafts({})
    } catch (error) {
      toast(error?.userMessage || 'Could not load players.', 'error')
    } finally { setLoading(false) }
  }, [toast])

  useEffect(() => { load('') }, [load])

  const exportCsv = useCallback(() => {
    const header = 'username,email,role,banned,created\n'
    const rows = users.map((u) => [u.username, u.email, u.role, u.banned, new Date(u.createdAt || 0).toISOString()].join(',')).join('\n')
    const blob = new Blob([header + rows], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = 'arcade-hub-users.csv'; a.click()
    URL.revokeObjectURL(url)
    toast(`Exported ${users.length} users to CSV.`, 'success')
  }, [users, toast])

  const canModerate = (target) => isOperator || (role === 'admin' && (ROLE_LEVEL[target.role] ?? 0) < ROLE_LEVEL.admin)
  const allowedRoles = isOperator ? ['member', 'viewer', 'admin', 'operator'] : ['member', 'viewer']
  const applyRole = async (target) => {
    const nextRole = roleDrafts[target.uid] || target.role || 'member'
    if (nextRole === target.role) return
    const yes = await confirm({
      title: `Change @${target.username} to ${nextRole}?`,
      message: isOperator ? 'Role changes apply immediately and are checked by the server.' : 'Admins can assign member or viewer only to members and viewers.',
      confirmText: 'Update role', tone: 'primary',
    })
    if (!yes) return
    try {
      await admin.adminSetRole(target.uid, nextRole)
      toast(`@${target.username} is now ${nextRole}.`, 'success')
      await load(search)
    } catch (error) { toast(error?.userMessage || 'Role update failed.', 'error') }
  }

  return (
    <div className="panel">
      <div className="admin-toolbar">
        <form className="drive-search" style={{ flex: 1 }} onSubmit={(e) => { e.preventDefault(); load(search) }}>
          <Search size={18} />
          <input className="field-input" placeholder="Search by username or email…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search users" />
        </form>
        <button className="btn btn-ghost btn-sm" onClick={exportCsv}><Download size={15} /> CSV</button>
        <button className="btn btn-ghost btn-sm" onClick={() => load(search)}>Refresh</button>
      </div>
      <div className="table-scroll">
        <table className="data-table admin-users-table">
          <thead><tr><th scope="col">Player</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Joined</th><th scope="col">Actions</th></tr></thead>
          <tbody>
            {loading && <tr><td colSpan={5}><div className="page-loading" style={{ minHeight: 80 }}><Loader2 size={22} className="spin" /></div></td></tr>}
            {!loading && users.map((u) => {
              const targetRole = u.role || 'member'
              const canAct = canModerate({ ...u, role: targetRole })
              const canBan = canAct && u.uid !== currentProfile?.uid
              const canAssign = canAct && (isOperator || (role === 'admin' && (ROLE_LEVEL[targetRole] ?? 0) < ROLE_LEVEL.admin))
              return (
                <tr key={u.uid} className={`admin-user-row${u.banned ? ' banned-row' : ''}`}>
                  <td data-label="Player">
                    <span className="lb-user"><Avatar name={u.username} color={u.avatarColor} size={28} role={u.role} /><span>@{u.username}<small className="email-sub">{u.email}</small></span></span>
                  </td>
                  <td data-label="Role"><span className="status-pill status-active">{targetRole}</span></td>
                  <td data-label="Status">{u.banned ? <span className="status-pill status-banned">banned</span> : <span className="status-pill status-active">active</span>}</td>
                  <td data-label="Joined">{u.createdAt ? new Date(u.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</td>
                  <td data-label="Actions">
                    <div className="row-actions" style={{ flexWrap: 'wrap' }}>
                      {canAssign && (
                        <>
                          <CustomSelect
                            className="admin-role-select"
                            ariaLabel={`Role for @${u.username}`}
                            style={{ width: 118 }}
                            value={roleDrafts[u.uid] || targetRole}
                            onChange={(value) => setRoleDrafts((old) => ({ ...old, [u.uid]: value }))}
                            options={allowedRoles.map((item) => ({ value: item, label: item }))}
                          />
                          <button className="tiny-btn" title="Save role" disabled={(roleDrafts[u.uid] || targetRole) === targetRole} onClick={() => applyRole(u)}><ShieldCheck size={13} /></button>
                        </>
                      )}
                      {canBan && <button className="tiny-btn warn" title={u.banned ? 'Unban' : 'Ban'} onClick={async () => {
                        const yes = await confirm({ title: u.banned ? `Unban @${u.username}?` : `Ban @${u.username}?`, message: u.banned ? 'They regain access immediately.' : 'They will be locked out of the site, scoring, and friend features.', confirmText: u.banned ? 'Unban' : 'Ban', tone: u.banned ? 'primary' : 'danger' })
                        if (!yes) return
                        try {
                          await admin.adminSetBanned(u.uid, !u.banned)
                          toast(u.banned ? 'Player unbanned.' : 'Player banned.', 'success')
                          load(search)
                        } catch (error) { toast(error?.userMessage || 'Moderation failed.', 'error') }
                      }}><Ban size={13} /></button>}
                      {isOperator && <button className="tiny-btn danger" title="Delete player account and related data" onClick={async () => {
                        const yes = await prompt2(confirm, u.username)
                        if (!yes) return
                        try {
                          await admin.adminDeleteUser(u.uid)
                          toast('Player account and related data deleted.', 'success')
                          load(search)
                        } catch (error) { toast(error?.userMessage || 'Player deletion failed.', 'error') }
                      }}><UserRoundX size={13} /></button>}
                    </div>
                  </td>
                </tr>
              )
            })}
            {!loading && users.length === 0 && <tr><td colSpan={5}><p className="field-hint" style={{ padding: 18 }}>No players match that search.</p></td></tr>}
          </tbody>
        </table>
      </div>
      {role === 'admin' && <p className="field-hint" style={{ margin: '12px 0 0' }}>Moderation is limited to members and viewers. The server independently blocks equal- or higher-role targets.</p>}
    </div>
  )
}
async function prompt2(confirm, username) {
  return confirm({
    title: `Delete @${username}?`,
    message: 'This permanently removes their Firebase account, profile, secret hash, notifications, friend requests and leaderboard entries. This cannot be undone.',
    confirmText: 'Delete forever', tone: 'danger',
  })
}

/* ─────────────────────────── Leaderboards ─────────────────────────── */
function LeaderboardsSection({ isOperator }) {
  const { profile } = useAuth()
  const { toast, confirm } = useUI()
  const [game, setGame] = useState('flappy')
  const [entries, setEntries] = useState([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try { setEntries(await getLeaderboard(game, 100, { includeCurrentRoles: true })) }
    catch (error) { toast(error?.userMessage || 'Could not load this leaderboard.', 'error') }
    finally { setLoading(false) }
  }, [game, toast])

  useEffect(() => { load() }, [load])

  const selectedBoard = ADMIN_SCORE_BOARDS.find((board) => board.id === game)
  const primaryGame = game.startsWith('pacman-') ? 'pacman' : game
  const selectedPacman = PACMAN_LEADERBOARDS.find((board) => board.id === game)
  const pacmanMode = selectedPacman?.mode || 'campaign'
  const pacmanDifficulty = selectedPacman?.difficulty || 'normal'

  return (
    <div className="panel admin-leaderboards-panel">
      <div className="admin-board-toolbar">
        <div className="admin-board-switcher" aria-label="Choose leaderboard">
          <div className="admin-board-game-tabs" role="group" aria-label="Leaderboard game">
            {LEADERBOARD_GAMES.map((board) => (
              <button
                key={board.id}
                type="button"
                className={`lb-tab ${primaryGame === board.id ? 'active' : ''}`}
                aria-pressed={primaryGame === board.id}
                onClick={() => setGame(board.id === 'pacman' ? pacmanLeaderboardId(pacmanMode, pacmanDifficulty) : board.id)}
              >{board.name}</button>
            ))}
          </div>
          {primaryGame === 'pacman' && (
            <div className="admin-pacman-filters">
              <div className="admin-pacman-filter-group" role="group" aria-label="Pac-Man mode">
                <span>Mode</span>
                {PACMAN_MODES.map((mode) => (
                  <button key={mode.id} type="button" className={`lb-tab ${pacmanMode === mode.id ? 'active' : ''}`} aria-pressed={pacmanMode === mode.id} onClick={() => setGame(pacmanLeaderboardId(mode.id, pacmanDifficulty))}>{mode.label}</button>
                ))}
              </div>
              <div className="admin-pacman-filter-group" role="group" aria-label="Pac-Man difficulty">
                <span>Difficulty</span>
                {PACMAN_DIFFICULTIES.map((difficulty) => (
                  <button key={difficulty.id} type="button" className={`lb-tab ${pacmanDifficulty === difficulty.id ? 'active' : ''}`} aria-pressed={pacmanDifficulty === difficulty.id} onClick={() => setGame(pacmanLeaderboardId(pacmanMode, difficulty.id))}>{difficulty.label}</button>
                ))}
              </div>
            </div>
          )}
          <p className="admin-board-caption">Showing <strong>{selectedBoard?.name || 'Leaderboard'}</strong> · {entries.length} entries loaded</p>
        </div>
        {isOperator && <button className="btn btn-danger btn-sm admin-clear-board" onClick={async () => {
          const yes = await confirm({ title: 'Nuke this board?', message: 'Every entry for this game is deleted permanently. This cannot be undone.', confirmText: 'Clear leaderboard', tone: 'danger' })
          if (!yes) return
          try {
            await admin.adminClearLeaderboard(game)
            toast('Leaderboard cleared.', 'success')
            load()
          } catch (error) { toast(error?.userMessage || 'Could not clear this leaderboard.', 'error') }
        }}><Trash2 size={14} /> Clear board</button>}
      </div>
      <div className="table-scroll">
        <table className="data-table admin-board-table">
          <thead><tr><th scope="col">#</th><th scope="col">Player</th><th scope="col">Best</th><th scope="col">Plays</th><th scope="col">Actions</th></tr></thead>
          <tbody>
            {loading && <tr><td colSpan={5}><div className="page-loading" style={{ minHeight: 60 }}><Loader2 size={20} className="spin" /></div></td></tr>}
            {!loading && entries.map((e, i) => (
              <tr key={e.uid} className="admin-board-row">
                <td data-label="Rank" className="lb-rank">#{i + 1}</td>
                <td data-label="Player"><span className="lb-user"><Avatar name={e.username} color={e.avatarColor} size={24} role={e.uid === profile?.uid ? profile?.role : e.role} />@{e.username}</span></td>
                <td data-label="Best" className="lb-score" style={{ textAlign: 'left' }}>{e.best}</td>
                <td data-label="Plays">{e.plays ?? '—'}</td>
                <td data-label="Actions">{isOperator && <button className="tiny-btn danger" title="Delete entry" onClick={async () => {
                  try {
                    await admin.adminDeleteLeaderboardEntry(game, e.uid)
                    toast('Entry deleted.', 'success')
                    load()
                  } catch (error) { toast(error?.userMessage || 'Could not delete this entry.', 'error') }
                }}><Trash2 size={13} /></button>}</td>
              </tr>
            ))}
            {!loading && entries.length === 0 && <tr><td colSpan={5}><p className="field-hint" style={{ padding: 16 }}>Empty board — a fresh legend is waiting.</p></td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/* ─────────────────────────── Notifications ─────────────────────────── */
function NotificationsSection({ role }) {
  const { toast } = useUI()
  const isOperator = role === 'operator'
  const canManage = (ROLE_LEVEL[role] || 0) >= ROLE_LEVEL.admin
  const [globalTitle, setGlobalTitle] = useState('')
  const [globalBody, setGlobalBody] = useState('')
  const [privateTitle, setPrivateTitle] = useState('')
  const [privateBody, setPrivateBody] = useState('')
  const [targets, setTargets] = useState('')
  const [busy, setBusy] = useState(false)
  const [items, setItems] = useState([])
  const [nextCursor, setNextCursor] = useState(null)
  const [loading, setLoading] = useState(true)
  const [drafts, setDrafts] = useState({})
  const [contentDrafts, setContentDrafts] = useState({})
  const [savingId, setSavingId] = useState('')
  const [savingContentId, setSavingContentId] = useState('')

  const load = useCallback(async ({ cursor = '', append = false } = {}) => {
    setLoading(true)
    try {
      const result = await admin.adminListNotifications({ limit: 50, cursor })
      setItems((old) => append ? [...old, ...result.items] : result.items)
      setNextCursor(result.nextCursor)
      setDrafts((old) => append ? old : {})
      setContentDrafts((old) => append ? old : {})
    } catch (error) {
      toast(error?.userMessage || 'Could not load notification history.', 'error')
    } finally { setLoading(false) }
  }, [toast])

  useEffect(() => { load() }, [load])

  const broadcast = async (e) => {
    e.preventDefault()
    if (!globalTitle.trim() || !globalBody.trim()) return toast('Title and message are both required.', 'error')
    setBusy(true)
    try {
      const result = await admin.sendGlobalNotification({ title: globalTitle.trim(), body: globalBody.trim() })
      const push = result?.push
      if (push?.ok && push.sent > 0) {
        toast(`Broadcast posted to every player's feed; web push reached ${push.sent} opted-in device${push.sent === 1 ? '' : 's'}.`, 'success')
      } else if (push?.ok) {
        toast('Broadcast posted to every player’s feed. Push was skipped by opt-in or anti-spam limits.', 'info')
      } else {
        toast('Broadcast posted to every player’s in-app feed. Web push was unavailable; check server FCM setup.', 'info')
      }
      setGlobalTitle(''); setGlobalBody('')
      load()
    } catch (error) { toast(error?.userMessage || 'Broadcast failed.', 'error') } finally { setBusy(false) }
  }

  const sendPrivate = async (e) => {
    e.preventDefault()
    const names = [...new Set(targets.split(/[\s,]+/).map((s) => s.trim().toLowerCase()).filter(Boolean))]
    if (!privateTitle.trim() || !privateBody.trim()) return toast('Title and message are both required.', 'error')
    if (!names.length) return toast('List at least one username.', 'error')
    setBusy(true)
    try {
      const found = [], missing = []
      for (const name of names) {
        const profile = await getProfileByUsername(name)
        if (profile) found.push(profile.uid); else missing.push(name)
      }
      if (found.length) await admin.sendPrivateNotification({ targetUids: [...new Set(found)], title: privateTitle.trim(), body: privateBody.trim() })
      toast(`Private notification sent to ${found.length} player${found.length === 1 ? '' : 's'}${missing.length ? ` — not found: ${missing.join(', ')}` : ''}`, found.length ? 'success' : 'error')
      if (!missing.length) { setTargets(''); setPrivateTitle(''); setPrivateBody('') }
      if (found.length) load()
    } catch (error) { toast(error?.userMessage || 'Send failed.', 'error') } finally { setBusy(false) }
  }

  const saveTimestamp = async (note) => {
    const draft = drafts[note.id] ?? toDateTimeLocal(note.ts)
    const value = new Date(draft).getTime()
    if (!draft || !Number.isFinite(value)) return toast('Choose a valid display date and time.', 'error')
    setSavingId(note.id)
    try {
      await admin.adminUpdateNotificationTimestamp(note.id, value)
      toast('Notification display/order time updated. Creation time and delivery age are unchanged.', 'success')
      await load()
    } catch (error) { toast(error?.userMessage || 'Could not update display time.', 'error') }
    finally { setSavingId('') }
  }

  const saveContent = async (note) => {
    const draft = contentDrafts[note.id] || { title: note.title || '', body: note.body || '' }
    const title = String(draft.title || '').trim()
    const body = String(draft.body || '').trim()
    if (!title || !body) return toast('Title and message are both required.', 'error')
    if (title.length > 120 || body.length > 500) return toast('The title or message is longer than allowed.', 'error')
    if (title === note.title && body === note.body) return
    setSavingContentId(note.id)
    try {
      await admin.adminUpdateNotificationContent(note.id, { title, body })
      toast('Notification content updated. Creation time, delivery age and read receipts are unchanged.', 'success')
      await load()
    } catch (error) { toast(error?.userMessage || 'Could not update notification content.', 'error') }
    finally { setSavingContentId('') }
  }

  const historyItems = items.filter((note) => note.type !== 'invite' && ['global', 'private'].includes(note.scope))

  return (
    <div className="admin-notif-grid">
      {isOperator && <form className="panel" onSubmit={broadcast}>
        <h3 className="side-title"><Globe2 size={17} /> Broadcast to everyone</h3>
        <p className="field-hint">Lands in every player&apos;s notification feed — maintenance notes, tournaments, and special events.</p>
        <label className="field-label" htmlFor="notif-global-title">Title</label>
        <input id="notif-global-title" className="field-input" value={globalTitle} maxLength={120} onChange={(e) => setGlobalTitle(e.target.value)} placeholder="Maintenance tonight at 11…" />
        <label className="field-label" htmlFor="notif-global-body">Message</label>
        <textarea id="notif-global-body" className="field-input" rows={3} maxLength={500} value={globalBody} onChange={(e) => setGlobalBody(e.target.value)} placeholder="What should every player know?" />
        <button className="btn btn-primary btn-block" style={{ marginTop: 14 }} disabled={busy}><Send size={16} /> Send global broadcast</button>
      </form>}

      {canManage && <form className="panel" onSubmit={sendPrivate}>
        <h3 className="side-title"><Lock size={17} /> Private notification</h3>
        <p className="field-hint">Admins may message members and viewers only. Operators can target any role. Separate usernames with commas.</p>
        <label className="field-label" htmlFor="notif-targets">Usernames</label>
        <input id="notif-targets" className="field-input" value={targets} onChange={(e) => setTargets(e.target.value)} placeholder="player_one, player_two" />
        <label className="field-label" htmlFor="notif-private-title">Title</label>
        <input id="notif-private-title" className="field-input" value={privateTitle} maxLength={120} onChange={(e) => setPrivateTitle(e.target.value)} placeholder="A private update…" />
        <label className="field-label" htmlFor="notif-private-body">Message</label>
        <textarea id="notif-private-body" className="field-input" rows={3} maxLength={500} value={privateBody} onChange={(e) => setPrivateBody(e.target.value)} placeholder="A private update visible to selected players and authorized staff." />
        <button className="btn btn-secondary btn-block" style={{ marginTop: 14 }} disabled={busy}><Send size={16} /> Send private notification</button>
      </form>}

      <div className="panel" style={{ gridColumn: '1 / -1' }}>
        <div className="mini-lb-head">
          <h3 className="side-title"><Megaphone size={17} /> Notification history</h3>
          <button className="btn btn-ghost btn-sm" onClick={() => load()} disabled={loading}>Refresh</button>
        </div>
        <p className="field-hint">Admins can edit global/private titles, messages, and display ordering. Game invites are excluded. The immutable creation time still controls retention, expiry, and push-delivery age.</p>
        {loading && historyItems.length === 0 ? <div className="page-loading" style={{ minHeight: 70 }}><Loader2 size={22} className="spin" /></div> : historyItems.length === 0 ? <p className="field-hint">No editable global or private notifications have been created.</p> : (
          <div className="flag-list">
            {historyItems.map((note) => (
              <article key={note.id} className="inbox-item" style={{ padding: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 180, flex: 1 }}>
                    {canManage ? (
                      <div className="admin-notif-content-editor">
                        <label className="field-label">Title
                          <input className="field-input" maxLength={120} value={contentDrafts[note.id]?.title ?? note.title ?? ''} onChange={(e) => setContentDrafts((old) => ({ ...old, [note.id]: { title: e.target.value, body: old[note.id]?.body ?? note.body ?? '' } }))} />
                        </label>
                        <label className="field-label">Message
                          <textarea className="field-input" rows={3} maxLength={500} value={contentDrafts[note.id]?.body ?? note.body ?? ''} onChange={(e) => setContentDrafts((old) => ({ ...old, [note.id]: { title: old[note.id]?.title ?? note.title ?? '', body: e.target.value } }))} />
                        </label>
                        <button type="button" className="btn btn-secondary btn-sm" disabled={savingContentId === note.id} onClick={() => saveContent(note)}>
                          {savingContentId === note.id ? <Loader2 size={14} className="spin" /> : <Save size={14} />} Save content
                        </button>
                      </div>
                    ) : (
                      <>
                        <strong>{note.title || '(untitled notification)'}</strong>
                        <p className="field-hint" style={{ margin: '5px 0' }}>{note.body}</p>
                      </>
                    )}
                    <small className="inbox-from">{note.scope} · {note.type} · by {note.createdBy || 'system'} · {note.targets?.length || 0} target(s)</small>
                    <p className="field-hint" style={{ margin: '5px 0 0' }}>
                      Display/order: {formatTimestamp(note.ts)} · Created: {formatTimestamp(note.createdAt)}
                    </p>
                  </div>
                  {canManage && <div style={{ minWidth: 205, display: 'flex', alignItems: 'end', gap: 8 }}>
                    <label style={{ flex: 1 }}>
                      <span className="field-label" style={{ display: 'block', marginTop: 0 }}>Display time</span>
                      <input className="field-input" type="datetime-local" step="0.001" value={drafts[note.id] ?? toDateTimeLocal(note.ts)} onChange={(e) => setDrafts((old) => ({ ...old, [note.id]: e.target.value }))} />
                    </label>
                    <button type="button" className="btn btn-secondary btn-sm" disabled={savingId === note.id} onClick={() => saveTimestamp(note)}>
                      {savingId === note.id ? <Loader2 size={14} className="spin" /> : <Save size={14} />} Save time
                    </button>
                  </div>}
                </div>
              </article>
            ))}
          </div>
        )}
        {nextCursor && <button className="btn btn-ghost btn-sm" style={{ marginTop: 12 }} onClick={() => load({ cursor: nextCursor, append: true })} disabled={loading}>{loading ? 'Loading…' : 'Load older notifications'}</button>}
      </div>
    </div>
  )
}

const formatTimestamp = (value) => {
  const time = Number(value)
  return Number.isFinite(time) && time > 0 ? new Date(time).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—'
}
const toDateTimeLocal = (value) => {
  const time = Number(value)
  const date = new Date(Number.isFinite(time) && time > 0 ? time : Date.now())
  if (!Number.isFinite(date.getTime())) return ''
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 23)
}

/* ─────────────────────────── Inbox (contact) ─────────────────────────── */
function InboxSection() {
  const { toast } = useUI()
  const [messages, setMessages] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    admin.adminContactMessages(40).then(setMessages).catch(() => toast('Could not load contact messages.', 'error')).finally(() => setLoading(false))
  }, [toast])

  return (
    <div className="panel">
      <h3 className="side-title"><Inbox size={17} /> Contact messages</h3>
      <p className="field-hint" style={{ marginBottom: 12 }}>A copy of every message sent through the Contact form (these also arrive by email at anurag670singh@gmail.com).</p>
      {loading ? (
        <div className="page-loading" style={{ minHeight: 80 }}><Loader2 size={22} className="spin" /></div>
      ) : messages.length === 0 ? (
        <p className="field-hint">No messages yet.</p>
      ) : (
        <div className="flag-list">
          {messages.map((m) => (
            <details key={m.id} className="inbox-item">
              <summary>
                <span className="inbox-subject">{m.subject || '(no subject)'}</span>
                <span className="inbox-from">{m.name} · {m.email} · {new Date(m.ts).toLocaleDateString('en-IN')}</span>
              </summary>
              <p className="inbox-body">{m.message}</p>
              <a className="btn btn-ghost btn-sm" href={`mailto:${m.email}?subject=Re: ${encodeURIComponent(m.subject || 'Arcade Hub')}`}>Reply via email</a>
            </details>
          ))}
        </div>
      )}
    </div>
  )
}

/* ─────────────────────────── Legacy account restore ─────────────────────────── */
function LegacyRestoreSection() {
  const { toast } = useUI()
  const [form, setForm] = useState({ username: '', email: '', createdAt: '', lastSeen: '', sha1Hash: '' })
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const set = (key, value) => setForm((old) => ({ ...old, [key]: value }))

  const submit = async (event) => {
    event.preventDefault()
    const sha1Hash = form.sha1Hash.trim().toLowerCase()
    if (!/^[a-f0-9]{40}$/.test(sha1Hash)) return toast('Enter the 40-character SHA-1 digest only — never a plaintext password.', 'error')
    const createdAt = new Date(form.createdAt).getTime()
    const lastSeen = form.lastSeen ? new Date(form.lastSeen).getTime() : 0
    if (!Number.isFinite(createdAt) || createdAt <= 0 || !Number.isFinite(lastSeen)) return toast('Enter valid join and last-seen dates.', 'error')
    setBusy(true)
    setResult(null)
    try {
      const restored = await admin.adminRestoreLegacyAccount({
        username: form.username.trim().toLowerCase(),
        email: form.email.trim().toLowerCase(),
        createdAt,
        lastSeen,
        sha1Hash,
      })
      setResult({ ...restored, preservedCreatedAt: createdAt, preservedLastSeen: lastSeen })
      setForm({ username: '', email: '', createdAt: '', lastSeen: '', sha1Hash: '' })
      toast(`@${restored.username} was restored with its legacy dates and password hash.`, 'success')
    } catch (error) {
      toast(error?.userMessage || 'Legacy account restore failed.', 'error')
    } finally { setBusy(false) }
  }

  return (
    <div className="panel">
      <h3 className="side-title"><KeyRound size={17} /> Restore a legacy account</h3>
      <p className="field-hint">Match the existing Firebase Authentication account by email. Join/last-seen dates and the legacy SHA-1 digest are preserved. No plaintext password is recovered; SHA-1 upgrades only after a successful password login.</p>
      <form onSubmit={submit}>
        <label className="field-label" htmlFor="restore-username">Legacy username</label>
        <input id="restore-username" className="field-input" value={form.username} maxLength={20} autoCapitalize="off" autoComplete="off" required onChange={(e) => set('username', e.target.value)} placeholder="player_name" />
        <label className="field-label" htmlFor="restore-email">Account email</label>
        <input id="restore-email" className="field-input" type="email" value={form.email} maxLength={320} autoComplete="off" required onChange={(e) => set('email', e.target.value)} placeholder="player@example.com" />
        <div className="admin-notif-grid" style={{ marginTop: 12 }}>
          <div>
            <label className="field-label" htmlFor="restore-created">Original join date and time</label>
            <input id="restore-created" className="field-input" type="datetime-local" step="0.001" value={form.createdAt} required onChange={(e) => set('createdAt', e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor="restore-last-seen">Original last-seen date and time</label>
            <input id="restore-last-seen" className="field-input" type="datetime-local" step="0.001" value={form.lastSeen} onChange={(e) => set('lastSeen', e.target.value)} />
            <p className="field-hint">Optional — leave blank if unknown.</p>
          </div>
        </div>
        <label className="field-label" htmlFor="restore-sha1">Legacy SHA-1 hash</label>
        <input id="restore-sha1" className="field-input" type="text" inputMode="text" autoComplete="off" spellCheck={false} maxLength={40} minLength={40} pattern="[a-fA-F0-9]{40}" value={form.sha1Hash} required onChange={(e) => set('sha1Hash', e.target.value)} placeholder="40 hexadecimal characters" />
        <p className="field-hint">Paste only the stored 40-character hexadecimal digest. Never enter or attempt to derive the player&apos;s password.</p>
        {result && <div className="form-status success" role="status" style={{ marginTop: 12 }}>
          Restored @{result.username} · joined {new Date(result.preservedCreatedAt).toLocaleDateString('en-IN')} · last seen {result.preservedLastSeen ? new Date(result.preservedLastSeen).toLocaleDateString('en-IN') : 'unknown'} · {result.migration || 'legacy hash retained'}.
          {result.passwordResetRequired && ' A Firebase Auth account was created without a password; the player must use Forgot password to set one.'}
        </div>}
        <button type="submit" className="btn btn-primary" style={{ marginTop: 14 }} disabled={busy}>
          {busy ? <><Loader2 size={17} className="spin" /> Restoring…</> : <><KeyRound size={16} /> Restore account by email</>}
        </button>
      </form>
    </div>
  )
}

/* ─────────────────────────── Settings ─────────────────────────── */
function SettingsSection() {
  const { toast } = useUI()
  const [settings, setSettings] = useState(null)
  const [announcement, setAnnouncement] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    admin.getSiteSettings().then((s) => { setSettings(s); setAnnouncement(s.announcement || '') }).catch(() => {})
  }, [])

  if (!settings) return <div className="page-loading"><Loader2 size={24} className="spin" /></div>

  const saveAnnouncement = async () => {
    setBusy(true)
    try {
      const next = await admin.setSiteSettings({ announcement: announcement.trim() })
      setSettings(next)
      toast(announcement.trim() ? 'Announcement is live.' : 'Announcement cleared.', 'success')
    } catch (err) { toast(err?.userMessage || 'Save failed.', 'error') } finally { setBusy(false) }
  }

  const toggleMaintenance = async () => {
    setBusy(true)
    try {
      const next = await admin.setSiteSettings({ maintenance: !settings.maintenance })
      setSettings(next)
      toast(next.maintenance ? 'Maintenance mode ON — players see the splash screen.' : 'Maintenance mode OFF — the arcade is open.', 'success')
    } catch (err) { toast(err?.userMessage || 'Toggle failed.', 'error') } finally { setBusy(false) }
  }

  return (
    <div className="panel settings-panel">
      <h3 className="side-title"><Settings size={17} /> Site controls</h3>
      <p className="field-hint" style={{ marginBottom: 4 }}>Changes apply instantly for every visitor (settings are polled every 30 seconds).</p>

      <div className="settings-block">
        <div className="settings-row">
          <div>
            <strong>Maintenance mode</strong>
            <p className="field-hint">Shows a “down for maintenance” splash to everyone except operators.</p>
          </div>
          <button className={`toggle ${settings.maintenance ? 'on' : ''}`} onClick={toggleMaintenance} role="switch" aria-checked={settings.maintenance} disabled={busy} aria-label="Toggle maintenance mode">
            <span className="toggle-knob" />
          </button>
        </div>
        {settings.maintenance && <p className="form-status error"><AlertTriangle size={15} /> Maintenance is currently ON.</p>}
      </div>

      <div className="settings-block">
        <label className="field-label" htmlFor="announcement">Site-wide announcement</label>
        <p className="field-hint" style={{ marginBottom: 8 }}>Shown as a dismissable banner under the navbar for all visitors. Leave empty to hide it.</p>
        <textarea id="announcement" className="field-input" rows={2} maxLength={220} value={announcement} onChange={(e) => setAnnouncement(e.target.value)} placeholder="e.g. Snake tournament on Sunday — top 3 win shout-outs!" />
        <button className="btn btn-secondary btn-sm" style={{ marginTop: 10 }} onClick={saveAnnouncement} disabled={busy}><Save size={15} /> {announcement.trim() ? 'Save announcement' : 'Clear announcement'}</button>
      </div>

      <div className="settings-block">
        <strong>Operator accounts</strong>
        <p className="field-hint">These usernames always receive operator rights:</p>
        <div className="operator-list">
          <code>anurag</code> <code>bittuhere</code>
        </div>
        <p className="field-hint" style={{ marginTop: 8 }}>Legacy operator usernames are mirrored in the server role service, Firestore rules, and client config; update all three together when changing this bootstrap list. New operators should be assigned from this panel.</p>
      </div>
    </div>
  )
}
