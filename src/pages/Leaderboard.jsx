// Arcade Hub — global leaderboards with mode-aware Pac-Man categories.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams, Link } from 'react-router-dom'
import { LEADERBOARD_GAMES } from '../data/games.js'
import { getLeaderboard, getPlayerGameStat, getProfile, listFriendRequests, respondFriendRequest, sendFriendRequest, subscribePresence } from '../services/db.js'
import { PACMAN_DIFFICULTIES, PACMAN_LEADERBOARDS, PACMAN_MODES, pacmanLeaderboardId } from '../data/pacmanLeaderboard.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useUI } from '../context/UIContext.jsx'
import SEO from '../components/SEO.jsx'
import AdUnit from '../components/AdUnit.jsx'
import Avatar from '../components/Avatar.jsx'
import {
  Trophy, Crown, Medal, Loader2, RefreshCw, LogIn, UserPlus, UserCheck,
  CalendarDays, Gamepad2, ShieldCheck, Users, X, Clock3, Sparkles, MessageCircle,
} from 'lucide-react'

const MEDAL = ['#FFD34D', '#C9C9D9', '#E09E5A']
const PROFILE_SCORE_BOARDS = [
  ...LEADERBOARD_GAMES.filter((game) => game.id !== 'pacman').map((game) => ({
    id: game.id, name: game.name, kind: 'game',
  })),
  ...PACMAN_LEADERBOARDS.map((board) => ({
    id: board.id, name: `Pac-Man · ${board.label}`, kind: 'pacman', mode: board.mode, difficulty: board.difficulty,
  })),
]

const validMode = (value) => PACMAN_MODES.some((item) => item.id === value)
const validDifficulty = (value) => PACMAN_DIFFICULTIES.some((item) => item.id === value)
const titleCase = (value = '') => value ? value[0].toUpperCase() + value.slice(1) : ''
const toDate = (value) => value?.toDate ? value.toDate() : new Date(value)
const memberDate = (value) => {
  if (!value) return '—'
  const date = toDate(value)
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) : '—'
}
const lastSeenLabel = (value) => {
  if (!value) return '—'
  const date = toDate(value)
  return Number.isFinite(date.getTime()) ? date.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'
}

export default function Leaderboard() {
  const [searchParams, setSearchParams] = useSearchParams()
  const { profile } = useAuth()
  const { toast } = useUI()
  const active = LEADERBOARD_GAMES.some((game) => game.id === searchParams.get('game')) ? searchParams.get('game') : 'flappy'
  const pacmanMode = PACMAN_MODES.some((item) => item.id === searchParams.get('mode')) ? searchParams.get('mode') : 'campaign'
  const pacmanDifficulty = validDifficulty(searchParams.get('difficulty')) ? searchParams.get('difficulty') : 'normal'
  const activeBoardId = active === 'pacman' ? pacmanLeaderboardId(pacmanMode, pacmanDifficulty) : active
  const gameName = active === 'pacman'
    ? `Pac-Man · ${titleCase(pacmanMode)} · ${titleCase(pacmanDifficulty)}`
    : (LEADERBOARD_GAMES.find((game) => game.id === active)?.name || 'Game')

  const [entries, setEntries] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [viewing, setViewing] = useState(null)
  const [profileLoading, setProfileLoading] = useState(false)
  const profileModalOpen = !!viewing
  const [profileScores, setProfileScores] = useState([])
  const [profileError, setProfileError] = useState(false)
  const [selectedRank, setSelectedRank] = useState(null)
  const [friendStatus, setFriendStatus] = useState({ type: 'loading' })
  const [friendBusy, setFriendBusy] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const dialogRef = useRef(null)
  const closeButtonRef = useRef(null)
  const profileRequestRef = useRef(0)

  const load = useCallback(async (boardId) => {
    setLoading(true)
    setLoadError(null)
    try {
      setEntries(await getLeaderboard(boardId, 100, { includeCurrentRoles: true }))
    } catch (err) {
      setEntries([])
      setLoadError(
        !navigator.onLine
          ? 'You appear to be offline. Check your internet connection and try again.'
          : (err?.userMessage || 'Could not load high scores right now. Please try again.'),
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load(activeBoardId) }, [activeBoardId, load, refreshKey])

  // Presence is a mutual-friends feature; do not leave non-friends in a permanent checking state.
  useEffect(() => {
    const uid = viewing?.uid
    const mutual = uid && profile?.uid && uid !== profile.uid
      && (profile.friendIds || []).includes(uid)
      && (viewing?.friendIds || []).includes(profile.uid)
    if (!mutual) return undefined
    const unsubscribe = subscribePresence([uid], (states) => {
      const state = states?.[uid]
      if (!state) return
      setViewing((current) => {
        if (!current || current.uid !== uid) return current
        return { ...current, online: !!state.online, lastSeen: state.lastSeen ?? current.lastSeen ?? null }
      })
    }, () => {})
    return () => { unsubscribe?.() }
  }, [viewing?.uid, viewing?.friendIds, profile?.uid, profile?.friendIds])

  const viewingIsSelf = !!viewing?.uid && viewing.uid === profile?.uid
  const viewingIsMutualFriend = viewingIsSelf || (!!viewing?.uid
    && (profile?.friendIds || []).includes(viewing.uid)
    && (viewing.friendIds || []).includes(profile?.uid))
  const viewingPresence = !viewingIsMutualFriend
    ? 'Presence visible to friends only'
    : viewing?.online === true ? 'Online now' : viewing?.online === false ? 'Offline' : 'Checking status…'

  const changeGame = useCallback((gameId) => {
    const next = new URLSearchParams(searchParams)
    next.set('game', gameId)
    if (gameId === 'pacman') {
      if (!PACMAN_MODES.some((item) => item.id === next.get('mode'))) next.set('mode', 'campaign')
      if (!validDifficulty(next.get('difficulty'))) next.set('difficulty', 'normal')
    } else {
      next.delete('mode')
      next.delete('difficulty')
    }
    setSearchParams(next)
  }, [searchParams, setSearchParams])

  const changePacmanMode = useCallback((mode) => {
    const next = new URLSearchParams(searchParams)
    next.set('game', 'pacman')
    next.set('mode', mode)
    if (!validDifficulty(next.get('difficulty'))) next.set('difficulty', 'normal')
    setSearchParams(next)
  }, [searchParams, setSearchParams])

  const changePacmanDifficulty = useCallback((difficulty) => {
    const next = new URLSearchParams(searchParams)
    next.set('game', 'pacman')
    next.set('mode', pacmanMode)
    next.set('difficulty', difficulty)
    setSearchParams(next)
  }, [pacmanMode, searchParams, setSearchParams])

  const closeProfile = useCallback(() => {
    profileRequestRef.current += 1
    setViewing(null)
    setProfileScores([])
    setProfileError(false)
    setSelectedRank(null)
  }, [])

  useEffect(() => {
    if (!profileModalOpen) return undefined
    const previousFocus = document.activeElement
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeButtonRef.current?.focus()
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeProfile()
      }
      if (event.key !== 'Tab' || !dialogRef.current) return
      const focusable = [...dialogRef.current.querySelectorAll('button:not(:disabled), a[href]')]
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
      previousFocus?.focus?.()
    }
  }, [profileModalOpen, closeProfile])

  const openPlayer = useCallback(async (entry, rank) => {
    if (!entry?.uid) return
    const requestId = ++profileRequestRef.current
    setViewing({ uid: entry.uid, username: entry.username, avatarColor: entry.avatarColor, role: entry.uid === profile?.uid ? profile?.role : entry.role })
    setSelectedRank(rank)
    setProfileLoading(true)
    setProfileScores([])
    setProfileError(false)
    setFriendStatus({ type: 'loading' })
    try {
      const [person, stats, requests] = await Promise.all([
        profile ? getProfile(entry.uid).catch(() => null) : Promise.resolve(null),
        Promise.all(PROFILE_SCORE_BOARDS.map(async (board) => {
          try {
            const stat = await getPlayerGameStat(entry.uid, board.id)
            return { ...board, score: stat?.best ?? null, plays: Number(stat?.plays) || 0, bestTs: stat?.bestTs || stat?.ts || null }
          } catch {
            return { ...board, score: null, plays: 0, failed: true }
          }
        })),
        profile ? listFriendRequests().catch(() => ({ incoming: [], outgoing: [] })) : Promise.resolve(null),
      ])
      if (requestId !== profileRequestRef.current) return
      const player = person || { uid: entry.uid, username: entry.username, avatarColor: entry.avatarColor, role: entry.uid === profile?.uid ? profile?.role : entry.role }
      setViewing(player)
      setProfileScores(stats)
      setProfileError(stats.some((item) => item.failed))
      if (!profile) setFriendStatus({ type: 'guest' })
      else if (entry.uid === profile.uid) setFriendStatus({ type: 'self' })
      else if ((profile.friendIds || []).includes(entry.uid) || (player.friendIds || []).includes(profile.uid)) setFriendStatus({ type: 'friend' })
      else {
        const incoming = requests?.incoming?.find((request) => request.from === entry.uid)
        const outgoing = requests?.outgoing?.find((request) => request.to === entry.uid)
        if (incoming) setFriendStatus({ type: 'incoming', requestId: incoming.id })
        else if (outgoing) setFriendStatus({ type: 'outgoing' })
        else setFriendStatus({ type: 'none' })
      }
    } catch {
      if (requestId === profileRequestRef.current) {
        setViewing((current) => current ? { ...current, _loadFailed: true } : current)
        setProfileError(true)
        setFriendStatus(profile ? { type: 'none' } : { type: 'guest' })
      }
    } finally {
      if (requestId === profileRequestRef.current) setProfileLoading(false)
    }
  }, [profile])

  const sendRequest = useCallback(async () => {
    if (!viewing || friendBusy) return
    setFriendBusy(true)
    try {
      await sendFriendRequest(viewing.username)
      setFriendStatus({ type: 'outgoing' })
      toast(`Friend request sent to @${viewing.username}.`, 'success')
    } catch (error) {
      toast(error?.userMessage || 'Could not send the friend request.', 'error')
    } finally {
      setFriendBusy(false)
    }
  }, [viewing, friendBusy, toast])

  const acceptRequest = useCallback(async () => {
    if (!friendStatus.requestId || friendBusy) return
    setFriendBusy(true)
    try {
      await respondFriendRequest(friendStatus.requestId, true)
      setFriendStatus({ type: 'friend' })
      toast(`@${viewing?.username} added to your friends.`, 'success')
    } catch (error) {
      toast(error?.userMessage || 'Could not accept that friend request.', 'error')
    } finally {
      setFriendBusy(false)
    }
  }, [friendStatus, friendBusy, viewing, toast])

  const profileTotals = useMemo(() => {
    const scores = profileScores.filter((item) => item.score !== null)
    const runs = profileScores.reduce((sum, item) => sum + item.plays, 0)
    const best = scores.reduce((max, item) => Math.max(max, Number(item.score) || 0), 0)
    return { boards: scores.length, runs: Math.max(runs, Number(viewing?.stats?.plays) || 0), best }
  }, [profileScores, viewing])

  const podium = [entries[1], entries[0], entries[2]] // silver | gold | bronze layout
  const pacmanCategoryLabel = `${titleCase(pacmanMode)} · ${titleCase(pacmanDifficulty)}`
  const playHref = active === 'pacman' ? '/game/pacman' : `/game/${active}`

  return (
    <div className="page container">
      <SEO title={`${gameName} Leaderboard`} description="Browse Arcade Hub scores by game and fair-play category." path="leaderboard" />
      <div className="page-head">
        <div>
          <span className="eyebrow">Hall of fame</span>
          <h1 className="page-title">Global <span className="hl">Leaderboard</span></h1>
          <p className="page-sub">Personal bests, ranked only against runs with the same rules.</p>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => { setRefreshKey((key) => key + 1) }}><RefreshCw size={15} /> Refresh</button>
      </div>

      <div className="lb-tabs" role="tablist" aria-label="Choose game">
        {LEADERBOARD_GAMES.map((game) => (
          <button
            key={game.id}
            role="tab"
            aria-selected={active === game.id}
            className={`lb-tab ${active === game.id ? 'active' : ''}`}
            onClick={() => changeGame(game.id)}
          >
            <Trophy size={14} /> {game.name}
          </button>
        ))}
      </div>

      {active === 'pacman' && (
        <section className="panel lb-pacman-filters" aria-label="Pac-Man ranked board filters">
          <div className="lb-pacman-filter-block">
            <span className="lb-filter-label">MODE</span>
            <div className="lb-filter-options" role="group" aria-label="Pac-Man mode">
              {PACMAN_MODES.map((item) => (
                <button key={item.id} type="button" aria-pressed={pacmanMode === item.id} className={`lb-filter-chip${pacmanMode === item.id ? ' selected' : ''}`} onClick={() => changePacmanMode(item.id)}>
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <div className="lb-pacman-filter-block">
            <span className="lb-filter-label">DIFFICULTY</span>
            <div className="lb-filter-options" role="group" aria-label="Pac-Man difficulty">
              {PACMAN_DIFFICULTIES.map((item) => (
                <button key={item.id} type="button" aria-pressed={pacmanDifficulty === item.id} className={`lb-filter-chip${pacmanDifficulty === item.id ? ' selected' : ''}`} onClick={() => changePacmanDifficulty(item.id)}>
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <p className="lb-pacman-rules"><Sparkles size={15} /> Ranked rules: start at Stage 1 · preset difficulty · no revive. Themes are cosmetic.</p>
        </section>
      )}

      <div className="lb-board-heading">
        <div>
          <span className="eyebrow">{active === 'pacman' ? 'Pac-Man ranked category' : 'Current board'}</span>
          <h2>{gameName}</h2>
        </div>
        {active === 'pacman' && <span className="pacman-run-badge"><Trophy size={14} /> {pacmanCategoryLabel}</span>}
      </div>

      {loading ? (
        <div className="panel" style={{ padding: 14 }} aria-busy="true" aria-label="Loading high scores">
          <div className="skeleton-shimmer skeleton-row" style={{ height: 68, marginBottom: 14 }} />
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="skeleton-shimmer skeleton-row" />
          ))}
        </div>
      ) : loadError ? (
        <div className="drive-empty" role="alert">
          <Trophy size={46} strokeWidth={1.4} />
          <h3>Unable to load leaderboard</h3>
          <p>{loadError}</p>
          <button type="button" className="btn btn-primary" style={{ marginTop: 14 }} onClick={() => setRefreshKey((key) => key + 1)}>
            <RefreshCw size={15} /> Try again
          </button>
        </div>
      ) : entries.length === 0 ? (
        <div className="drive-empty">
          <Trophy size={46} strokeWidth={1.4} />
          <h3>No legends yet</h3>
          <p>Be the first to put a score on this board. Glory is unclaimed — for now.</p>
          <Link to={playHref} className="btn btn-primary" style={{ marginTop: 14 }}>Play {active === 'pacman' ? 'Pac-Man' : LEADERBOARD_GAMES.find((game) => game.id === active)?.name}</Link>
        </div>
      ) : (
        <>
          <div className="podium" aria-label="Top 3 players">
            {podium.map((entry, index) => {
              if (!entry) return <div key={index} className="podium-slot empty" />
              const place = [2, 1, 3][index]
              const medalColor = MEDAL[place - 1]
              return (
                <button type="button" key={entry.uid} className={`podium-slot profile-clickable ${place === 1 ? 'first' : ''}`} onClick={() => openPlayer(entry, place)} aria-label={`View @${entry.username} profile, rank ${place}`}>
                  <div className="podium-medal">{place === 1 ? <Crown size={30} color={medalColor} strokeWidth={1.8} /> : <Medal size={26} color={medalColor} strokeWidth={1.8} />}</div>
                  <div className="podium-rank">#{place}</div>
                  <Avatar name={entry.username} color={entry.avatarColor} size={place === 1 ? 66 : 52} role={entry.uid === profile?.uid ? profile?.role : entry.role} />
                  <div className="podium-name">@{entry.username}</div>
                  {active === 'pacman' && <span className="pacman-run-badge podium-run-badge">{pacmanCategoryLabel}</span>}
                  <div className="podium-score">{Number(entry.best).toLocaleString()}</div>
                </button>
              )
            })}
          </div>

          <div className="panel table-scroll">
            <table className="lb-table">
              <thead><tr><th>#</th><th>Player</th><th style={{ textAlign: 'right' }}>Best</th></tr></thead>
              <tbody>
                {entries.slice(3).map((entry, index) => (
                  <tr key={entry.uid} className={`${profile?.uid === entry.uid ? 'me ' : ''}profile-row-clickable`} onClick={() => openPlayer(entry, index + 4)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openPlayer(entry, index + 4) } }} tabIndex={0} aria-label={`View @${entry.username} profile`}>
                    <td className="lb-rank">#{index + 4}</td>
                    <td>
                      <span className="lb-user">
                        <Avatar name={entry.username} color={entry.avatarColor} size={28} role={entry.uid === profile?.uid ? profile?.role : entry.role} />
                        <span className="lb-user-details">
                          <span>@{entry.username}{profile?.uid === entry.uid && <span className="you-pill">YOU</span>}</span>
                          {active === 'pacman' && <span className="pacman-run-badge table-run-badge">{pacmanCategoryLabel}</span>}
                        </span>
                      </span>
                    </td>
                    <td className="lb-score">{Number(entry.best).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {entries.length <= 3 && <p className="field-hint" style={{ padding: 14 }}>Everyone&apos;s on the podium — plenty of room for challengers.</p>}
          </div>
        </>
      )}

      {viewing && (
        <div className="modal-backdrop player-profile-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeProfile() }}>
          <section ref={dialogRef} className="modal-card leaderboard-profile-modal player-profile-modal" role="dialog" aria-modal="true" aria-labelledby="leaderboard-profile-title" aria-describedby="leaderboard-profile-bio">
            <button ref={closeButtonRef} className="player-profile-close" onClick={closeProfile} aria-label="Close profile"><X size={19} /></button>
            <div className="player-profile-hero">
              <div className="player-profile-avatar-wrap">
                <Avatar name={viewing.username} color={viewing.avatarColor} size={82} role={viewing.role} />
                <span className={`player-profile-presence${viewingIsMutualFriend && viewing.online === true ? ' online' : ''}`} title={viewingPresence} />
              </div>
              <div className="player-profile-identity">
                <span className="eyebrow">Arcade Hub player card</span>
                <h2 id="leaderboard-profile-title">@{viewing.username}</h2>
                <div className="player-profile-badges">
                  <span className={`player-status-pill${viewingIsMutualFriend && viewing.online === true ? ' online' : ''}`}>{viewingPresence}</span>
                  {selectedRank && <span className="player-rank-pill"><Trophy size={13} /> #{selectedRank} · {gameName}</span>}
                </div>
              </div>
            </div>

            <div className="player-profile-actions">
              {friendStatus.type === 'guest' ? (
                <Link className="btn btn-secondary btn-sm" to="/login"><LogIn size={15} /> Sign in to add</Link>
              ) : friendStatus.type === 'self' ? (
                <span className="player-action-state"><UserCheck size={15} /> Your profile</span>
              ) : friendStatus.type === 'friend' ? (
                <>
                  <span className="player-action-state is-friend"><UserCheck size={15} /> Friends</span>
                  <Link className="btn btn-primary btn-sm" to={`/messages/${encodeURIComponent(viewing.uid)}`}><MessageCircle size={15} /> Message</Link>
                </>
              ) : friendStatus.type === 'outgoing' ? (
                <span className="player-action-state"><Clock3 size={15} /> Request sent</span>
              ) : friendStatus.type === 'incoming' ? (
                <button className="btn btn-primary btn-sm" onClick={acceptRequest} disabled={friendBusy}><UserCheck size={15} /> {friendBusy ? 'Adding…' : 'Accept friend request'}</button>
              ) : friendStatus.type === 'loading' ? (
                <span className="player-action-state"><Loader2 size={14} className="spin" /> Checking connection…</span>
              ) : (
                <button className="btn btn-secondary btn-sm" onClick={sendRequest} disabled={friendBusy}><UserPlus size={15} /> {friendBusy ? 'Sending…' : 'Add friend'}</button>
              )}
              {profile && <Link className="btn btn-ghost btn-sm" to="/friends"><Users size={15} /> Friends</Link>}
            </div>

            {profileLoading ? (
              <div className="player-profile-loading"><Loader2 size={24} className="spin" /> Loading player card…</div>
            ) : (
              <>
                <p id="leaderboard-profile-bio" className="player-profile-bio">
                  {viewing.bio?.trim() || <em>This player hasn&apos;t added a bio yet.</em>}
                </p>
                <div className="player-profile-stats">
                  <div><strong>{profileTotals.runs}</strong><span>ranked runs</span></div>
                  <div><strong>{profileTotals.boards}</strong><span>boards entered</span></div>
                  <div><strong>{Number(viewing.friendIds?.length || 0)}</strong><span>friends</span></div>
                  <div><strong>{profileTotals.best.toLocaleString()}</strong><span>top personal best</span></div>
                </div>

                <div className="player-profile-details">
                  {viewing.favoriteGame && <div><Gamepad2 size={15} /><span><small>Favorite cabinet</small><b>{viewing.favoriteGame}</b></span></div>}
                  <div><CalendarDays size={15} /><span><small>Member since</small><b>{memberDate(viewing.createdAt)}</b></span></div>
                  {viewingIsMutualFriend && !viewing.online && viewing.lastSeen && <div><Clock3 size={15} /><span><small>Last seen</small><b>{lastSeenLabel(viewing.lastSeen)}</b></span></div>}
                </div>

                <section className="player-scorecard">
                  <div className="player-scorecard-head"><Trophy size={17} /><h3>Scorecard</h3><span>Personal bests</span></div>
                  {profileError && <p className="player-profile-error">Some score details could not be loaded.</p>}
                  <div className="player-game-scores">
                    {profileScores.filter((item) => item.kind === 'game').map((item) => (
                      <div className="player-game-score" key={item.id}>
                        <span>{item.name}</span>
                        <strong>{item.score === null ? '—' : Number(item.score).toLocaleString()}</strong>
                      </div>
                    ))}
                  </div>
                  <div className="player-pacman-score-section">
                    <div className="player-scorecard-subhead"><span>Pac-Man ranked runs</span><small>Mode × difficulty</small></div>
                    <div className="player-pacman-scores">
                      {profileScores.filter((item) => item.kind === 'pacman').map((item) => (
                        <div className={`player-pacman-score${item.score !== null ? ' has-score' : ''}`} key={item.id}>
                          <span>{item.mode[0].toUpperCase() + item.mode.slice(1)} <b>{item.difficulty[0].toUpperCase() + item.difficulty.slice(1)}</b></span>
                          <strong>{item.score === null ? '—' : Number(item.score).toLocaleString()}</strong>
                          {item.score !== null && <small>{item.plays} ranked run{item.plays === 1 ? '' : 's'}</small>}
                        </div>
                      ))}
                    </div>
                  </div>
                </section>
                {viewing._loadFailed && <p className="field-hint">Some profile details could not be loaded.</p>}
              </>
            )}
          </section>
        </div>
      )}

      {!profile && (
        <div className="signin-banner">
          <LogIn size={20} />
          <div><strong>Want your name up there?</strong><span>Scoring is only saved for signed-in players.</span></div>
          <Link to="/signup" className="btn btn-primary btn-sm">Sign up free</Link>
        </div>
      )}

      <AdUnit slot="leaderboard" className="lb-ad" />
    </div>
  )
}
