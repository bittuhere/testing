// Arcade Hub — global chat + direct messages (abuse-filtered, seen/unseen, 14-day expiry)
// WhatsApp-style: conversation list ↔ full thread on mobile, two-pane on desktop,
// day dividers, grouped bubbles, in-bubble time + read ticks, smart auto-scroll.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import {
  GLOBAL_CHANNEL, dmChannelId, subscribeMessages, sendMessage, markChannelRead,
  deleteMessage, listFriends, sendGameInvite,
} from '../services/db.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useUI } from '../context/UIContext.jsx'
import SEO from '../components/SEO.jsx'
import Avatar from '../components/Avatar.jsx'
import { GAMES } from '../data/games.js'
import { getSocket, isSocketConfigured, emitAck } from '../services/socket.js'
import { sfx } from '../services/sfx.js'
import {
  MessagesSquare, Users, Send, Trash2, ShieldCheck, Clock3, Globe2, Swords, Loader2, Check, CheckCheck,
  ChevronLeft, ChevronDown,
} from 'lucide-react'

const MULTIPLAYER_GAMES = GAMES.filter((g) => g.category === 'multiplayer')

const timeOnly = (ts) => new Date(ts).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
const dayKeyOf = (ts) => new Date(ts).toDateString()
function dayDividerLabel(ts) {
  const d = new Date(ts), now = new Date()
  if (d.toDateString() === now.toDateString()) return 'Today'
  const y = new Date(now); y.setDate(now.getDate() - 1)
  if (d.toDateString() === y.toDateString()) return 'Yesterday'
  return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
}

export default function Chat() {
  const { profile, isOperator, refreshBadges } = useAuth()
  const { toast, confirm } = useUI()
  const navigate = useNavigate()
  const [friends, setFriends] = useState([])
  const [friendsLoading, setFriendsLoading] = useState(true)
  const [activeChannel, setActiveChannel] = useState(GLOBAL_CHANNEL)
  const [messages, setMessages] = useState([])
  const [loadingMessages, setLoadingMessages] = useState(true)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [inviteGame, setInviteGame] = useState(MULTIPLAYER_GAMES[0]?.id || '')
  const [inviteBusy, setInviteBusy] = useState(false)
  // 'list' = conversation list (WhatsApp home), 'thread' = open chat — mobile only behaviour
  const [mobileView, setMobileView] = useState('list')
  const [showJump, setShowJump] = useState(false)
  const listRef = useRef(null)
  const nearBottomRef = useRef(true)

  const activeFriend = useMemo(
    () => (activeChannel.startsWith('dm:') ? friends.find((f) => dmChannelId(profile.uid, f.uid) === activeChannel) : null),
    [activeChannel, friends, profile.uid]
  )

  useEffect(() => {
    listFriends().then(setFriends).catch(() => setFriends([])).finally(() => setFriendsLoading(false))
  }, [])

  // Subscribe to the active channel
  useEffect(() => {
    setLoadingMessages(true)
    nearBottomRef.current = true // opening a chat re-anchors to the newest message
    const unsub = subscribeMessages(activeChannel, (msgs) => {
      setMessages(msgs)
      setLoadingMessages(false)
      // Mark read after paint so the badge clears
      markChannelRead(activeChannel).then(() => refreshBadges())
    }, 120)
    return unsub
  }, [activeChannel, refreshBadges])

  // Smart auto-scroll: follow new messages only when the reader is already at the bottom
  useEffect(() => {
    const el = listRef.current
    if (!el) return
    if (nearBottomRef.current || messages.length === 0) {
      el.scrollTop = el.scrollHeight
      setShowJump(false)
    } else {
      setShowJump(true)
    }
  }, [messages.length, activeChannel])

  const onScroll = useCallback(() => {
    const el = listRef.current
    if (!el) return
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    nearBottomRef.current = distance < 96
    setShowJump(distance >= 160)
  }, [])

  const jumpToBottom = useCallback(() => {
    nearBottomRef.current = true
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
    setShowJump(false)
  }, [])

  const submit = useCallback(async (e) => {
    e?.preventDefault()
    const text = draft.trim()
    if (!text || sending) return
    setSending(true)
    nearBottomRef.current = true // always follow your own message
    try {
      const msg = await sendMessage(activeChannel, text)
      setDraft('')
      if (msg?.flagged) toast('Your message contained abusive language — it was masked for everyone.', 'info')
      refreshBadges()
    } catch (err) {
      toast(err?.userMessage || 'Could not send. Please try again.', 'error')
    } finally {
      setSending(false)
    }
  }, [draft, sending, activeChannel, toast, refreshBadges])

  const removeMessage = useCallback(async (msg) => {
    const yes = await confirm({ title: 'Delete message?', message: 'This cannot be undone.', confirmText: 'Delete', tone: 'danger' })
    if (!yes) return
    try {
      await deleteMessage(msg)
      toast('Message deleted.', 'success')
    } catch (err) {
      toast(err?.userMessage || 'Could not delete that message.', 'error')
    }
  }, [confirm, toast])

  const inviteToGame = useCallback(async () => {
    if (!activeFriend || inviteBusy) return
    const game = MULTIPLAYER_GAMES.find((g) => g.id === inviteGame)
    if (!game) return
    setInviteBusy(true)
    try {
      // Create the room NOW so the invite deep-link lands both players in a live room.
      // The inviter is then whisked into the game lobby to wait for their friend.
      let roomCode = null
      if (isSocketConfigured) {
        const sock = getSocket(profile)
        const res = await emitAck(sock, 'room:create', { game: game.id })
        if (res?.ok && res.code) roomCode = res.code
      }
      if (!roomCode) {
        // No multiplayer server reachable — send the invite without a room code;
        // friends can still hop into the game and create a room from its lobby.
        await sendGameInvite({ targetUid: activeFriend.uid, gameId: game.id, gameName: game.name, roomCode: null })
        toast(`Invite to ${game.name} sent to @${activeFriend.username} (no server — they'll create the room).`, 'info')
        return
      }
      await sendGameInvite({ targetUid: activeFriend.uid, gameId: game.id, gameName: game.name, roomCode })
      const sock = getSocket(profile)
      sock?.emit('invite', { toUsername: activeFriend.username, game: game.id, code: roomCode })
      toast(`Room ${roomCode} created — opening the lobby…`, 'success')
      sfx.coin()
      navigate(`/game/${game.id}?room=${roomCode}`)
    } catch (err) {
      toast(err?.userMessage || 'Could not send the invite.', 'error')
    } finally {
      setInviteBusy(false)
    }
  }, [activeFriend, inviteGame, inviteBusy, profile, toast, navigate])

  const pickChannel = useCallback((ch) => {
    setActiveChannel(ch)
    setMobileView('thread')
  }, [])

  const channelTitle = activeChannel === GLOBAL_CHANNEL ? 'Global Arcade Chat' : `@${activeFriend?.username || '…'}`
  const channelSub = activeChannel === GLOBAL_CHANNEL
    ? 'Everyone in the arcade hears you'
    : activeFriend?.online ? 'Online now' : 'Last seen recently'

  // Pre-compute day dividers + message grouping (WhatsApp groups consecutive bubbles)
  const rows = useMemo(() => {
    const out = []
    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i]
      const prev = messages[i - 1]
      const showDay = !prev || dayKeyOf(prev.ts) !== dayKeyOf(msg.ts)
      const grouped = !showDay && prev && prev.from === msg.from
      out.push({ msg, showDay, grouped })
    }
    return out
  }, [messages])

  return (
    <div className="page container chat-page">
      <SEO title="Chat" description="Hang out in the Arcade Hub global chat or message friends directly — abuse filtered, seen ticks included." path="chat" />
      <div className="page-head chat-page-head">
        <div>
          <span className="eyebrow">Community</span>
          <h1 className="page-title">Chat &amp; <span className="hl">Rivals</span></h1>
          <p className="page-sub">Global banter and private trash talk. Messages vanish after 14 days; abuse is masked automatically.</p>
        </div>
        <span className="chip chip-multiplayer"><ShieldCheck size={13} /> Filtered &amp; moderated</span>
      </div>

      <div className={`chat-layout ${mobileView === 'thread' ? 'mobile-thread' : 'mobile-list'}`}>
        {/* ── Sidebar: conversation list (WhatsApp home) ── */}
        <aside className="chat-sidebar" aria-label="Conversations">
          <div className="chat-sidebar-head">
            <strong>Chats</strong>
            <span className="chat-sidebar-count">{1 + friends.length}</span>
          </div>
          <div className="chat-channels">
            <button className={`channel-item ${activeChannel === GLOBAL_CHANNEL ? 'active' : ''}`} onClick={() => pickChannel(GLOBAL_CHANNEL)}>
              <span className="channel-globe"><Globe2 size={19} /></span>
              <span className="channel-txt">
                <span className="channel-name">Global Arcade</span>
                <span className="channel-preview">Open to every player</span>
              </span>
            </button>
            <div className="channel-divider">Direct messages</div>
            {friendsLoading && <div className="page-loading" style={{ minHeight: 80 }}><Loader2 size={20} className="spin" /></div>}
            {!friendsLoading && friends.length === 0 && (
              <div className="channel-empty">
                <Users size={22} />
                <p>No friends yet. Add rivals to unlock private chats.</p>
                <Link to="/friends" className="btn btn-secondary btn-sm">Find friends</Link>
              </div>
            )}
            {friends.map((f) => {
              const ch = dmChannelId(profile.uid, f.uid)
              return (
                <button key={f.uid} className={`channel-item ${activeChannel === ch ? 'active' : ''}`} onClick={() => pickChannel(ch)}>
                  <Avatar name={f.username} color={f.avatarColor} size={40} />
                  <span className="channel-txt">
                    <span className="channel-name"><span className={`presence-dot ${f.online ? 'online' : ''}`} /> @{f.username}</span>
                    <span className="channel-preview">{f.online ? 'Online now' : 'Offline'}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </aside>

        {/* ── Thread (WhatsApp chat screen) ── */}
        <section className="chat-main" aria-label={`Chat with ${channelTitle}`}>
          <header className="chat-header">
            <button className="icon-btn chat-back" onClick={() => setMobileView('list')} aria-label="Back to conversations"><ChevronLeft size={21} /></button>
            {activeChannel === GLOBAL_CHANNEL
              ? <span className="chat-header-avatar globe"><Globe2 size={19} /></span>
              : <Avatar name={activeFriend?.username || '?'} color={activeFriend?.avatarColor} size={40} />}
            <div className="chat-header-txt">
              <h3>{channelTitle}</h3>
              <span className={activeFriend?.online ? 'chat-presence online' : 'chat-presence'}>{channelSub}</span>
            </div>
            {activeFriend && (
              <div className="invite-cluster">
                <select className="field-input invite-select" value={inviteGame} onChange={(e) => setInviteGame(e.target.value)} aria-label="Choose a game to invite to">
                  {MULTIPLAYER_GAMES.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
                <button className="invite-fab" onClick={inviteToGame} disabled={inviteBusy}>
                  {inviteBusy ? <Loader2 size={14} className="spin" /> : <Swords size={14} />} {inviteBusy ? 'Sending…' : 'Invite to play'}
                </button>
              </div>
            )}
          </header>

          <div className="chat-messages" ref={listRef} onScroll={onScroll} aria-live="polite">
            {loadingMessages && <div className="page-loading" style={{ minHeight: 120 }}><Loader2 size={22} className="spin" /></div>}
            {!loadingMessages && messages.length === 0 && (
              <div className="chat-empty">
                <MessagesSquare size={44} strokeWidth={1.4} />
                <p><strong>Silence… for now.</strong><br />{activeChannel === GLOBAL_CHANNEL ? 'Be the first to say hello to the arcade.' : `Say hi to @${activeFriend?.username} — first message sets the tone.`}</p>
              </div>
            )}
            {rows.map(({ msg, showDay, grouped }) => {
              const own = msg.from === profile.uid
              const seen = own && msg.readBy?.length > 1
              return (
                <Fragment key={msg.id}>
                  {showDay && <div className="day-divider"><span>{dayDividerLabel(msg.ts)}</span></div>}
                  <div className={`msg-row ${own ? 'own' : ''} ${grouped ? 'grouped' : ''}`}>
                    {!own && (grouped
                      ? <span className="msg-avatar-spacer" aria-hidden="true" />
                      : <Avatar name={msg.fromName} color={msg.avatarColor} size={30} />)}
                    <div className="msg-col">
                      <div className="msg-bubble">
                        {!own && !grouped && <span className="msg-author">@{msg.fromName}{msg.flagged ? ' · filtered' : ''}</span>}
                        <span className="msg-text">{msg.text}</span>
                        <span className="msg-foot">
                          <span className="msg-time">{timeOnly(msg.ts)}</span>
                          {own && <span className={`seen-tick ${seen ? 'seen' : ''}`} title={seen ? 'Seen' : 'Delivered'}>{seen ? <CheckCheck size={13} /> : <Check size={13} />}</span>}
                        </span>
                      </div>
                      {(msg.flagged || own || isOperator) && (
                        <div className="msg-meta">
                          {msg.flagged && <span className="msg-flag">Masked by the abuse filter</span>}
                          {(own || isOperator) && (
                            <button className="msg-delete" onClick={() => removeMessage(msg)} aria-label="Delete message" title="Delete message"><Trash2 size={12} /></button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </Fragment>
              )
            })}
            {showJump && (
              <button className="jump-bottom" onClick={jumpToBottom} aria-label="Jump to latest messages"><ChevronDown size={18} /></button>
            )}
          </div>

          <form className="chat-input-row" onSubmit={submit}>
            <input
              className="field-input"
              placeholder={profile.muted ? 'You are muted by a moderator' : `Message ${activeChannel === GLOBAL_CHANNEL ? 'the arcade' : '@' + (activeFriend?.username || '')}…`}
              value={draft}
              maxLength={500}
              disabled={profile.muted || sending}
              onChange={(e) => setDraft(e.target.value)}
              autoComplete="off"
              aria-label="Type a message"
            />
            {draft.length > 350 && <span className="char-counter">{500 - draft.length}</span>}
            <button type="submit" className="send-fab" disabled={sending || !draft.trim() || profile.muted} aria-label="Send message">
              {sending ? <Loader2 size={19} className="spin" /> : <Send size={19} />}
            </button>
          </form>
          <p className="chat-note"><Clock3 size={11} /> 14-day auto-delete · 500 char limit · play nice</p>
        </section>
      </div>
    </div>
  )
}
