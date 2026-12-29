import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, MessageCircle, RefreshCw, Send, Users, X } from 'lucide-react'
import Avatar from './Avatar.jsx'
import ChatMarkdown from './ChatMarkdown.jsx'
import { useUI } from '../context/UIContext.jsx'
import {
  getOrCreateDirectChat,
  listFriends,
  markDirectChatRead,
  sendDirectMessage,
  setDirectTyping,
  subscribeDirectChats,
  subscribeDirectMessages,
  subscribePresence,
} from '../services/db.js'

function displayTime(value) {
  const date = new Date(value)
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(date)
    : ''
}

function unreadFor(friend, chats, uid) {
  const chat = chats.find((item) => item.members?.includes(String(uid)) && item.members?.includes(String(friend.uid)))
  if (!chat || chat.lastSenderUid === String(uid)) return false
  return Number(chat.lastMessageAt) > Number(chat.readReceipts?.[uid]?.messageAt || 0)
}

export default function MinecraftFriendsPanel({ profile }) {
  const { toast } = useUI()
  const [open, setOpen] = useState(false)
  const [friends, setFriends] = useState([])
  const [friendsLoading, setFriendsLoading] = useState(true)
  const [friendsError, setFriendsError] = useState('')
  const [presence, setPresence] = useState({})
  const [chats, setChats] = useState([])
  const [chatListError, setChatListError] = useState('')
  const [selectedFriend, setSelectedFriend] = useState(null)
  const [selectedChat, setSelectedChat] = useState(null)
  const [messages, setMessages] = useState([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [threadError, setThreadError] = useState('')
  const [peerTyping, setPeerTyping] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [openingFriend, setOpeningFriend] = useState(false)
  const [retryKey, setRetryKey] = useState(0)
  const feedRef = useRef(null)
  const inputRef = useRef(null)
  const requestRef = useRef(0)
  const typingTimerRef = useRef(null)
  const typingChatRef = useRef('')
  const unreadCount = useMemo(
    () => friends.reduce((count, friend) => count + (unreadFor(friend, chats, profile?.uid) ? 1 : 0), 0),
    [chats, friends, profile?.uid],
  )
  const sortedFriends = useMemo(() => [...friends].sort((a, b) => {
    const onlineDelta = Number(!!presence[b.uid]?.online) - Number(!!presence[a.uid]?.online)
    return onlineDelta || String(a.username || '').localeCompare(String(b.username || ''))
  }), [friends, presence])

  useEffect(() => {
    let active = true
    if (!profile?.uid) {
      setFriends([])
      setFriendsLoading(false)
      return undefined
    }
    setFriends([])
    setFriendsLoading(true)
    setFriendsError('')
    listFriends().then((items) => {
      if (active) setFriends(Array.isArray(items) ? items : [])
    }).catch((error) => {
      if (active) setFriendsError(error?.userMessage || 'Your friends could not be loaded.')
    }).finally(() => {
      if (active) setFriendsLoading(false)
    })
    return () => { active = false }
  }, [profile?.uid, retryKey])

  useEffect(() => {
    if (!profile?.uid || !friends.length) {
      setPresence({})
      return undefined
    }
    return subscribePresence(friends.map((friend) => friend.uid), setPresence, (error) => {
      console.warn('[minecraft-friends] presence unavailable:', error?.message)
    })
  }, [friends, profile?.uid])

  useEffect(() => {
    if (!profile?.uid) {
      setChats([])
      return undefined
    }
    setChatListError('')
    return subscribeDirectChats(profile.uid, setChats, (error) => {
      setChatListError(error?.userMessage || 'Unread messages could not be refreshed.')
    })
  }, [profile?.uid, retryKey])

  useEffect(() => {
    if (!open || !selectedChat?.id || !profile?.uid) {
      setMessages([])
      setMessagesLoading(false)
      setPeerTyping(false)
      return undefined
    }
    let active = true
    setMessages([])
    setMessagesLoading(true)
    setThreadError('')
    const unsubscribe = subscribeDirectMessages(selectedChat.id, (items) => {
      if (!active) return
      setMessages(items)
      setMessagesLoading(false)
      setThreadError('')
    }, (error) => {
      if (!active) return
      setThreadError(error?.userMessage || 'Messages could not be loaded. Retry when the chat service is online.')
      setMessagesLoading(false)
    }, (event) => {
      if (String(event?.uid || '') === String(profile.uid)) return
      setPeerTyping(event?.typing === true)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [open, profile?.uid, retryKey, selectedChat?.id])

  useEffect(() => {
    const feed = feedRef.current
    if (feed && open && selectedChat?.id) feed.scrollTop = feed.scrollHeight
  }, [messages, open, selectedChat?.id])

  useEffect(() => {
    if (!open || !selectedChat?.id || !profile?.uid || messagesLoading || threadError || !messages.length) return
    const latestIncoming = [...messages].reverse().find((message) => message.senderUid !== String(profile.uid))
    if (!latestIncoming?.id || latestIncoming.pending) return
    markDirectChatRead(selectedChat.id, latestIncoming.id).catch((error) => {
      console.warn('[minecraft-friends] read receipt unavailable:', error?.message)
    })
  }, [messages, messagesLoading, open, profile?.uid, selectedChat?.id, threadError])

  const stopTyping = useCallback((chatId = typingChatRef.current) => {
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current)
    typingTimerRef.current = null
    if (chatId) setDirectTyping(chatId, false)
    typingChatRef.current = ''
  }, [])

  useEffect(() => () => stopTyping(), [stopTyping])

  const selectFriend = useCallback(async (friend) => {
    if (!friend?.uid || openingFriend) return
    const requestId = ++requestRef.current
    stopTyping()
    setSelectedFriend(friend)
    setSelectedChat(null)
    setMessages([])
    setThreadError('')
    setPeerTyping(false)
    setDraft('')
    setOpeningFriend(true)
    try {
      const chat = await getOrCreateDirectChat(friend.uid)
      if (requestRef.current !== requestId) return
      setSelectedChat(chat)
    } catch (error) {
      if (requestRef.current === requestId) setThreadError(error?.userMessage || 'This conversation could not be opened.')
    } finally {
      if (requestRef.current === requestId) setOpeningFriend(false)
    }
  }, [openingFriend, stopTyping])

  const onDraftChange = (value) => {
    setDraft(value)
    const chatId = selectedChat?.id
    if (!chatId || !value.trim()) {
      stopTyping(chatId)
      return
    }
    if (typingChatRef.current !== chatId) {
      stopTyping()
      typingChatRef.current = chatId
      setDirectTyping(chatId, true)
    }
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current)
    typingTimerRef.current = setTimeout(() => stopTyping(chatId), 1800)
  }

  const send = async (event) => {
    event?.preventDefault?.()
    const text = draft.trim()
    if (!selectedFriend?.uid || !text || sending || profile?.banned || text.length > 500) return
    setSending(true)
    setThreadError('')
    stopTyping()
    try {
      const result = await sendDirectMessage(selectedFriend.uid, text)
      setDraft('')
      if (result?.masked) toast('Profanity was masked before your message was sent.', 'info')
      inputRef.current?.focus()
    } catch (error) {
      const message = error?.userMessage || 'Your message could not be sent. Please retry.'
      setThreadError(message)
      toast(message, 'error')
    } finally {
      setSending(false)
    }
  }

  const closePanel = () => {
    stopTyping()
    setOpen(false)
  }

  const retryThread = () => {
    if (selectedFriend && !selectedChat?.id) {
      void selectFriend(selectedFriend)
      return
    }
    setRetryKey((value) => value + 1)
  }

  if (!profile?.uid) return null

  return (
    <>
      <button
        type="button"
        className="mc-friends-trigger"
        aria-label={`Open Arcade Hub friends${unreadCount ? `, ${unreadCount} unread chats` : ''}`}
        aria-expanded={open}
        onClick={() => { if (open) closePanel(); else setOpen(true) }}
      >
        <Users size={17} aria-hidden="true" />
        <span>FRIENDS</span>
        {unreadCount > 0 && <span className="mc-friends-badge" aria-label={`${unreadCount} unread`}>{unreadCount > 9 ? '9+' : unreadCount}</span>}
      </button>

      {open && (
        <>
          <button type="button" className="mc-friends-backdrop" aria-label="Close friends chat" onClick={closePanel} />
          <section className="mc-friends-panel" role="dialog" aria-label="Arcade Hub friends and chat">
            <header className="mc-friends-header">
              {selectedFriend ? (
                <button type="button" className="mc-friends-back" aria-label="Back to friends" onClick={() => {
                  requestRef.current += 1
                  stopTyping()
                  setSelectedFriend(null)
                  setSelectedChat(null)
                  setMessages([])
                  setThreadError('')
                  setPeerTyping(false)
                }}><ArrowLeft size={18} /></button>
              ) : <span className="mc-friends-header-icon"><Users size={18} /></span>}
              <div className="mc-friends-heading">
                <strong>{selectedFriend ? `@${selectedFriend.username}` : 'Arcade Hub Friends'}</strong>
                <small>{selectedFriend
                  ? presence[selectedFriend.uid]?.online ? 'Online · private friend chat' : 'Private friend chat'
                  : `${friends.length} friend${friends.length === 1 ? '' : 's'} · live presence`}</small>
              </div>
              <button type="button" className="mc-friends-refresh" aria-label="Refresh friends and messages" title="Refresh friends and messages" onClick={() => setRetryKey((value) => value + 1)}><RefreshCw size={16} /></button>
              <button type="button" className="mc-friends-close" aria-label="Close friends chat" onClick={closePanel}><X size={19} /></button>
            </header>

            {!selectedFriend ? (
              <div className="mc-friends-list" aria-label="Friends list">
                {friendsLoading && <div className="mc-friends-state"><span className="mc-friends-spinner" />Loading your friends…</div>}
                {!friendsLoading && friendsError && (
                  <div className="mc-friends-state mc-friends-state-error" role="alert">
                    <span>{friendsError}</span>
                    <button type="button" className="mc-friends-retry" onClick={() => setRetryKey((value) => value + 1)}><RefreshCw size={14} /> Retry</button>
                  </div>
                )}
                {!friendsLoading && !friendsError && friends.length === 0 && (
                  <div className="mc-friends-state mc-friends-empty">
                    <MessageCircle size={28} />
                    <strong>No Arcade Hub friends yet</strong>
                    <span>Add friends from Arcade Hub to see them here and start a private chat.</span>
                  </div>
                )}
                {!friendsLoading && !friendsError && sortedFriends.map((friend) => {
                  const online = presence[friend.uid]?.online ?? !!friend.online
                  const unread = unreadFor(friend, chats, profile.uid)
                  return (
                    <button key={friend.uid} type="button" className="mc-friend-row" onClick={() => void selectFriend(friend)} disabled={openingFriend}>
                      <span className={`mc-friend-avatar${online ? ' online' : ''}`}><Avatar name={friend.username} color={friend.avatarColor} size={39} role={friend.role} /></span>
                      <span className="mc-friend-copy">
                        <strong>@{friend.username}</strong>
                        <small>{online ? 'Online now' : 'Offline'}{unread ? ' · New message' : ''}</small>
                      </span>
                      {unread && <span className="mc-friend-unread" aria-label="Unread messages" />}
                      <MessageCircle size={16} className="mc-friend-open-icon" aria-hidden="true" />
                    </button>
                  )
                })}
                {!!chatListError && <p className="mc-friends-note" role="status">{chatListError}</p>}
              </div>
            ) : (
              <>
                <div className="mc-thread-peer">
                  <span className={`mc-friend-avatar${presence[selectedFriend.uid]?.online ? ' online' : ''}`}><Avatar name={selectedFriend.username} color={selectedFriend.avatarColor} size={34} role={selectedFriend.role} /></span>
                  <span><strong>@{selectedFriend.username}</strong><small>{presence[selectedFriend.uid]?.online ? 'Online now' : 'Direct messages are private to friends'}</small></span>
                </div>
                <div className="mc-thread-feed" ref={feedRef} aria-live="polite" aria-label={`Messages with ${selectedFriend.username}`}>
                  {openingFriend && <div className="mc-friends-state"><span className="mc-friends-spinner" />Opening chat…</div>}
                  {!openingFriend && messagesLoading && <div className="mc-friends-state"><span className="mc-friends-spinner" />Loading messages…</div>}
                  {!openingFriend && !messagesLoading && threadError && (
                    <div className="mc-thread-error" role="alert">
                      <span>{threadError}</span>
                      <button type="button" className="mc-friends-retry" onClick={retryThread}><RefreshCw size={14} /> Retry</button>
                    </div>
                  )}
                  {!openingFriend && !messagesLoading && !threadError && messages.length === 0 && (
                    <div className="mc-thread-empty"><MessageCircle size={25} /><strong>Say hi to @{selectedFriend.username}</strong><span>Only you and your friend can see this conversation.</span></div>
                  )}
                  {messages.map((message) => {
                    const own = String(message.senderUid) === String(profile.uid)
                    return (
                      <article key={message.id} className={`mc-message${own ? ' own' : ''}`}>
                        <div className="mc-message-meta"><strong>{own ? 'You' : `@${message.senderName}`}</strong><time>{displayTime(message.createdAt)}</time>{message.pending && <small>Saving…</small>}</div>
                        {message.replyTo && <div className="mc-message-quote"><strong>{message.replyTo.senderUid === String(profile.uid) ? 'You' : `@${message.replyTo.senderName}`}</strong><span>{message.replyTo.text}</span></div>}
                        <div className="mc-message-bubble"><ChatMarkdown text={message.text} /></div>
                      </article>
                    )
                  })}
                  {peerTyping && <div className="mc-peer-typing" aria-live="polite"><span /><span /><span /> @{selectedFriend.username} is typing</div>}
                </div>
                <form className="mc-thread-composer" onSubmit={send}>
                  {profile.banned && <p className="mc-composer-disabled">This account cannot send messages.</p>}
                  <div className="mc-composer-row">
                    <textarea
                      ref={inputRef}
                      value={draft}
                      maxLength={500}
                      rows={2}
                      placeholder={`Message @${selectedFriend.username}…`}
                      aria-label={`Message @${selectedFriend.username}`}
                      disabled={profile.banned || openingFriend || !selectedChat?.id}
                      onChange={(event) => onDraftChange(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault()
                          event.currentTarget.form?.requestSubmit()
                        }
                      }}
                    />
                    <button type="submit" className="mc-send-button" disabled={sending || !draft.trim() || profile.banned || !selectedChat?.id} aria-label="Send message">
                      {sending ? <span className="mc-friends-spinner" /> : <Send size={17} />}
                    </button>
                  </div>
                  <small className="mc-composer-hint">Enter to send · Shift+Enter for a new line · {draft.length}/500</small>
                </form>
              </>
            )}
          </section>
        </>
      )}
    </>
  )
}
