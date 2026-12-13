// Arcade Hub — profile: identity, stats, achievements, edit in place
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { useUI } from '../context/UIContext.jsx'
import SEO from '../components/SEO.jsx'
import Avatar from '../components/Avatar.jsx'
import CustomSelect from '../components/CustomSelect.jsx'
import { LEADERBOARD_GAMES, GAMES } from '../data/games.js'
import { getLeaderboard, getMyGameStat, listFriends } from '../services/db.js'
import { PACMAN_LEADERBOARDS } from '../data/pacmanLeaderboard.js'
import {
  Pencil, Check, Copy, X as XIcon, Trophy, CalendarDays, ShieldCheck, Zap, Medal, Lock,
  Users, ListOrdered, Gamepad2,
} from 'lucide-react'
import { ACHIEVEMENTS, TIERS, TIER_MAP } from '../data/achievements.js'

const AVATAR_COLORS = ['#FFB400', '#FF4D8D', '#3BD6FF', '#00E0A4', '#B388FF', '#FF8A3D', '#7CF35A', '#FF6B6B', '#F5F5FA']

export default function Profile() {
  const { profile, logout, refreshBadges, updateMyProfile } = useAuth()
  const { toast, confirm } = useUI()
  const [editing, setEditing] = useState(false)
  const [displayName, setDisplayName] = useState('')
  const [bio, setBio] = useState('')
  const [favoriteGame, setFavoriteGame] = useState('')
  const [avatarColor, setAvatarColor] = useState('#FFB400')
  const [saving, setSaving] = useState(false)
  const [copiedProfile, setCopiedProfile] = useState(false)
  const [achievementFilter, setAchievementFilter] = useState('all')
  const [achievementDataLoading, setAchievementDataLoading] = useState(true)
  const [stats, setStats] = useState({ totalPlays: 0, totalScore: 0, friendCount: 0 })
  const [bests, setBests] = useState({})
  const [pacmanRecords, setPacmanRecords] = useState([])
  const [topRanks, setTopRanks] = useState({})

  useEffect(() => {
    if (!profile) return
    setDisplayName(profile.displayName || '')
    setBio(profile.bio || '')
    setFavoriteGame(profile.favoriteGame || '')
    setAvatarColor(profile.avatarColor || '#FFB400')
  }, [profile])

  // Load persisted ranked-run stats, category progress and current placements.
  useEffect(() => {
    if (!profile) return
    let cancelled = false
    setAchievementDataLoading(true)
    setTopRanks({})
    const boardSpecs = [
      ...LEADERBOARD_GAMES.filter((game) => game.id !== 'pacman').map((game) => ({ id: game.id, gameId: game.id })),
      ...PACMAN_LEADERBOARDS.map((board) => ({ id: board.id, gameId: 'pacman', mode: board.mode, difficulty: board.difficulty, label: board.label })),
    ]
    const run = async () => {
      try {
        const [friends, ...boardStats] = await Promise.all([
          listFriends(),
          ...boardSpecs.map((board) => getMyGameStat(board.id)),
        ])
        if (cancelled) return
        const bestMap = {}
        let totalPlays = 0
        let totalScore = 0
        const categoryRecords = []
        boardSpecs.forEach((spec, index) => {
          const stat = boardStats[index]
          if (!stat) return
          if (spec.gameId === 'pacman') {
            categoryRecords.push({ ...spec, ...stat })
          } else {
            bestMap[spec.gameId] = stat
            totalPlays += Number(stat.plays) || 0
            totalScore += Number(stat.best) || 0
          }
        })
        const pacmanBest = categoryRecords.reduce((best, item) => !best || Number(item.best) > Number(best.best || 0) ? item : best, null)
        const pacmanPlays = categoryRecords.reduce((sum, item) => sum + (Number(item.plays) || 0), 0)
        if (pacmanBest) {
          bestMap.pacman = {
            best: pacmanBest.best,
            plays: pacmanPlays,
            mode: pacmanBest.mode,
            difficulty: pacmanBest.difficulty,
            categoryLabel: pacmanBest.label,
            boardId: pacmanBest.id,
          }
          totalScore += Number(pacmanBest.best) || 0
        }
        totalPlays += pacmanPlays
        const savedRankedRuns = Math.max(totalPlays, Number(profile.stats?.plays) || 0)
        setBests(bestMap)
        setPacmanRecords(categoryRecords)
        setStats({ totalPlays: savedRankedRuns, totalScore, friendCount: friends.length })

        const ranks = {}
        await Promise.all(boardSpecs.map(async (spec) => {
          try {
            const board = await getLeaderboard(spec.id, 100)
            const index = board.findIndex((entry) => entry.uid === profile.uid)
            if (index >= 0) {
              ranks[spec.id] = index + 1
              if (spec.gameId === 'pacman' && spec.id === bestMap.pacman?.boardId) ranks.pacman = index + 1
            }
          } catch { /* skip a board that is temporarily unavailable */ }
        }))
        if (!cancelled) setTopRanks(ranks)
      } catch { /* retain the last usable stats */ }
      finally { if (!cancelled) setAchievementDataLoading(false) }
    }
    run()
    return () => { cancelled = true }
  }, [profile])

  const save = useCallback(async () => {
    setSaving(true)
    try {
      await updateMyProfile({ displayName: displayName.trim(), bio: bio.trim(), favoriteGame, avatarColor })
      setEditing(false)
      refreshBadges()
      toast('Profile updated. Looking sharp.', 'success')
    } catch (e) {
      toast(e?.userMessage || 'Could not save your profile.', 'error')
    } finally {
      setSaving(false)
    }
  }, [displayName, bio, favoriteGame, avatarColor, toast, refreshBadges, updateMyProfile])

  const copyProfileLink = useCallback(async () => {
    const base = window.location.href.split('#')[0].split('?')[0]
    const shareUrl = `${base}#/player/${encodeURIComponent(profile.uid)}`
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(shareUrl)
      else throw new Error('Clipboard API unavailable')
    } catch {
      const field = document.createElement('textarea')
      field.value = shareUrl
      field.setAttribute('readonly', '')
      field.style.position = 'fixed'
      field.style.opacity = '0'
      document.body.appendChild(field)
      field.select()
      const copied = document.execCommand('copy')
      field.remove()
      if (!copied) {
        toast('Could not copy the profile link on this device.', 'error')
        return
      }
    }
    setCopiedProfile(true)
    toast('Player-card link copied. Share it with your friends.', 'success')
    window.setTimeout(() => setCopiedProfile(false), 2200)
  }, [profile?.uid, toast])

  const achievements = useMemo(() => {
    const ctx = { bests, stats, topRanks, pacmanRecords }
    return ACHIEVEMENTS.map((achievement) => {
      const earned = !!achievement.test(ctx)
      const progress = achievement.progress ? Math.max(0, Math.min(1, achievement.progress(ctx))) : (earned ? 1 : 0)
      const progressLabel = achievement.progressLabel ? achievement.progressLabel(ctx) : (earned ? 'Unlocked' : 'Keep playing')
      return { ...achievement, earned, progress, progressLabel }
    }).sort((left, right) =>
      Number(right.earned) - Number(left.earned)
      || TIER_MAP[left.tier].order - TIER_MAP[right.tier].order
      || (right.target || 0) - (left.target || 0))
  }, [stats, bests, topRanks, pacmanRecords])

  const earnedCount = achievements.filter((achievement) => achievement.earned).length
  const achievementFilters = [
    { id: 'all', label: 'All', count: achievements.length },
    { id: 'earned', label: 'Unlocked', count: earnedCount },
    { id: 'in-progress', label: 'In progress', count: achievements.filter((achievement) => !achievement.earned && achievement.progress > 0).length },
    { id: 'games', label: 'Games', count: achievements.filter((achievement) => achievement.group !== 'career').length },
    { id: 'career', label: 'Career', count: achievements.filter((achievement) => achievement.group === 'career').length },
  ]
  const visibleAchievements = achievements.filter((achievement) => {
    if (achievementFilter === 'earned') return achievement.earned
    if (achievementFilter === 'in-progress') return !achievement.earned && achievement.progress > 0
    if (achievementFilter === 'games') return achievement.group !== 'career'
    if (achievementFilter === 'career') return achievement.group === 'career'
    return true
  })
  const tierSummary = TIERS.map((t) => ({
    ...t,
    earned: achievements.filter((a) => a.tier === t.id && a.earned).length,
    total: achievements.filter((a) => a.tier === t.id).length,
  }))
  const joined = profile?.createdAt ? new Date(profile.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : '—'
  const favoriteGameItem = GAMES.find((game) => game.name === favoriteGame)

  if (!profile) return null

  return (
    <div className="page container">
      <SEO title="My Profile" description="Your Arcade Hub profile — stats, achievements, best scores and settings." path="profile" />

      {/* ── Identity card ── */}
      <div className="panel profile-hero">
        <div className="profile-avatar-wrap">
          <Avatar name={profile.username} color={editing ? avatarColor : profile.avatarColor} size={108} role={profile.role} />
        </div>
        <div className="profile-meta">
          {!editing ? (
            <>
              <h1 className="profile-username">{displayName.trim() || `@${profile.username}`}</h1>
              {displayName.trim() && <div className="profile-handle">@{profile.username}</div>}
            </>
          ) : (
            <div className="profile-display-name-edit">
              <label className="field-label" htmlFor="profile-display-name">Display name <span className="field-hint-inline">optional</span></label>
              <input
                id="profile-display-name"
                className="field-input"
                value={displayName}
                maxLength={32}
                placeholder="e.g. Anurag Singh"
                onChange={(event) => setDisplayName(event.target.value)}
              />
              <div className="char-count">{displayName.length}/32 · your @handle stays the same</div>
            </div>
          )}
          <div className="profile-sub"><CalendarDays size={14} /> Member since {joined}</div>
          {!editing ? (
            <p className="profile-bio">{profile.bio || <em>No bio yet — tell the arcade who you are.</em>}</p>
          ) : (
            <>
              <label className="field-label" htmlFor="profile-bio">Bio</label>
              <textarea
                id="profile-bio"
                className="field-input profile-bio-edit"
                value={bio}
                maxLength={160}
                rows={2}
                placeholder="One line about your arcade persona…"
                onChange={(event) => setBio(event.target.value)}
              />
              <div className="char-count">{bio.length}/160</div>
            </>
          )}
        </div>
        <div className="profile-actions">
          {!editing ? (
            <>
              <button className="btn btn-ghost btn-sm" onClick={copyProfileLink}>
                {copiedProfile ? <Check size={15} /> : <Copy size={15} />}{copiedProfile ? 'Copied' : 'Share player card'}
              </button>
              <button className="btn btn-secondary btn-sm" onClick={() => setEditing(true)}><Pencil size={15} /> Edit profile</button>
            </>
          ) : (
            <div className="profile-edit-actions">
              <button className="btn btn-primary btn-sm" onClick={save} disabled={saving}><Check size={15} /> {saving ? 'Saving…' : 'Save'}</button>
              <button className="btn btn-ghost btn-sm" onClick={() => { setEditing(false); setDisplayName(profile.displayName || ''); setBio(profile.bio || ''); setAvatarColor(profile.avatarColor || '#FFB400'); setFavoriteGame(profile.favoriteGame || '') }}><XIcon size={15} /> Cancel</button>
            </div>
          )}
        </div>
      </div>

      {editing && (
        <div className="panel profile-edit-panel">
          <div className="profile-edit-grid">
            <div>
              <label className="field-label">Avatar color</label>
              <div className="color-swatches" role="radiogroup" aria-label="Avatar color">
                {AVATAR_COLORS.map((c) => (
                  <button
                    key={c}
                    role="radio"
                    aria-checked={avatarColor === c}
                    className={`swatch ${avatarColor === c ? 'active' : ''}`}
                    style={{ background: c }}
                    onClick={() => setAvatarColor(c)}
                    aria-label={`Avatar color ${c}`}
                  />
                ))}
              </div>
            </div>
            <div>
              <label className="field-label" id="fav-game-label" htmlFor="fav-game">Favorite game</label>
              <CustomSelect
                id="fav-game"
                value={favoriteGame}
                onChange={setFavoriteGame}
                options={[{ value: '', label: 'Not decided yet' }, ...GAMES.map((game) => ({ value: game.name, label: game.name }))]}
                ariaLabelledBy="fav-game-label"
              />
            </div>
          </div>
        </div>
      )}

      <nav className="profile-shortcuts" aria-label="Profile quick links">
        <Link className="profile-shortcut profile-shortcut-primary" to={favoriteGameItem ? `/game/${favoriteGameItem.id}` : '/games'}>
          <Gamepad2 size={17} /><span><b>{favoriteGameItem ? 'Play favorite' : 'Browse games'}</b><small>{favoriteGameItem?.name || 'Choose a cabinet'}</small></span>
        </Link>
        <Link className="profile-shortcut" to="/leaderboard"><ListOrdered size={17} /><span><b>Leaderboards</b><small>Check your current ranks</small></span></Link>
        <Link className="profile-shortcut" to="/friends"><Users size={17} /><span><b>Friends</b><small>Chat and challenge players</small></span></Link>
      </nav>

      {/* ── Stats ── */}
      <div className="stat-cards profile-stats">
        <div className="stat-card"><b>{stats.totalPlays}</b><span>ranked runs</span></div>
        <div className="stat-card"><b>{stats.totalScore}</b><span>combined best scores</span></div>
        <div className="stat-card"><b>{stats.friendCount}</b><span>friends</span></div>
        <div className="stat-card"><b>{earnedCount}/{achievements.length}</b><span>achievements</span></div>
      </div>

      <div className="profile-columns">
        {/* ── Personal bests ── */}
        <div className="panel">
          <h3 className="side-title"><Trophy size={17} /> Personal bests</h3>
          {LEADERBOARD_GAMES.map((g) => {
            const b = bests[g.id]
            const rank = topRanks[g.id]
            return (
              <div key={g.id} className="best-row">
                <span className="best-game">
                  {g.name}
                  {g.id === 'pacman' && b?.categoryLabel && <small className="profile-pacman-best-label">{b.categoryLabel}</small>}
                </span>
                <span className="best-score">{b ? Number(b.best).toLocaleString() : '—'}</span>
                <span className="best-rank">{rank ? <><Medal size={12} /> #{rank}</> : b ? `${b.plays} runs` : 'not played'}</span>
                <Link to={`/game/${g.id}`} className="tiny-btn">Play</Link>
              </div>
            )
          })}
        </div>

        {/* ── Achievements (tiered: common → grandmaster) ── */}
        <div className="panel">
          <h3 className="side-title"><Zap size={17} /> Achievements <span className="achievement-count">{earnedCount}/{achievements.length}</span></h3>
          <p className="achv-intro">Earn these from saved ranked runs, your live leaderboard places, and current friend list.</p>
          <div className="achv-tier-summary">
            {tierSummary.map((tier) => (
              <span key={tier.id} className="achv-tier-pill" style={{ borderColor: tier.color, color: tier.color }} title={tier.label}>
                <i style={{ background: tier.color }} />{tier.earned}/{tier.total} {tier.label}
              </span>
            ))}
          </div>
          <div className="achv-filters" role="group" aria-label="Filter achievements">
            {achievementFilters.map((filter) => (
              <button
                key={filter.id}
                type="button"
                className={`achv-filter${achievementFilter === filter.id ? ' active' : ''}`}
                aria-pressed={achievementFilter === filter.id}
                onClick={() => setAchievementFilter(filter.id)}
              >{filter.label}<span>{filter.count}</span></button>
            ))}
          </div>
          {achievementDataLoading && <p className="achv-updating" role="status">Syncing ranked runs, friends and current board positions…</p>}
          <div className="achv-grid">
            {visibleAchievements.map((achievement) => {
              const Icon = achievement.icon
              const tier = TIER_MAP[achievement.tier]
              return (
                <div key={achievement.id} className={`achv-card ${achievement.earned ? 'earned' : 'locked'}`} title={`${achievement.desc} — ${tier.label}`}>
                  <div className="achv-icon" style={achievement.earned ? { color: tier.color, borderColor: tier.color, boxShadow: `0 0 14px ${tier.color}44` } : {}}>
                    {achievement.earned ? <Icon size={22} /> : <Lock size={19} />}
                  </div>
                  <div className="achv-body">
                    <div className="achv-name-row">
                      <b>{achievement.name}</b>
                      <span className="achv-tier" style={{ color: tier.color, borderColor: tier.color }}>{tier.label}</span>
                    </div>
                    <small>{achievement.desc}</small>
                    <div className="achv-progress-meta">
                      <span>{achievement.earned ? 'Unlocked' : achievement.progressLabel}</span>
                      {!achievement.earned && achievement.target && <b>{Math.round(achievement.progress * 100)}%</b>}
                    </div>
                    {!achievement.earned && achievement.target && (
                      <div className="achv-bar" role="progressbar" aria-label={`${achievement.name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(achievement.progress * 100)}>
                        <div className="achv-bar-fill" style={{ width: `${Math.round(achievement.progress * 100)}%`, background: tier.color }} />
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
            {!visibleAchievements.length && <p className="achv-empty">No achievements in this filter yet. Keep playing and check back.</p>}
          </div>
        </div>
      </div>

      {/* ── Danger zone ── */}
      <div className="panel danger-zone">
        <div>
          <h3 className="side-title" style={{ color: '#FF8A8A' }}><ShieldCheck size={17} /> Session</h3>
          <p className="field-hint">Sign out of Arcade Hub on this device.</p>
        </div>
        <button
          className="btn btn-danger btn-sm"
          onClick={async () => {
            const yes = await confirm({ title: 'Log out?', message: 'You can log back in any time with your username and password.', confirmText: 'Log out', tone: 'danger' })
            if (yes) logout()
          }}
        >
          Log out
        </button>
      </div>
    </div>
  )
}
