// Arcade Hub — friends: search, request, accept/decline, presence, quick actions
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  listFriends, listFriendRequests, sendFriendRequest, respondFriendRequest, removeFriend, subscribePresence, sendGameInvite,
} from '../services/db.js'
import { GAMES } from '../data/games.js'
import { emitAck, getSocket, isSocketConfigured } from '../services/socket.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useUI } from '../context/UIContext.jsx'
import SEO from '../components/SEO.jsx'
import Avatar from '../components/Avatar.jsx'
import CustomSelect from '../components/CustomSelect.jsx'
import { normalizeUsername, validateUsername } from '../utils/validation.js'
import { sfx } from '../services/sfx.js'
import {
  UserPlus, UserCheck, UserX, Users, Search, Loader2, Swords, Trash2,
  Gamepad2, Inbox, CheckCheck, MessageCircle, Send, X,
} from 'lucide-react'

const MULTIPLAYER_GAMES = GAMES.filter((game) => game.category === 'multiplayer')

export default function Friends() {
  const { profile, refreshBadges } = useAuth()
  const { toast, confirm } = useUI()
  const navigate = useNavigate()
  const [friends, setFriends] = useState([])
  const [challengeFriend, setChallengeFriend] = useState(null)
  const [challengeGameId, setChallengeGameId] = useState(MULTIPLAYER_GAMES[0]?.id || 'tictactoe')
  const [challengeBusy, setChallengeBusy] = useState(false)
  const [challengeError, setChallengeError] = useState('')
  const challengeBusyRef = useRef(false)
  const [presenceByUid, setPresenceByUid] = useState({})
  const [incoming, setIncoming] = useState([])
  const [outgoing, setOutgoing] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const loadRequestRef = useRef(0)

  useEffect(() => {
    if (!challengeFriend) return undefined
    const previousFocus = document.activeElement
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !challengeBusyRef.current) {
        setChallengeFriend(null)
        setChallengeError('')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
      previousFocus?.focus?.()
    }
  }, [challengeFriend])

  const loadAll = useCallback(async () => {
    const requestId = ++loadRequestRef.current
    setLoading(true)
    setFriends([])
    setIncoming([])
    setOutgoing([])
    try {
      const [f, reqs] = await Promise.all([listFriends(), listFriendRequests()])
      if (requestId !== loadRequestRef.current) return
      setFriends(f)
      setIncoming(reqs.incoming)
      setOutgoing(reqs.outgoing)
    } catch {
      if (requestId === loadRequestRef.current) toast('Could not load your friends right now.', 'error')
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false)
    }
  }, [profile?.uid, toast])

  useEffect(() => {
    void loadAll()
    return () => { loadRequestRef.current += 1 }
  }, [loadAll])

  useEffect(() => {
    if (!friends.length) { setPresenceByUid({}); return undefined }
    return subscribePresence(friends.map((friend) => friend.uid), (states) => {
      setPresenceByUid((current) => ({ ...current, ...states }))
    }, (error) => console.warn('[friends] live presence unavailable:', error?.message))
  }, [friends, profile?.uid])

  const sendChallenge = useCallback(async () => {
    if (!challengeFriend || challengeBusy) return
    const game = MULTIPLAYER_GAMES.find((item) => item.id === challengeGameId)
    if (!game) { setChallengeError('Choose one of the supported multiplayer games.'); return }
    if (!profile) { setChallengeError('Sign in again before sending a game request.'); return }
    if (!isSocketConfigured) {
      setChallengeError('The multiplayer server is not configured right now. You can still open the game and play local modes.')
      return
    }

    challengeBusyRef.current = true
    setChallengeBusy(true)
    setChallengeError('')
    try {
      const socket = getSocket(profile)
      const result = await emitAck(socket, 'room:create', { game: game.id }, 12_000)
      if (!result?.ok || !result?.code) throw new Error(result?.error || 'Could not create a private game room.')
      const roomCode = String(result.code).toUpperCase()

      try {
        await sendGameInvite({ targetUid: challengeFriend.uid, gameId: game.id, gameName: game.name, roomCode })
      } catch (error) {
        // Keep the live invitation useful even if the notification write is briefly unavailable.
        socket.emit('invite', { toUsername: challengeFriend.username, game: game.id, code: roomCode })
        toast(`Room ${roomCode} is ready, but the saved invite could not be recorded. Share the room code with @${challengeFriend.username}.`, 'error')
        setChallengeFriend(null)
        navigate(`/game/${game.id}?room=${encodeURIComponent(roomCode)}`)
        return
      }

      socket.emit('invite', { toUsername: challengeFriend.username, game: game.id, code: roomCode })
      toast(`Game request sent to @${challengeFriend.username}. Room ${roomCode} is ready.`, 'success')
      setChallengeFriend(null)
      navigate(`/game/${game.id}?room=${encodeURIComponent(roomCode)}`)
    } catch (error) {
      const message = error?.userMessage || error?.message || 'Could not send that game request. Please retry.'
      setChallengeError(message)
      toast(message, 'error')
    } finally {
      challengeBusyRef.current = false
      setChallengeBusy(false)
    }
  }, [challengeFriend, challengeGameId, challengeBusy, profile, toast, navigate])

  const addFriend = useCallback(async (e) => {
    e?.preventDefault()
    const v = validateUsername(normalizeUsername(search))
    if (!v.ok) { toast(v.error, 'error'); return }
    setAdding(true)
    try {
      await sendFriendRequest(v.value)
      toast(`Friend request sent to @${v.value}`, 'success')
      setSearch('')
      sfx.coin()
      loadAll()
    } catch (err) {
      toast(err?.userMessage || 'Could not send that request.', 'error')
    } finally {
      setAdding(false)
    }
  }, [search, toast, loadAll])

  const [pendingId, setPendingId] = useState(null)

  const respond = useCallback(async (id, accept) => {
    if (pendingId) return
    setPendingId(id)
    try {
      await respondFriendRequest(id, accept)
      toast(accept ? 'Friend added! Welcome to the rivalry.' : 'Request declined.', accept ? 'success' : 'info')
      sfx.click()
      refreshBadges()
      loadAll()
    } catch (err) {
      toast(err?.userMessage || 'Could not update that request.', 'error')
    } finally {
      setPendingId(null)
    }
  }, [toast, loadAll, refreshBadges, pendingId])

  const remove = useCallback(async (friend) => {
    const yes = await confirm({ title: `Remove @${friend.username}?`, message: 'You can always add them again later with a fresh request.', confirmText: 'Remove', tone: 'danger' })
    if (!yes || pendingId) return
    setPendingId(friend.uid)
    try {
      await removeFriend(friend.uid)
      toast(`@${friend.username} removed from friends.`, 'info')
      loadAll()
    } catch (err) {
      toast(err?.userMessage || 'Could not remove friend.', 'error')
    } finally {
      setPendingId(null)
    }
  }, [confirm, toast, loadAll, pendingId])

  const onlineCount = friends.filter((friend) => presenceByUid[friend.uid]?.online ?? !!friend.online).length

  return (
    <div className="page container">
      <SEO title="Friends" description="Add friends on Arcade Hub, accept requests and see who is online right now." path="friends" />
      <div className="page-head">
        <div>
          <span className="eyebrow">Your crew</span>
          <h1 className="page-title">Friends &amp; <span className="hl">Rivals</span></h1>
          <p className="page-sub">{friends.length} friend{friends.length === 1 ? '' : 's'} · <span className="online-count">{onlineCount} online now</span></p>
        </div>
      </div>

      <div className="friends-grid">
        {/* ── Left: add + requests ── */}
        <div className="friends-left">
          <div className="panel">
            <h3 className="side-title"><UserPlus size={17} /> Add a friend</h3>
            <p className="field-hint" style={{ marginBottom: 10 }}>Enter their exact Arcade Hub username (lowercase, one underscore max).</p>
            <form className="add-friend-row" onSubmit={addFriend}>
              <div className="drive-search" style={{ flex: 1 }}>
                <Search size={17} />
                <input
                  className="field-input"
                  placeholder="e.g. anurag_01"
                  value={search}
                  maxLength={20}
                  onChange={(e) => setSearch(e.target.value.toLowerCase())}
                  aria-label="Friend's username"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={adding || !search.trim()}>
                {adding ? <Loader2 size={17} className="spin" /> : <UserPlus size={17} />} Send
              </button>
            </form>
          </div>

          <div className="panel" style={{ marginTop: 16 }}>
            <h3 className="side-title"><Inbox size={17} /> Requests {incoming.length > 0 && <span className="req-badge">{incoming.length}</span>}</h3>
            {loading && <div className="page-loading" style={{ minHeight: 60 }}><Loader2 size={20} className="spin" /></div>}
            {!loading && incoming.length === 0 && outgoing.length === 0 && (
              <p className="field-hint">No pending requests. Your inbox is as clean as a freshly swept arcade floor.</p>
            )}
            {incoming.map((req) => (
              <div key={req.id} className="friend-row">
                <Avatar name={req.fromName} color={req.avatarColor} size={42} role={req.fromRole} />
                <div className="friend-row-info">
                  <b>@{req.fromName}</b>
                  <small>Wants to be your rival</small>
                </div>
                <button className="tiny-btn accept" onClick={() => respond(req.id, true)} disabled={!!pendingId} title="Accept">{pendingId === req.id ? '…' : <UserCheck size={16} />}</button>
                <button className="tiny-btn danger" onClick={() => respond(req.id, false)} disabled={!!pendingId} title="Decline">{pendingId === req.id ? '…' : <UserX size={16} />}</button>
              </div>
            ))}
            {outgoing.map((req) => (
              <div key={req.id} className="friend-row outgoing">
                <Avatar name={req.toName || '?'} color="#3BD6FF" size={42} role={req.toRole} />
                <div className="friend-row-info">
                  <b>Waiting for a reply…</b>
                  <small>Request sent — hang tight</small>
                </div>
                <CheckCheck size={18} className="outgoing-tick" />
              </div>
            ))}
          </div>
        </div>

        {/* ── Right: friend list ── */}
        <div className="panel friends-right">
          <h3 className="side-title"><Users size={17} /> Your friends</h3>
          {loading && <div className="page-loading" style={{ minHeight: 120 }}><Loader2 size={24} className="spin" /></div>}
          {!loading && friends.length === 0 && (
            <div className="friends-empty" style={{ padding: '34px 10px' }}>
              <Gamepad2 size={36} strokeWidth={1.4} />
              <p><strong>Your crew is empty.</strong><br />Add friends by username, then invite them to Tic-Tac-Toe or Rock Paper Scissors Online.</p>
            </div>
          )}
          {friends.map((f) => {
            const friendOnline = presenceByUid[f.uid]?.online ?? !!f.online
            return (
            <div key={f.uid} className="friend-row">
              <Link to={`/player/${encodeURIComponent(f.uid)}`} className="friend-profile-avatar" aria-label={`View @${f.username}'s profile`} title={`View @${f.username}'s profile`}>
                <Avatar name={f.username} color={f.avatarColor} size={46} role={f.role} />
              </Link>
              <div className="friend-row-info">
                <b><span className={`presence-dot ${friendOnline ? 'online' : ''}`} /><Link className="friend-profile-name" to={`/player/${encodeURIComponent(f.uid)}`}>@{f.username}</Link></b>
                <small>{friendOnline ? 'Online now' : 'Offline'}{f.favoriteGame ? ` · Loves ${f.favoriteGame}` : ''}</small>
              </div>
              <Link to={`/messages/${encodeURIComponent(f.uid)}`} className="tiny-btn friend-chat-btn" title={`Message @${f.username}`} aria-label={`Message @${f.username}`}><MessageCircle size={15} /></Link>
              <button type="button" className="tiny-btn friend-challenge-btn" onClick={() => { setChallengeFriend(f); setChallengeError('') }} title={`Choose a game to challenge @${f.username}`} aria-label={`Challenge @${f.username}`}><Swords size={15} /><span>Challenge</span></button>
              <button className="tiny-btn danger" onClick={() => remove(f)} disabled={!!pendingId} title="Remove friend">{pendingId === f.uid ? '…' : <Trash2 size={15} />}</button>
            </div>
            )
          })}
        </div>
      </div>

      {challengeFriend && (
        <div className="modal-backdrop friend-challenge-backdrop" onClick={() => { if (!challengeBusy) { setChallengeFriend(null); setChallengeError('') } }}>
          <section className="modal-card dialog-card friend-challenge-modal" role="dialog" aria-modal="true" aria-labelledby="friend-challenge-title" onClick={(event) => event.stopPropagation()}>
            <div className="dialog-head">
              <span className="dialog-badge"><Swords size={22} /></span>
              <div>
                <h2 className="dialog-title" id="friend-challenge-title">Challenge @{challengeFriend.username}</h2>
                <p className="dialog-message">Choose a multiplayer game. We&apos;ll create a private room, send the invitation, and open your room.</p>
              </div>
              <button type="button" className="icon-btn small friend-challenge-close" onClick={() => { setChallengeFriend(null); setChallengeError('') }} disabled={challengeBusy} aria-label="Close challenge dialog"><X size={16} /></button>
            </div>
            <div className="dialog-body">
              <label className="field-label" id="friend-challenge-game-label" htmlFor="friend-challenge-game">Game</label>
              <CustomSelect
                id="friend-challenge-game"
                value={challengeGameId}
                onChange={(value) => { setChallengeGameId(value); setChallengeError('') }}
                options={MULTIPLAYER_GAMES.map((game) => ({ value: game.id, label: game.name }))}
                ariaLabelledBy="friend-challenge-game-label"
              />
              {!isSocketConfigured && <p className="field-hint" role="status">The multiplayer server is unavailable, so a private invite can&apos;t be sent right now.</p>}
              {challengeError && <p className="field-error-text" role="alert">{challengeError}</p>}
            </div>
            <div className="dialog-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setChallengeFriend(null); setChallengeError('') }} disabled={challengeBusy}>Cancel</button>
              <button type="button" className="btn btn-primary btn-sm" onClick={sendChallenge} disabled={challengeBusy || !isSocketConfigured}>
                {challengeBusy ? <><Loader2 size={15} className="spin" /> Creating room…</> : <><Send size={15} /> Create room &amp; invite</>}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
