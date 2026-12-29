// Arcade Hub — public profile card for another player.
import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CalendarDays, Clock3, Copy, Check, Gamepad2, Loader2, MessageCircle, Trophy, UserCheck, Users } from 'lucide-react'
import { LEADERBOARD_GAMES } from '../data/games.js'
import { PACMAN_LEADERBOARDS } from '../data/pacmanLeaderboard.js'
import { getPlayerGameStat, getProfile, subscribePresence } from '../services/db.js'
import { useAuth } from '../context/AuthContext.jsx'
import Avatar from '../components/Avatar.jsx'
import SEO from '../components/SEO.jsx'

const SCORE_BOARDS = [
  ...LEADERBOARD_GAMES.filter((game) => game.id !== 'pacman').map((game) => ({
    id: game.id, name: game.name, kind: 'game',
  })),
  ...PACMAN_LEADERBOARDS.map((board) => ({
    id: board.id, name: board.label, kind: 'pacman', mode: board.mode, difficulty: board.difficulty,
  })),
]

function asDate(value) {
  if (value?.toDate) return value.toDate()
  if (typeof value === 'number' || typeof value === 'string') return new Date(value)
  return null
}

function memberDate(value) {
  const date = asDate(value)
  return date && Number.isFinite(date.getTime())
    ? date.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
    : '—'
}

function lastSeenLabel(value) {
  const date = asDate(value)
  return date && Number.isFinite(date.getTime())
    ? date.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '—'
}

export default function PlayerProfile() {
  const { uid } = useParams()
  const { profile } = useAuth()
  const [player, setPlayer] = useState(null)
  const [scores, setScores] = useState([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setFailed(false)
    setPlayer(null)
    setScores([])
    Promise.all([
      getProfile(uid),
      Promise.all(SCORE_BOARDS.map(async (board) => {
        try {
          const stat = await getPlayerGameStat(uid, board.id)
          return { ...board, score: stat?.best ?? null, plays: Number(stat?.plays) || 0 }
        } catch {
          return { ...board, score: null, plays: 0, failed: true }
        }
      })),
    ]).then(([person, boardScores]) => {
      if (cancelled) return
      setPlayer((current) => {
        if (!person) return person
        return {
          ...person,
          online: typeof current?.online === 'boolean' ? current.online : person.online,
          lastSeen: current?.lastSeen ?? person.lastSeen ?? null,
        }
      })
      setScores(boardScores)
      setFailed(boardScores.some((item) => item.failed))
    }).catch(() => {
      if (!cancelled) setFailed(true)
    }).finally(() => {
      if (!cancelled) setLoading(false)
    })
    return () => { cancelled = true }
  }, [uid])

  useEffect(() => {
    const mutual = uid && profile?.uid && uid !== profile.uid
      && (profile.friendIds || []).includes(uid)
      && (player?.friendIds || []).includes(profile.uid)
    if (!mutual) return undefined
    const unsubscribe = subscribePresence([uid], (states) => {
      const state = states?.[uid]
      if (!state) return
      setPlayer((current) => {
        if (!current || current.uid !== uid) return current
        return { ...current, online: !!state.online, lastSeen: state.lastSeen ?? current.lastSeen ?? null }
      })
    }, () => {})
    return () => { unsubscribe?.() }
  }, [uid, profile?.uid, profile?.friendIds, player?.friendIds])

  const totals = useMemo(() => {
    const populated = scores.filter((item) => item.score !== null)
    return {
      boards: populated.length,
      runs: Math.max(scores.reduce((sum, item) => sum + item.plays, 0), Number(player?.stats?.plays) || 0),
      best: populated.reduce((max, item) => Math.max(max, Number(item.score) || 0), 0),
    }
  }, [scores, player])

  if (loading) {
    return <div className="page container"><SEO title="Player profile" path="friends" /><div className="page-loading"><Loader2 size={28} className="spin" /><p>Loading player card…</p></div></div>
  }

  if (!player) {
    return (
      <div className="page container">
        <SEO title="Player not found" path="friends" />
        <div className="drive-empty">
          <Users size={42} strokeWidth={1.4} />
          <h2>Player profile unavailable</h2>
          <p>This player may have left Arcade Hub, or their profile could not be loaded.</p>
          <Link to="/friends" className="btn btn-secondary">Back to Friends</Link>
        </div>
      </div>
    )
  }

  const self = player.uid === profile?.uid
  const mutualFriend = !self
    && (profile?.friendIds || []).includes(player.uid)
    && (player.friendIds || []).includes(profile?.uid)
  const presenceVisible = self || mutualFriend
  const presence = !presenceVisible
    ? 'Presence visible to friends only'
    : player.online === true ? 'Online now' : player.online === false ? 'Offline' : 'Checking status…'

  return (
    <div className="page container public-profile-page-wrap">
      <SEO title={`@${player.username} profile`} description={`Arcade Hub player card for @${player.username}.`} path={`player/${player.uid}`} />
      <div className="page-head">
        <div>
          <span className="eyebrow">Player card</span>
          <h1 className="page-title">@{player.username}&apos;s <span className="hl">Profile</span></h1>
          <p className="page-sub">Public Arcade Hub stats and ranked personal bests.</p>
        </div>
        <Link to="/friends" className="btn btn-ghost btn-sm"><Users size={15} /> Friends</Link>
      </div>

      <section className="panel player-profile-page">
        <div className="player-profile-hero">
          <div className="player-profile-avatar-wrap">
            <Avatar name={player.username} color={player.avatarColor} size={82} role={player.role} />
            <span className={`player-profile-presence${presenceVisible && player.online === true ? ' online' : ''}`} title={presence} />
          </div>
          <div className="player-profile-identity">
            <span className="eyebrow">Arcade Hub player card</span>
            <h2>{player.displayName?.trim() || `@${player.username}`}</h2>
            {player.displayName?.trim() && <span className="player-profile-handle">@{player.username}</span>}
            <div className="player-profile-badges">
              <span className={`player-status-pill${presenceVisible && player.online === true ? ' online' : ''}`}>{presence}</span>
            </div>
          </div>
        </div>

        <div className="player-profile-actions">
          {self ? (
            <Link to="/profile" className="btn btn-secondary btn-sm"><UserCheck size={15} /> Edit my profile</Link>
          ) : mutualFriend ? (
            <>
              <span className="player-action-state is-friend"><UserCheck size={15} /> Friends</span>
              <Link to={`/messages/${encodeURIComponent(player.uid)}`} className="btn btn-primary btn-sm"><MessageCircle size={15} /> Message</Link>
            </>
          ) : (
            <span className="player-action-state"><Users size={15} /> Friends only for private messages</span>
          )}
        </div>

        <p className="player-profile-bio">{player.bio?.trim() || <em>This player hasn&apos;t added a bio yet.</em>}</p>

        <div className="player-profile-stats">
          <div><strong>{totals.runs}</strong><span>ranked runs</span></div>
          <div><strong>{totals.boards}</strong><span>boards entered</span></div>
          <div><strong>{Number(player.friendIds?.length || 0)}</strong><span>friends</span></div>
          <div><strong>{totals.best.toLocaleString()}</strong><span>top personal best</span></div>
        </div>

        <div className="player-profile-details">
          {player.favoriteGame && <div><Gamepad2 size={15} /><span><small>Favorite cabinet</small><b>{player.favoriteGame}</b></span></div>}
          <div><CalendarDays size={15} /><span><small>Member since</small><b>{memberDate(player.createdAt)}</b></span></div>
          {presenceVisible && !player.online && player.lastSeen && <div><Clock3 size={15} /><span><small>Last seen</small><b>{lastSeenLabel(player.lastSeen)}</b></span></div>}
        </div>

        <section className="player-scorecard">
          <div className="player-scorecard-head"><Trophy size={17} /><h3>Scorecard</h3><span>Personal bests</span></div>
          {failed && <p className="player-profile-error">Some score details could not be loaded.</p>}
          <div className="player-game-scores">
            {scores.filter((item) => item.kind === 'game').map((item) => (
              <div className="player-game-score" key={item.id}>
                <span>{item.name}</span>
                <strong>{item.score === null ? '—' : Number(item.score).toLocaleString()}</strong>
              </div>
            ))}
          </div>
          <div className="player-pacman-score-section">
            <div className="player-scorecard-subhead"><span>Pac-Man ranked runs</span><small>Mode × difficulty</small></div>
            <div className="player-pacman-scores">
              {scores.filter((item) => item.kind === 'pacman').map((item) => (
                <div className={`player-pacman-score${item.score !== null ? ' has-score' : ''}`} key={item.id}>
                  <span>{item.mode[0].toUpperCase() + item.mode.slice(1)} <b>{item.difficulty[0].toUpperCase() + item.difficulty.slice(1)}</b></span>
                  <strong>{item.score === null ? '—' : Number(item.score).toLocaleString()}</strong>
                  {item.score !== null && <small>{item.plays} ranked run{item.plays === 1 ? '' : 's'}</small>}
                </div>
              ))}
            </div>
          </div>
        </section>
      </section>
    </div>
  )
}
