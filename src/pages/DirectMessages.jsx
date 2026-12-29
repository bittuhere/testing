// Arcade Hub — one-to-one messages between accepted friends.
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, BellOff, BellRing, Check, CheckCheck, MessageCircle, Search, Send, Users, X } from 'lucide-react'
import { useAuth } from '../context/AuthContext.jsx'
import { listFriends, getOrCreateDirectChat, sendDirectMessage, subscribeDirectChats, subscribeDirectMessages, subscribePresence, setDirectTyping, markDirectChatRead, getDirectMessageInfo, listMutedDirectMessageSenders, setDirectMessagePushMuted, setDirectMessageReaction } from '../services/db.js'
import { pushSupported } from '../services/fcm.js'
import { useUI } from '../context/UIContext.jsx'
import Avatar from '../components/Avatar.jsx'
import ChatMarkdown from '../components/ChatMarkdown.jsx'
import { parseChatMarkdown } from '../utils/chat-markdown.js'
import SEO from '../components/SEO.jsx'

const MAX_MESSAGE_LENGTH = 500
const QUICK_REACTIONS = ['👍', '❤️', '😂', '🔥']

function reactionSummary(reactions, uid) {
  const byUser = reactions && typeof reactions === 'object' ? reactions : {}
  const mine = Array.isArray(byUser[uid]) ? byUser[uid] : []
  return QUICK_REACTIONS.map((emoji) => ({
    emoji,
    count: Object.values(byUser).reduce((total, values) => total + (Array.isArray(values) && values.includes(emoji) ? 1 : 0), 0),
    mine: mine.includes(emoji),
  })).filter((item) => item.count > 0)
}

function formatTime(value) {
  const date = new Date(value)
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h12' }).format(date)
    : ''
}

function formatExactTime(value) {
  const date = new Date(value)
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h12' }).format(date)
    : ''
}

function formatListTime(value) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const today = new Date()
  if (date.toDateString() === today.toDateString()) return formatTime(value)
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date)
}

function dayKey(value) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return 'unknown'
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}

function formatDayLabel(value) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return 'Earlier'
  const today = new Date()
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return 'Today'
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric' }).format(date)
}

function hasRichPreview(text) {
  return parseChatMarkdown(text).some((block) => block.type !== 'paragraph'
    || block.lines?.some((line) => line.some((token) => token.type !== 'text')))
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
  const [messageMenuId, setMessageMenuId] = useState(null)
  const [messageMenuFlipDown, setMessageMenuFlipDown] = useState(false)
  const [showScrollBottom, setShowScrollBottom] = useState(false)
  const [swipingMessageId, setSwipingMessageId] = useState(null)
  const [replyingTo, setReplyingTo] = useState(null)
  const [messageInfo, setMessageInfo] = useState(null)
  const [composerSelection, setComposerSelection] = useState(null)
  const threadRef = useRef(null)
  const feedRef = useRef(null)
  const inputRef = useRef(null)
  const openingRequestRef = useRef(0)
  const typingTimerRef = useRef(null)
  const typingActiveRef = useRef(false)
  const typingChatRef = useRef(null)
  const longPressTimerRef = useRef(null)
  const pointerGestureRef = useRef(null)
  const selectionFrameRef = useRef(null)
  const pendingComposerSelectionRef = useRef(null)
  const infoRequestRef = useRef(0)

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

  const commitDraftSelection = useCallback((value, start, end = start) => {
    pendingComposerSelectionRef.current = { value, start, end }
    handleDraftChange(value)
  }, [handleDraftChange])

  const updateComposerSelection = useCallback(() => {
    if (selectionFrameRef.current) cancelAnimationFrame(selectionFrameRef.current)
    selectionFrameRef.current = requestAnimationFrame(() => {
      const input = inputRef.current
      if (!input) { setComposerSelection(null); return }
      const start = input.selectionStart || 0
      const end = input.selectionEnd || 0
      setComposerSelection(end > start ? { start, end } : null)
    })
  }, [])

  useLayoutEffect(() => {
    const pending = pendingComposerSelectionRef.current
    if (!pending || pending.value !== draft) return
    pendingComposerSelectionRef.current = null
    const input = inputRef.current
    if (!input) return
    input.focus()
    input.setSelectionRange(pending.start, pending.end)
    updateComposerSelection()
  }, [draft, updateComposerSelection])

  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    const maxHeight = window.innerWidth <= 620 ? 176 : 220
    input.style.height = 'auto'
    const height = Math.min(Math.max(input.scrollHeight, 46), maxHeight)
    input.style.height = `${height}px`
    input.style.overflowY = input.scrollHeight > maxHeight ? 'auto' : 'hidden'
  }, [draft, replyingTo])

  useEffect(() => () => {
    if (selectionFrameRef.current) cancelAnimationFrame(selectionFrameRef.current)
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current)
  }, [])

  const applyFormat = useCallback((kind) => {
    const input = inputRef.current
    const value = draft
    const start = input?.selectionStart ?? value.length
    const end = input?.selectionEnd ?? value.length
    const selected = value.slice(start, end)
    const wrappers = {
      bold: ['*', '*'], italic: ['_', '_'], strike: ['~', '~'], inlineCode: ['`', '`'],
      codeBlock: ['```\n', '\n```'],
    }
    let nextValue = value
    let nextStart = start
    let nextEnd = end

    if (kind === 'quote' || kind === 'bullet' || kind === 'numbered') {
      const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1
      const searchFrom = end > start ? end : start
      const foundLineEnd = value.indexOf('\n', searchFrom)
      const lineEnd = foundLineEnd < 0 ? value.length : foundLineEnd
      const block = value.slice(lineStart, lineEnd)
      const lines = block.split('\n')
      const alreadyFormatted = kind === 'quote'
        ? lines.every((line) => /^\s*>\s?/u.test(line))
        : kind === 'bullet'
          ? lines.every((line) => /^\s*(?:[-*])\s+/u.test(line))
          : lines.every((line) => /^\s*\d+\.\s+/u.test(line))
      const changed = lines.map((line, index) => {
        if (alreadyFormatted) return line.replace(kind === 'quote' ? /^(\s*)>\s?/u : kind === 'bullet' ? /^(\s*)(?:[-*])\s+/u : /^(\s*)\d+\.\s+/u, '$1')
        if (kind === 'quote') return `${line.match(/^\s*/u)?.[0] || ''}> ${line.trimStart()}`
        if (kind === 'bullet') return `${line.match(/^\s*/u)?.[0] || ''}- ${line.trimStart()}`
        return `${line.match(/^\s*/u)?.[0] || ''}${index + 1}. ${line.trimStart()}`
      }).join('\n')
      nextValue = value.slice(0, lineStart) + changed + value.slice(lineEnd)
      nextStart = lineStart
      nextEnd = lineStart + changed.length
    } else {
      const [before, after] = wrappers[kind] || ['', '']
      if (before) {
        nextValue = value.slice(0, start) + before + selected + after + value.slice(end)
        nextStart = start + before.length
        nextEnd = nextStart + selected.length
      }
    }

    if (nextValue.length > MAX_MESSAGE_LENGTH) {
      toast(`Formatting must stay within ${MAX_MESSAGE_LENGTH} characters.`, 'info')
      return
    }
    commitDraftSelection(nextValue, nextStart, nextEnd)
  }, [draft, commitDraftSelection, toast])

  const handleMarkdownTrigger = useCallback((event, input) => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return false
    const value = input.value
    const start = input.selectionStart ?? value.length
    const end = input.selectionEnd ?? start

    // Typing a space after a freshly paired leading asterisk turns it into a
    // normal Markdown bullet, while a leading asterisk followed by text stays
    // an inline-bold trigger.
    if (event.key === ' ') {
      const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1
      const left = value.slice(lineStart, start)
      const right = value.slice(start)
      if (start === end && /^\s*\*$/u.test(left) && right.startsWith('*')
        && (right.length === 1 || right[1] === '\n')) {
        event.preventDefault()
        const next = value.slice(0, start) + ' ' + value.slice(start + 1)
        if (next.length > MAX_MESSAGE_LENGTH) return true
        commitDraftSelection(next, start + 1)
        return true
      }
      return false
    }

    const kindByDelimiter = { '*': 'bold', '_': 'italic', '~': 'strike', '`': 'inlineCode' }
    const kind = kindByDelimiter[event.key]
    if (!kind) return false
    if (start !== end) {
      event.preventDefault()
      applyFormat(kind)
      return true
    }

    let precedingSlashes = 0
    for (let index = start - 1; index >= 0 && value[index] === '\\'; index -= 1) precedingSlashes += 1
    if (precedingSlashes % 2) return false // Backslash-escaped delimiters stay literal.

    // A second press over the generated closing delimiter moves the caret
    // across it instead of creating an unnecessary nested pair.
    if (value[start] === event.key) {
      event.preventDefault()
      input.setSelectionRange(start + 1, start + 1)
      updateComposerSelection()
      return true
    }

    // Three opening backticks at the start of a line create an empty fenced
    // block and leave the caret on its code line. One backtick elsewhere makes
    // an inline-code pair.
    const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1
    const linePrefix = value.slice(lineStart, start)
    const lineSuffix = value.slice(start)
    if (event.key === '`' && linePrefix === '``' && (lineSuffix === '' || lineSuffix.startsWith('\n'))) {
      event.preventDefault()
      const insertion = '`\n\n```'
      const next = value.slice(0, start) + insertion + value.slice(start)
      if (next.length > MAX_MESSAGE_LENGTH) return true
      commitDraftSelection(next, start + 2)
      return true
    }

    if (value.length + 2 > MAX_MESSAGE_LENGTH) return false
    event.preventDefault()
    const next = value.slice(0, start) + event.key + event.key + value.slice(end)
    commitDraftSelection(next, start + 1)
    return true
  }, [applyFormat, commitDraftSelection, updateComposerSelection])

  const continueMarkdownLine = useCallback((event, input) => {
    if (event.key !== 'Enter' || event.shiftKey) return false
    const start = input.selectionStart || 0
    const end = input.selectionEnd || start
    const lineStart = draft.lastIndexOf('\n', Math.max(0, start - 1)) + 1
    const newlineAt = draft.indexOf('\n', start)
    const lineEnd = newlineAt < 0 ? draft.length : newlineAt
    const line = draft.slice(lineStart, lineEnd)
    const blankPrefix = line.match(/^(\s*)(?:[-*]\s*|\d+\.\s*|>\s*)$/u)
    if (blankPrefix) {
      event.preventDefault()
      const next = draft.slice(0, lineStart) + draft.slice(lineEnd)
      commitDraftSelection(next, lineStart)
      return true
    }
    let prefix = null
    const bullet = line.match(/^(\s*)([-*])\s+(.+)$/u)
    const numbered = line.match(/^(\s*)(\d+)\.\s+(.+)$/u)
    const quote = line.match(/^(\s*)>\s?(.+)$/u)
    if (bullet) prefix = `${bullet[1]}${bullet[2]} `
    else if (numbered) prefix = `${numbered[1]}${Number(numbered[2]) + 1}. `
    else if (quote) prefix = `${quote[1]}> `
    if (!prefix) return false
    event.preventDefault()
    const insertion = `\n${prefix}`
    const next = draft.slice(0, start) + insertion + draft.slice(end)
    const caret = start + insertion.length
    commitDraftSelection(next, caret)
    return true
  }, [draft, commitDraftSelection])

  const setReply = useCallback((message) => {
    setMessageMenuId(null)
    setReplyingTo({
      id: String(message.id),
      senderUid: String(message.senderUid || ''),
      senderName: String(message.senderName || 'player'),
      text: String(message.text || '').slice(0, MAX_MESSAGE_LENGTH),
    })
    requestAnimationFrame(() => inputRef.current?.focus())
  }, [])

  const openMessageInfo = useCallback((message) => {
    setMessageMenuId(null)
    const requestId = ++infoRequestRef.current
    setMessageInfo({ message, loading: true, info: null, error: '' })
    getDirectMessageInfo(selectedChat?.id, message.id).then((info) => {
      if (requestId === infoRequestRef.current) setMessageInfo({ message, loading: false, info, error: '' })
    }).catch((error) => {
      if (requestId === infoRequestRef.current) setMessageInfo({ message, loading: false, info: null, error: error?.userMessage || 'Message information could not be loaded.' })
    })
  }, [selectedChat?.id])

  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current)
    longPressTimerRef.current = null
  }, [])

  const beginMessagePointer = useCallback((event, message, own) => {
    if (event.pointerType === 'mouse') return
    clearLongPress()
    pointerGestureRef.current = { id: message.id, message, x: event.clientX, y: event.clientY, dragging: false }
    if (own) {
      longPressTimerRef.current = setTimeout(() => {
        if (pointerGestureRef.current?.id === message.id && !pointerGestureRef.current.dragging) setMessageMenuId(message.id)
      }, 520)
    }
  }, [clearLongPress])

  const moveMessagePointer = useCallback((event) => {
    const gesture = pointerGestureRef.current
    if (!gesture || (event.pointerId !== undefined && gesture.pointerId !== undefined && event.pointerId !== gesture.pointerId)) return
    const dx = event.clientX - gesture.x
    const dy = event.clientY - gesture.y
    if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      gesture.dragging = true
      clearLongPress()
      if (dx > 16) setSwipingMessageId(gesture.id)
    } else if (Math.abs(dy) > 12) clearLongPress()
  }, [clearLongPress])

  const endMessagePointer = useCallback((event) => {
    const gesture = pointerGestureRef.current
    if (!gesture) return
    const dx = event.clientX - gesture.x
    const dy = event.clientY - gesture.y
    clearLongPress()
    pointerGestureRef.current = null
    setSwipingMessageId(null)
    if (gesture.dragging && dx >= 68 && Math.abs(dy) < 70) setReply(gesture.message)
  }, [clearLongPress, setReply])

  useEffect(() => {
    setPeerTyping(false)
    return () => stopTyping()
  }, [selectedChat?.id, stopTyping])

  useEffect(() => {
    if (!messageMenuId && !messageInfo) return undefined
    const dismissOutside = (event) => {
      if (messageMenuId && event.target?.closest?.('.direct-message')?.dataset?.dmMessageId !== String(messageMenuId)) {
        setMessageMenuId(null)
      }
    }
    const dismissOnEscape = (event) => {
      if (event.key !== 'Escape') return
      setMessageMenuId(null)
      setMessageInfo(null)
    }
    document.addEventListener('pointerdown', dismissOutside)
    document.addEventListener('keydown', dismissOnEscape)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside)
      document.removeEventListener('keydown', dismissOnEscape)
    }
  }, [messageInfo, messageMenuId])

  const selectedFriend = friends.find((friend) => friend.uid === friendUid) || null

  useEffect(() => {
    if (!selectedFriend?.uid) return
    const timer = window.setTimeout(() => {
      const shell = threadRef.current || feedRef.current?.closest('.direct-thread')
      shell?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 80)
    return () => window.clearTimeout(timer)
  }, [selectedFriend?.uid])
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
    setMessageMenuId(null)
    setReplyingTo(null)
    setMessageInfo(null)
    setComposerSelection(null)
    infoRequestRef.current += 1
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
      const result = await sendDirectMessage(friendUid, text, { replyToId: replyingTo?.id || '' })
      setDraft('')
      setReplyingTo(null)
      setComposerSelection(null)
      if (result?.masked) toast('Profanity was masked before your message was sent.', 'info')
      inputRef.current?.focus()
    } catch (error) {
      setChatError(error?.userMessage || 'Your message could not be sent. Please try again.')
      toast(error?.userMessage || 'Your message could not be sent.', 'error')
    } finally {
      setSendBusy(false)
    }
  }, [draft, friendUid, profile?.banned, replyingTo?.id, sendBusy, toast, selectedChat?.id, stopTyping])

  const toggleReaction = useCallback(async (message, emoji) => {
    if (!selectedChat?.id || message.pending) return
    try {
      const reactions = await setDirectMessageReaction(selectedChat.id, message.id, emoji)
      setMessages((current) => current.map((item) => item.id === message.id ? { ...item, reactions } : item))
    } catch (error) {
      toast(error?.userMessage || 'The reaction could not be saved. Please retry.', 'error')
    }
  }, [selectedChat?.id, toast])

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
                  <div
                    className="direct-thread-feed"
                    ref={feedRef}
                    aria-live="polite"
                    aria-relevant="additions text"
                    onScroll={(event) => {
                      const el = event.currentTarget
                      setShowScrollBottom(el.scrollHeight - el.scrollTop - el.clientHeight > 120)
                    }}
                  >
                    {messagesLoading && messages.length === 0 && <div className="direct-thread-state"><span className="chat-spinner" /> Loading messages…</div>}
                    {!messagesLoading && !chatError && messages.length === 0 && (
                      <div className="direct-thread-state direct-first-message"><div className="direct-empty-icon"><MessageCircle size={25} /></div><strong>Say hi to @{selectedFriend.username}</strong><span>This is a private chat between friends. Keep it kind.</span></div>
                    )}
                    <div className="direct-system-pill" role="note">
                      <span className="direct-private-lock" aria-hidden="true">●</span>
                      Only you and @{selectedFriend.username} can see this chat · Messages expire after 15 days
                    </div>
                    {messages.map((message, index) => {
                      const own = message.senderUid === profile?.uid
                      const reactionItems = reactionSummary(message.reactions, profile?.uid)
                      const previous = messages[index - 1]
                      const showDate = !previous || dayKey(previous.createdAt) !== dayKey(message.createdAt)
                      const read = own && index <= readThroughIndex
                      const delivered = read || Number(message.deliveredAt) > 0
                      const TickIcon = read || delivered ? CheckCheck : Check
                      const tickLabel = read
                        ? `Read by @${selectedFriend.username}`
                        : delivered
                          ? `Delivered to @${selectedFriend.username}`
                          : 'Sent; waiting for the recipient app or service worker to acknowledge receipt'
                      const seen = own && index === lastSeenOutgoingIndex && read
                      return (
                        <Fragment key={message.id}>
                          {showDate && <div className="direct-date-separator"><span>{formatDayLabel(message.createdAt)}</span></div>}
                          <article
                            data-dm-message-id={message.id}
                            className={`direct-message${own ? ' own' : ''}${swipingMessageId === message.id ? ' swiping' : ''}`}
                            title={own ? 'Right-click or press and hold for Message info and Reply' : 'Right-click or swipe right to reply'}
                            onContextMenu={(event) => {
                              event.preventDefault()
                              clearLongPress()
                              const feedRect = feedRef.current?.getBoundingClientRect()
                              const msgRect = event.currentTarget.getBoundingClientRect()
                              setMessageMenuFlipDown(!!feedRect && (msgRect.top - feedRect.top) < 110)
                              setMessageMenuId(message.id)
                            }}
                            onPointerDown={(event) => beginMessagePointer(event, message, own)}
                            onPointerMove={moveMessagePointer}
                            onPointerUp={endMessagePointer}
                            onPointerCancel={() => {
                              clearLongPress()
                              pointerGestureRef.current = null
                              setSwipingMessageId(null)
                            }}
                          >
                            {!own && <Avatar name={message.senderName} color={message.avatarColor} size={30} role={selectedFriend?.role} />}
                            <div className="direct-message-body">
                              <div className="direct-message-meta">
                                <strong>{own ? 'You' : `@${message.senderName}`}</strong>
                                {own && message.pending && <small className="direct-message-pending">Saving…</small>}
                                <time dateTime={new Date(message.createdAt).toISOString()}>{formatTime(message.createdAt)}</time>
                                {own && <span className={`direct-message-ticks${read ? ' read' : delivered ? ' delivered' : ' sent'}`} aria-label={tickLabel} title={tickLabel}><TickIcon size={15} strokeWidth={2.5} /></span>}
                              </div>
                              {message.replyTo && (
                                <button
                                  type="button"
                                  className="direct-reply-quote"
                                  aria-label={`Jump to reply target from ${message.replyTo.senderName === profile?.username ? 'you' : `@${message.replyTo.senderName}`}`}
                                  onClick={() => {
                                    const target = [...(feedRef.current?.querySelectorAll('[data-dm-message-id]') || [])]
                                      .find((item) => item.dataset.dmMessageId === String(message.replyTo.id))
                                    target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                                    target?.classList.add('direct-message-highlight')
                                    if (target) setTimeout(() => target.classList.remove('direct-message-highlight'), 1000)
                                  }}
                                >
                                  <strong>{message.replyTo.senderUid === profile?.uid ? 'You' : `@${message.replyTo.senderName}`}</strong>
                                  <span>{message.replyTo.text || 'Message'}</span>
                                </button>
                              )}
                              <div className="direct-message-bubble"><ChatMarkdown text={message.text} /></div>
                              {reactionItems.length > 0 && (
                                <div className="direct-message-reactions" aria-label="Message reactions">
                                  {reactionItems.map(({ emoji, count, mine }) => (
                                    <button
                                      key={emoji}
                                      type="button"
                                      className={`direct-reaction-pill${mine ? ' active' : ''}`}
                                      onClick={() => void toggleReaction(message, emoji)}
                                      disabled={message.pending}
                                      aria-pressed={mine}
                                      aria-label={`${mine ? 'Remove' : 'Add'} ${emoji} reaction${count > 1 ? `, ${count} total` : ''}`}
                                    >
                                      {emoji}{count > 1 && <small>{count}</small>}
                                    </button>
                                  ))}
                                </div>
                              )}
                              {seen && <small className="direct-message-seen" aria-label={`Seen by @${selectedFriend.username}`}>Seen</small>}
                              {messageMenuId === message.id && (
                                <div className={`direct-message-action-menu${messageMenuFlipDown ? ' flip-down' : ''}`} role="menu" aria-label={`Actions for message at ${formatTime(message.createdAt)}`}>
                                  <div className="direct-reaction-bar" role="group" aria-label="Quick reactions">
                                    {QUICK_REACTIONS.map((emoji) => {
                                      const selected = (message.reactions?.[profile?.uid] || []).includes(emoji)
                                      return (
                                        <button
                                          key={emoji}
                                          type="button"
                                          className="direct-reaction-btn"
                                          aria-label={`${selected ? 'Remove' : 'Add'} ${emoji} reaction`}
                                          aria-pressed={selected}
                                          disabled={message.pending}
                                          title={message.pending ? 'Available after the message is saved' : undefined}
                                          onClick={() => {
                                            void toggleReaction(message, emoji)
                                            setMessageMenuId(null)
                                          }}
                                        >
                                          {emoji}
                                        </button>
                                      )
                                    })}
                                  </div>
                                  {own && <button type="button" role="menuitem" onClick={() => openMessageInfo(message)}>Message info</button>}
                                  <button type="button" role="menuitem" onClick={() => setReply(message)}>Reply</button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      navigator.clipboard?.writeText(message.text || '')
                                        .then(() => toast('Message copied!', 'success', 2000))
                                        .catch(() => toast('Could not copy message.', 'error'))
                                      setMessageMenuId(null)
                                    }}
                                  >
                                    Copy
                                  </button>
                                </div>
                              )}
                            </div>
                          </article>
                        </Fragment>
                      )
                    })}
                  </div>
                  {showScrollBottom && (
                    <button
                      type="button"
                      className="dm-scroll-bottom"
                      aria-label="Scroll to latest message"
                      onClick={() => feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: 'smooth' })}
                    >
                      ↓
                    </button>
                  )}
                  {chatError && <div className="direct-form-error" role="alert"><span>{chatError}</span><button type="button" onClick={() => setRetryKey((key) => key + 1)}>Retry</button></div>}
                  {profile?.banned && <p className="direct-form-error" role="status">This account is restricted from sending messages.</p>}
                  <form className="direct-composer" onSubmit={send}>
                    {replyingTo && (
                      <div className="direct-composer-reply">
                        <span><strong>Replying to {replyingTo.senderUid === profile?.uid ? 'yourself' : `@${replyingTo.senderName}`}</strong><span>{replyingTo.text || 'Message'}</span></span>
                        <button type="button" onClick={() => setReplyingTo(null)} aria-label="Cancel reply"><X size={15} /></button>
                      </div>
                    )}
                    {composerSelection && (
                      <div className="direct-format-toolbar" role="toolbar" aria-label="Format selected message text">
                        {[
                          ['bold', 'B', 'Bold'], ['italic', 'I', 'Italic'], ['strike', 'S', 'Strikethrough'],
                          ['inlineCode', '`', 'Inline code'], ['codeBlock', '{ }', 'Code block'],
                          ['bullet', '•', 'Bulleted list'], ['numbered', '1.', 'Numbered list'], ['quote', '❝', 'Quote'],
                        ].map(([kind, label, title_]) => (
                          <button key={kind} type="button" title={title_} aria-label={title_}
                            onPointerDown={(event) => event.preventDefault()}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => applyFormat(kind)}>{label}</button>
                        ))}
                      </div>
                    )}
                    {draft.trim() && hasRichPreview(draft) && (
                      <div className="direct-composer-preview" aria-label="Live message preview">
                        <span className="direct-composer-preview-label">Preview</span>
                        <ChatMarkdown text={draft} />
                      </div>
                    )}
                    <label className="sr-only" htmlFor="direct-message-input">Write a private message to @{selectedFriend.username}</label>
                    <div className="direct-composer-input-row">
                      <textarea
                        ref={inputRef}
                        id="direct-message-input"
                        value={draft}
                        maxLength={MAX_MESSAGE_LENGTH}
                        rows={1}
                        placeholder={`Message @${selectedFriend.username}…`}
                        disabled={!!profile?.banned}
                        onChange={(event) => {
                          handleDraftChange(event.target.value)
                          updateComposerSelection()
                        }}
                        onSelect={updateComposerSelection}
                        onPointerUp={updateComposerSelection}
                        onKeyUp={updateComposerSelection}
                        onBlur={() => stopTyping(selectedChat?.id)}
                        onKeyDown={(event) => {
                          if (handleMarkdownTrigger(event, event.currentTarget)) return
                          const modifier = event.metaKey || event.ctrlKey
                          if (modifier && !event.altKey) {
                            const key = event.key.toLowerCase()
                            const shortcut = key === 'b' ? 'bold'
                              : key === 'i' ? 'italic'
                                : key === 'e' ? 'inlineCode'
                                  : key === 'x' && event.shiftKey ? 'strike' : null
                            if (shortcut) {
                              event.preventDefault()
                              applyFormat(shortcut)
                              return
                            }
                          }
                          if (event.key === 'Enter' && !event.shiftKey) {
                            const isTouchDevice = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches
                            if (isTouchDevice) return
                            if (continueMarkdownLine(event, event.currentTarget)) return
                            event.preventDefault()
                            if (canSend) send(event)
                          }
                        }}
                      />
                      <button type="submit" className="btn btn-primary direct-send" disabled={!canSend} aria-label="Send private message"><Send size={17} /><span>{sendBusy ? 'Sending…' : 'Send'}</span></button>
                    </div>
                    <div className={`direct-composer-hint${remaining < 60 ? ' near-limit' : ''}`}>
                      <span>Enter to send · Shift+Enter for a new line · *bold* _italic_ ~strike~ `code`</span>
                      <span>{remaining}</span>
                    </div>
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
      {messageInfo && (
        <div className="direct-message-info-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) {
            infoRequestRef.current += 1
            setMessageInfo(null)
          }
        }}>
          <section className="direct-message-info-dialog" role="dialog" aria-modal="true" aria-labelledby="direct-message-info-title">
            <header>
              <div><span className="eyebrow">Recipient receipts</span><h2 id="direct-message-info-title">Message info</h2></div>
              <button type="button" className="icon-btn small" aria-label="Close message info" onClick={() => {
                infoRequestRef.current += 1
                setMessageInfo(null)
              }}><X size={16} /></button>
            </header>
            <div className="direct-message-info-preview"><ChatMarkdown text={messageInfo.message.text} /></div>
            {messageInfo.loading && <p className="direct-message-info-loading"><span className="chat-spinner" /> Checking recipient receipts…</p>}
            {messageInfo.error && <p className="direct-message-info-error" role="alert">{messageInfo.error}</p>}
            {messageInfo.info && (
              <dl className="direct-message-info-rows">
                <div><dt>Delivered</dt><dd>{Number(messageInfo.info.deliveredAt) > 0
                  ? formatExactTime(messageInfo.info.deliveredAt)
                  : messageInfo.info.pushEnabled === false ? 'Push isn’t On'
                    : messageInfo.info.pushEnabled === true ? '-' : 'Unavailable'}</dd></div>
                <div><dt>Read</dt><dd>{Number(messageInfo.info.readAt) > 0 ? formatExactTime(messageInfo.info.readAt) : '-'}</dd></div>
              </dl>
            )}
            <p className="direct-message-info-footnote">Times and push status are checked by the chat server when this panel opens.</p>
          </section>
        </div>
      )}
    </div>
  )
}
