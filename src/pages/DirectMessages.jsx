// Arcade Hub — one-to-one messages between accepted friends.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, BellOff, BellRing, Check, CheckCheck, MessageCircle, Search, Send, Users, X } from 'lucide-react'
import { useAuth } from '../context/AuthContext.jsx'
import { listFriends, getOrCreateDirectChat, sendDirectMessage, subscribeDirectChats, subscribeDirectMessages, subscribePresence, setDirectTyping, markDirectChatRead, listMutedDirectMessageSenders, setDirectMessagePushMuted } from '../services/db.js'
import { pushSupported } from '../services/fcm.js'
import { useUI } from '../context/UIContext.jsx'
import Avatar from '../components/Avatar.jsx'
import SEO from '../components/SEO.jsx'

const MAX_MESSAGE_LENGTH = 500

function formatTime(value) {
  const date = new Date(value)
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(date)
    : ''
}

function formatExactTime(value) {
  const date = new Date(value)
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
    : ''
}

function formatListTime(value) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const today = new Date()
  if (date.toDateString() === today.toDateString()) return formatTime(value)
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date)
}

function browserPushEnabled(uid) {
  if (!uid || !pushSupported() || Notification.permission !== 'granted') return false
  try { return localStorage.getItem(`ah.push.enabled.v2.${uid}`) === '1' }
  catch { return false }
}

export default function DirectMessages() {
  const { friendUid } = useParams()
  const { profile, mode } = useAuth()
  const { toast } = useUI()
  const [friends, setFriends] = useState([])
  const [friendsLoading, setFriendsLoading] = useState(true)
  const [friendError, setFriendError] = useState('')
  const [chats, setChats] = useState([])
  const [chatsOwnerUid, setChatsOwnerUid] = useState(null)
  const [chatListError, setChatListError] = useState('')
  const [selectedChat, setSelectedChat] = useState(null)
  const [messages, setMessages] = useState([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [chatError, setChatError] = useState('')
  const [draft, setDraft] = useState('')
  const [sendBusy, setSendBusy] = useState(false)
  const [peerTyping, setPeerTyping] = useState(false)
  const [presenceByUid, setPresenceByUid] = useState({})
  const [pushEnabled, setPushEnabled] = useState(false)
  const [mutedSenders, setMutedSenders] = useState([])
  const [muteSettingsLoading, setMuteSettingsLoading] = useState(false)
  const [muteSettingsError, setMuteSettingsError] = useState('')
  const [muteSaving, setMuteSaving] = useState(false)
  const [retryKey, setRetryKey] = useState(0)
  const [timestampMessageId, setTimestampMessageId] = useState(null)
  const feedRef = useRef(null)
  const inputRef = useRef(null)
  const openingRequestRef = useRef(0)
  const typingTimerRef = useRef(null)
  const typingActiveRef = useRef(false)
  const typingChatRef = useRef(null)
  const longPressTimerRef = useRef(null)

  useEffect(() => {
    const syncPush = () => setPushEnabled(browserPushEnabled(profile?.uid))
    syncPush()
    window.addEventListener('storage', syncPush)
    window.addEventListener('ah:push-enabled', syncPush)
    return () => {
      window.removeEventListener('storage', syncPush)
      window.removeEventListener('ah:push-enabled', syncPush)
    }
  }, [profile?.uid])

  useEffect(() => {
    if (!pushEnabled || !profile?.uid) {
      setMutedSenders([])
      setMuteSettingsError('')
      setMuteSettingsLoading(false)
      return undefined
    }
    let alive = true
    setMutedSenders([])
    setMuteSettingsError('')
    setMuteSettingsLoading(true)
    listMutedDirectMessageSenders().then((items) => {
      if (alive) setMutedSenders(items)
    }).catch((error) => {
      if (alive) {
        setMuteSettingsError(error?.userMessage || 'Direct-message push settings could not load.')
        console.warn('[messages] DM push preferences unavailable:', error?.message)
      }
    }).finally(() => {
      if (alive) setMuteSettingsLoading(false)
    })
    return () => { alive = false }
  }, [pushEnabled, profile?.uid])

  useEffect(() => {
    let alive = true
    setFriendsLoading(true)
    setFriendError('')
    setFriends([])
    listFriends().then((items) => {
      if (alive) setFriends(items)
    }).catch(() => {
      if (alive) setFriendError('Your friends could not be loaded. Please try again.')
    }).finally(() => {
      if (alive) setFriendsLoading(false)
    })
    return () => { alive = false }
  }, [profile?.uid, retryKey])

  useEffect(() => {
    if (!friends.length) { setPresenceByUid({}); return undefined }
    const unsubscribe = subscribePresence(friends.map((friend) => friend.uid), (states) => {
      setPresenceByUid((current) => ({ ...current, ...states }))
    }, (error) => {
      console.warn('[messages] live friend presence unavailable:', error?.message)
    })
    return unsubscribe
  }, [friends, profile?.uid])

  useEffect(() => {
    setChatListError('')
    setChatsOwnerUid(null)
    setChats([])
    const uid = profile?.uid || null
    const unsubscribe = subscribeDirectChats(uid, (items) => {
      setChats(items)
      setChatsOwnerUid(uid)
      setChatListError('')
    }, (error) => {
      console.error('[messages] direct-chat list subscription failed:', error)
      setChatListError(error?.userMessage || error?.message || 'Your private conversations could not load. Check your connection and retry.')
      setChatsOwnerUid(uid)
    })
    return unsubscribe
  }, [profile?.uid, retryKey])

  const stopTyping = useCallback((chatId = typingChatRef.current) => {
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current)
    typingTimerRef.current = null
    if (typingActiveRef.current && chatId) setDirectTyping(chatId, false)
    typingActiveRef.current = false
    typingChatRef.current = null
  }, [])

  const handleDraftChange = useCallback((value) => {
    setDraft(value)
    setChatError('')
    const chatId = selectedChat?.id
    if (!chatId || !value.trim()) { stopTyping(chatId); return }
    if (!typingActiveRef.current || typingChatRef.current !== chatId) {
      stopTyping(typingChatRef.current)
      typingActiveRef.current = true
      typingChatRef.current = chatId
      setDirectTyping(chatId, true)
    }
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current)
    typingTimerRef.current = setTimeout(() => stopTyping(chatId), 1600)
  }, [selectedChat?.id, stopTyping])

  useEffect(() => {
    setPeerTyping(false)
    return () => stopTyping()
  }, [selectedChat?.id, stopTyping])

  useEffect(() => {
    if (!timestampMessageId) return undefined
    const dismissOutside = (event) => {
      if (event.target?.closest?.('.direct-message')?.dataset?.dmMessageId !== String(timestampMessageId)) {
        setTimestampMessageId(null)
      }
    }
    const dismissOnEscape = (event) => { if (event.key === 'Escape') setTimestampMessageId(null) }
    document.addEventListener('pointerdown', dismissOutside)
    document.addEventListener('keydown', dismissOnEscape)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside)
      document.removeEventListener('keydown', dismissOnEscape)
    }
  }, [timestampMessageId])

  const selectedFriend = friends.find((friend) => friend.uid === friendUid) || null
  const selectedFriendOnline = selectedFriend
    ? (presenceByUid[selectedFriend.uid]?.online ?? !!selectedFriend.online)
    : false
  const chatByFriend = useMemo(() => {
    const map = new Map()
    for (const chat of chats) {
      const peerUid = chat.members.find((uid) => uid !== profile?.uid)
      if (peerUid) map.set(peerUid, chat)
    }
    return map
  }, [chats, profile?.uid])
  const activeChat = chats.find((chat) => chat.id === selectedChat?.id) || selectedChat
  const readThroughIndex = useMemo(() => {
    const receipt = activeChat?.readReceipts?.[selectedFriend?.uid]
    if (!receipt || !messages.length) return -1
    const byId = messages.findIndex((message) => message.id === receipt.messageId)
    if (byId >= 0) return byId
    if (Number(receipt.messageAt) <= 0) return -1
    // The timestamp-only fallback is strict: several messages can share one
    // millisecond, so equality cannot prove that a later message was read.
    return messages.reduce((last, message, index) => (
      Number(message.createdAt) < Number(receipt.messageAt) ? index : last
    ), -1)
  }, [activeChat?.readReceipts, messages, selectedFriend?.uid])
  const lastSeenOutgoingIndex = useMemo(() => {
    for (let index = readThroughIndex; index >= 0; index -= 1) {
      if (messages[index]?.senderUid === profile?.uid) return index
    }
    return -1
  }, [messages, profile?.uid, readThroughIndex])

  const sortedFriends = useMemo(() => [...friends].sort((a, b) => {
    const aTime = chatByFriend.get(a.uid)?.updatedAt || 0
    const bTime = chatByFriend.get(b.uid)?.updatedAt || 0
    const aOnline = presenceByUid[a.uid]?.online ?? !!a.online
    const bOnline = presenceByUid[b.uid]?.online ?? !!b.online
    return bTime - aTime || Number(bOnline) - Number(aOnline) || a.username.localeCompare(b.username)
  }), [friends, chatByFriend, presenceByUid])

  useEffect(() => {
    const requestId = ++openingRequestRef.current
    setSelectedChat(null)
    setMessages([])
    setChatError('')
    setDraft('')
    setTimestampMessageId(null)
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current)
    if (!friendUid || friendsLoading || chatsOwnerUid !== profile?.uid) return undefined
    if (!selectedFriend) {
      setChatError('Direct messages are only available with accepted friends. Add this player from the Friends page first.')
      return undefined
    }

    // The inbox query is already the authoritative member-only lookup. Reuse a
    // known thread instead of attempting a create that rules correctly reject
    // for existing documents (which can stall a just-switched auth session).
    const knownChat = chatByFriend.get(friendUid)
    if (knownChat) {
      setMessagesLoading(true)
      setSelectedChat(knownChat)
      return () => { openingRequestRef.current += 1 }
    }

    setMessagesLoading(true)
    getOrCreateDirectChat(friendUid).then((chat) => {
      if (requestId === openingRequestRef.current) setSelectedChat(chat)
    }).catch((error) => {
      console.error('[messages] could not open direct conversation:', error)
      const message = error?.userMessage || error?.message || 'This conversation could not be opened. Check your connection and try again.'
      if (requestId === openingRequestRef.current) setChatError(message)
    }).finally(() => {
      if (requestId === openingRequestRef.current) setMessagesLoading(false)
    })
    return () => { openingRequestRef.current += 1 }
  }, [friendUid, friendsLoading, selectedFriend, chatsOwnerUid, profile?.uid, retryKey])

  useEffect(() => {
    if (!selectedChat?.id) return undefined
    setMessagesLoading(true)
    const unsubscribe = subscribeDirectMessages(selectedChat.id, (items) => {
      setMessages(items)
      setMessagesLoading(false)
      setChatError('')
    }, (error) => {
      console.error('[messages] direct-message subscription failed:', error)
      setMessagesLoading(false)
      setChatError(error?.userMessage || error?.message || 'Messages could not load. Check your connection and retry.')
    }, (state) => {
      if (state?.uid === selectedFriend?.uid) setPeerTyping(state.typing === true)
    })
    return unsubscribe
  }, [selectedChat?.id, retryKey, selectedFriend?.uid])

  useEffect(() => {
    const feed = feedRef.current
    if (feed) feed.scrollTop = feed.scrollHeight
  }, [messages, selectedChat?.id])

  useEffect(() => {
    if (!selectedChat?.id || !profile?.uid || messagesLoading || chatError || !messages.length) return
    const latestIncoming = [...messages].reverse().find((message) => message.senderUid !== profile.uid)
    if (!latestIncoming?.id || latestIncoming.pending) return
    markDirectChatRead(selectedChat.id, latestIncoming.id).catch((error) => {
      console.warn('[messages] read receipt could not be updated:', error?.message)
    })
  }, [chatError, messages, messagesLoading, profile?.uid, selectedChat?.id])

  const send = useCallback(async (event) => {
    event.preventDefault()
    const text = draft.trim()
    if (!friendUid || !text || sendBusy || profile?.banned || text.length > MAX_MESSAGE_LENGTH) return
    setSendBusy(true)
    setChatError('')
    stopTyping(selectedChat?.id)
    try {
      const result = await sendDirectMessage(friendUid, text)
      setDraft('')
      if (result?.masked) toast('Profanity was masked before your message was sent.', 'info')
      inputRef.current?.focus()
    } catch (error) {
      setChatError(error?.userMessage || 'Your message could not be sent. Please try again.')
      toast(error?.userMessage || 'Your message could not be sent.', 'error')
    } finally {
      setSendBusy(false)
    }
  }, [draft, friendUid, profile?.banned, sendBusy, toast, selectedChat?.id, stopTyping])

  const selectedFriendMuted = !!selectedFriend && mutedSenders.includes(String(selectedFriend.uid))
  const toggleDirectPushMute = async () => {
    if (!selectedFriend || !pushEnabled || muteSaving || muteSettingsLoading || muteSettingsError) return
    const nextMuted = !selectedFriendMuted
    setMuteSaving(true)
    try {
      const result = await setDirectMessagePushMuted(selectedFriend.uid, nextMuted)
      setMutedSenders(Array.isArray(result?.mutedDirectMessageSenders)
        ? result.mutedDirectMessageSenders.map(String)
        : nextMuted
          ? [...new Set([...mutedSenders, String(selectedFriend.uid)])]
          : mutedSenders.filter((uid) => uid !== String(selectedFriend.uid)))
      toast(nextMuted
        ? `Muted direct-message push from @${selectedFriend.username}. Operator notices still come through.`
        : `Unmuted direct-message push from @${selectedFriend.username}.`, 'success')
    } catch (error) {
      toast(error?.userMessage || 'Could not update this friend’s push setting.', 'error')
    } finally {
      setMuteSaving(false)
    }
  }

  const canSend = !!selectedFriend && !!selectedChat && !!draft.trim() && draft.length <= MAX_MESSAGE_LENGTH && !sendBusy && !profile?.banned
  const remaining = MAX_MESSAGE_LENGTH - draft.length
  const title = selectedFriend ? `Chat with @${selectedFriend.username}` : 'Friends chat'

  return (
    <div className="page container direct-messages-page">
      <SEO title="Friends Chat" description="Private one-to-one messages with your accepted Arcade Hub friends." path="messages" />
      <header className="page-head direct-messages-heading">
        <div>
          <span className="eyebrow">Friends only · private conversation</span>
          <h1 className="page-title">Friends <span className="hl">Chat</span></h1>
          <p className="page-sub">One-to-one messages with people you have accepted as friends. No public lobby.</p>
        </div>
        <Link to="/friends" className="btn btn-ghost btn-sm"><Users size={16} /> Friends</Link>
      </header>

      {mode === 'local' && (
        <div className="messages-local-notice" role="status">
          Local demo mode: friend messages stay in this browser and are not shared with other devices.
        </div>
      )}

      <div className={`direct-messages-shell${friendUid ? ' has-active-chat' : ''}`}>
        <aside className="direct-messages-sidebar panel" aria-label="Your friend conversations">
          <div className="direct-sidebar-head">
            <div><strong>Your friends</strong><span>{friends.length} contact{friends.length === 1 ? '' : 's'}</span></div>
            <Link to="/friends" className="icon-btn small" aria-label="Find friends" title="Find friends"><Search size={16} /></Link>
          </div>
          {friendError && <div className="direct-list-error" role="alert">{friendError}<button type="button" onClick={() => setRetryKey((key) => key + 1)}>Retry</button></div>}
          {chatListError && <div className="direct-list-error" role="alert">{chatListError}<button type="button" onClick={() => setRetryKey((key) => key + 1)}>Retry</button></div>}
          {friendsLoading && <div className="direct-list-loading"><span className="chat-spinner" /> Loading friends…</div>}
          {!friendsLoading && !friendError && friends.length === 0 && (
            <div className="direct-list-empty"><MessageCircle size={24} /><strong>No friends to message yet</strong><span>Add and accept a friend request to start a private chat.</span><Link to="/friends" className="btn btn-primary btn-sm">Find friends</Link></div>
          )}
          {!friendsLoading && sortedFriends.map((friend) => {
            const chat = chatByFriend.get(friend.uid)
            const isLastMine = chat?.lastSenderUid === profile?.uid
            const receipt = chat?.readReceipts?.[profile?.uid]
            const unread = !!chat?.lastMessage && !isLastMine && (chat.lastMessageId
              ? chat.lastMessageId !== receipt?.messageId
              : chat.lastMessageAt > Number(receipt?.messageAt || 0))
            const muted = pushEnabled && mutedSenders.includes(String(friend.uid))
            const friendOnline = presenceByUid[friend.uid]?.online ?? !!friend.online
            return (
              <Link key={friend.uid} to={`/messages/${encodeURIComponent(friend.uid)}`} className={`direct-contact${friend.uid === friendUid ? ' active' : ''}`} aria-current={friend.uid === friendUid ? 'page' : undefined}>
                <span className="direct-contact-avatar-wrap">
                  <Avatar name={friend.username} color={friend.avatarColor} size={44} role={friend.role} />
                  <span className={`presence-dot${friendOnline ? ' online' : ''}`} />
                </span>
                <span className="direct-contact-copy">
                  <span className="direct-contact-top"><strong>@{friend.username}</strong>{muted && <BellOff size={12} aria-label="Direct-message push muted" title="Direct-message push muted" />}<time>{chat?.updatedAt ? formatListTime(chat.updatedAt) : ''}</time></span>
                  <span className={`direct-contact-preview${unread ? ' unread' : ''}`}>
                    <span>{chat?.lastMessage ? `${isLastMine ? 'You: ' : ''}${chat.lastMessage}` : 'Start a conversation'}</span>
                    {unread && <span className="direct-unread-badge" aria-label="Unread message">New</span>}
                  </span>
                </span>
              </Link>
            )
          })}
        </aside>

        <section className="direct-thread panel" aria-label={title}>
          {!friendUid && (
            <div className="direct-thread-empty">
              <div className="direct-empty-icon"><MessageCircle size={30} /></div>
              <h2>Choose a friend</h2>
              <p>Pick someone from your friends list to start a private, one-to-one conversation.</p>
              {!friendsLoading && friends.length === 0 && <Link to="/friends" className="btn btn-primary btn-sm">Add friends</Link>}
            </div>
          )}
          {friendUid && (
            <>
              <header className="direct-thread-head">
                <Link to="/messages" className="direct-back-btn" aria-label="Back to conversations"><ArrowLeft size={19} /></Link>
                {selectedFriend && <Avatar name={selectedFriend.username} color={selectedFriend.avatarColor} size={42} role={selectedFriend.role} />}
                <div className="direct-thread-identity">
                  {selectedFriend
                    ? <Link className="direct-thread-profile-link" to={`/player/${encodeURIComponent(selectedFriend.uid)}`} aria-label={`View @${selectedFriend.username}'s profile`}>@{selectedFriend.username}</Link>
                    : <strong>Friend conversation</strong>}
                  <span>{peerTyping ? `@${selectedFriend?.username} is typing…` : selectedFriendOnline ? 'Online now' : selectedFriend ? 'Private chat · friends only' : 'Checking friend status…'}</span>
                </div>
                {pushEnabled && selectedFriend && (
                  <button
                    type="button"
                    className="direct-push-toggle"
                    onClick={toggleDirectPushMute}
                    disabled={muteSaving || muteSettingsLoading || !!muteSettingsError}
                    aria-pressed={selectedFriendMuted}
                    aria-label={selectedFriendMuted ? `Unmute direct-message push from @${selectedFriend.username}` : `Mute direct-message push from @${selectedFriend.username}`}
                    title={muteSettingsError || (selectedFriendMuted ? 'Allow direct-message push from this friend' : 'Mute direct-message push from this friend; operator notices remain enabled')}
                  >
                    {muteSaving ? <span className="chat-spinner" /> : selectedFriendMuted ? <BellRing size={15} /> : <BellOff size={15} />}
                    <span>{muteSettingsLoading ? 'Loading…' : selectedFriendMuted ? 'Unmute push' : 'Mute push'}</span>
                  </button>
                )}
                {selectedFriend && <Link to="/friends" className="direct-thread-friends">Friends</Link>}
              </header>
              {pushEnabled && selectedFriend && muteSettingsError && <p className="direct-push-settings-error" role="status">{muteSettingsError} Reload Friends Chat to retry.</p>}

              {chatError && !selectedChat && !friendsLoading && (
                <div className="direct-thread-error" role="alert">
                  <MessageCircle size={20} /><span>{chatError}</span>
                  {!selectedFriend && <Link to="/friends" className="btn btn-secondary btn-sm">Open Friends</Link>}
                  {selectedFriend && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRetryKey((key) => key + 1)}>Try again</button>}
                </div>
              )}

              {selectedFriend && selectedChat && (
                <>
                  <div className="direct-thread-notice"><span className="direct-private-lock" aria-hidden="true">●</span> Only you and @{selectedFriend.username} can see this conversation.</div>
                  <div className="direct-thread-feed" ref={feedRef} aria-live="polite" aria-relevant="additions text">
                    {messagesLoading && messages.length === 0 && <div className="direct-thread-state"><span className="chat-spinner" /> Loading messages…</div>}
                    {!messagesLoading && !chatError && messages.length === 0 && (
                      <div className="direct-thread-state direct-first-message"><div className="direct-empty-icon"><MessageCircle size={25} /></div><strong>Say hi to @{selectedFriend.username}</strong><span>This is a private chat between friends. Keep it kind.</span></div>
                    )}
                    {messages.map((message, index) => {
                      const own = message.senderUid === profile?.uid
                      const read = own && index <= readThroughIndex
                      const delivered = read || Number(message.deliveredAt) > 0
                      const TickIcon = read || delivered ? CheckCheck : Check
                      const tickLabel = read
                        ? `Read by @${selectedFriend.username}`
                        : delivered
                          ? `Delivered to @${selectedFriend.username}`
                          : 'Sent; waiting for the recipient app or service worker to acknowledge receipt'
                      const seen = own && index === lastSeenOutgoingIndex && read
                      const clearLongPress = () => {
                        if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current)
                        longPressTimerRef.current = null
                      }
                      return (
                        <article
                          key={message.id}
                          data-dm-message-id={message.id}
                          className={`direct-message${own ? ' own' : ''}`}
                          title="Right-click or press and hold for the full timestamp"
                          onContextMenu={(event) => {
                            event.preventDefault()
                            clearLongPress()
                            setTimestampMessageId(message.id)
                          }}
                          onTouchStart={() => {
                            clearLongPress()
                            longPressTimerRef.current = setTimeout(() => setTimestampMessageId(message.id), 520)
                          }}
                          onTouchMove={clearLongPress}
                          onTouchEnd={clearLongPress}
                          onTouchCancel={clearLongPress}
                        >
                          {!own && <Avatar name={message.senderName} color={message.avatarColor} size={30} role={selectedFriend?.role} />}
                          <div className="direct-message-body">
                            <div className="direct-message-meta">
                              <strong>{own ? 'You' : `@${message.senderName}`}</strong>
                              {own && message.pending && <small className="direct-message-pending">Saving…</small>}
                              <time dateTime={new Date(message.createdAt).toISOString()}>{formatTime(message.createdAt)}</time>
                              {own && <span className={`direct-message-ticks${read ? ' read' : delivered ? ' delivered' : ' sent'}`} aria-label={tickLabel} title={tickLabel}><TickIcon size={15} strokeWidth={2.5} /></span>}
                            </div>
                            <p className="direct-message-bubble">{message.text}</p>
                            {seen && <small className="direct-message-seen" aria-label={`Seen by @${selectedFriend.username}`}>Seen</small>}
                            {timestampMessageId === message.id && (
                              <div className="direct-message-timestamp-popover" role="status">
                                <time dateTime={new Date(message.createdAt).toISOString()}>{formatExactTime(message.createdAt)}</time>
                                <button type="button" onClick={() => setTimestampMessageId(null)} aria-label="Hide timestamp"><X size={13} /></button>
                              </div>
                            )}
                          </div>
                        </article>
                      )
                    })}
                  </div>
                  {chatError && <div className="direct-form-error" role="alert"><span>{chatError}</span><button type="button" onClick={() => setRetryKey((key) => key + 1)}>Retry</button></div>}
                  {profile?.banned && <p className="direct-form-error" role="status">This account is restricted from sending messages.</p>}
                  <form className="direct-composer" onSubmit={send}>
                    <label className="sr-only" htmlFor="direct-message-input">Write a private message to @{selectedFriend.username}</label>
                    <textarea
                      ref={inputRef}
                      id="direct-message-input"
                      value={draft}
                      maxLength={MAX_MESSAGE_LENGTH}
                      rows={1}
                      placeholder={`Message @${selectedFriend.username}…`}
                      disabled={!!profile?.banned}
                      onChange={(event) => handleDraftChange(event.target.value)}
                      onBlur={() => stopTyping(selectedChat?.id)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault()
                          if (canSend) send(event)
                        }
                      }}
                    />
                    <button type="submit" className="btn btn-primary direct-send" disabled={!canSend} aria-label="Send private message"><Send size={17} /><span>{sendBusy ? 'Sending…' : 'Send'}</span></button>
                    <div className={`direct-composer-hint${remaining < 60 ? ' near-limit' : ''}`}><span>Enter to send · Shift+Enter for a new line</span><span>{remaining}</span></div>
                  </form>
                </>
              )}
              {selectedFriend && !selectedChat && !chatError && (
                <div className="direct-thread-state"><span className="chat-spinner" /> Opening private conversation…</div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  )
}
