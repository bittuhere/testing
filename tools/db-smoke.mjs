// Exercise the demo-mode (localStorage) data layer end-to-end in Node.
process.env.VITE_FIREBASE_API_KEY = 'YOUR_TEST_KEY'

const makeStorage = () => {
  const values = new Map()
  return {
    get length() { return values.size },
    key(index) { return [...values.keys()][index] ?? null },
    getItem(key) { return values.get(String(key)) ?? null },
    setItem(key, value) { values.set(String(key), String(value)) },
    removeItem(key) { values.delete(String(key)) },
    clear() { values.clear() },
  }
}
const g = globalThis
const windowTarget = new EventTarget()
g.window = windowTarget
g.localStorage = makeStorage()
g.sessionStorage = makeStorage()
g.dispatchEvent = () => {}
windowTarget.localStorage = g.localStorage
windowTarget.sessionStorage = g.sessionStorage
windowTarget.location = { origin: 'http://localhost', href: 'http://localhost/' }

const db = await import('../src/services/db.js')

const assert = (cond, msg) => { if (!cond) { console.error('FAIL:', msg); process.exit(1) } else console.log('ok:', msg) }
const errMsg = async (p) => { try { await p } catch (e) { return e.userMessage || e.message } return null }

// ── signup two users ──
const u1 = await db.signUpWithEmail({ username: 'anurag', email: 'anurag@example.com', password: 'hunter2' })
assert(u1.username === 'anurag', 'signup user 1')
assert(u1.role === 'member', 'legacy username alone does not grant operator privileges')
const u2 = await db.signUpWithEmail({ username: 'alice_01', email: 'alice@example.com', password: 'alicepw' })
assert(u2.username === 'alice_01', 'signup user 2')
assert((await errMsg(db.signUpWithEmail({ username: 'alice_01', email: 'other@example.com', password: 'xxxx' }))) !== null, 'duplicate username rejected')
// The local demo has no server-issued bootstrap secret. Seed a trusted role
// only inside this smoke harness so the unrelated admin regression cases run.
const demoProfiles = JSON.parse(localStorage.getItem('ah.local.users') || '{}')
demoProfiles[u1.uid].role = 'operator'
localStorage.setItem('ah.local.users', JSON.stringify(demoProfiles))

// ── sign-in / wrong password ──
await db.signOutUser()
const s1 = await db.signInWithIdentifier('ANURAG', 'hunter2')
assert(s1.username === 'anurag', 'case-insensitive sign-in')
assert((await errMsg(db.signInWithIdentifier('anurag', 'wrongpw'))) !== null, 'wrong password rejected')
await db.signOutUser()
const s1b = await db.signInWithIdentifier('anurag@example.com', 'hunter2')
assert(s1b.username === 'anurag', 'sign-in by email')

// ── leaderboard: ranked Pac-Man categories and accumulated run state ──
const campaignBoard = 'pacman-campaign-normal'
const campaignMeta = { mode: 'campaign', difficulty: 'normal', startStage: 1, revived: false, ranked: true, result: 'gameover', levelReached: 4 }
await db.submitScore(campaignBoard, 1234, campaignMeta)
const lb = await db.getLeaderboard(campaignBoard, 10)
assert(lb.length === 1 && lb[0].best === 1234 && lb[0].username === 'anurag', 'ranked Pac-Man category entry written')
const firstPacmanStat = await db.getMyGameStat(campaignBoard)
assert(firstPacmanStat.best === 1234 && firstPacmanStat.plays === 1, 'Pac-Man category stat loaded')
await db.submitScore(campaignBoard, 900, { ...campaignMeta, result: 'victory', levelReached: 5 })
const campaignStat = await db.getMyGameStat(campaignBoard)
assert(campaignStat.best === 1234 && campaignStat.plays === 2, 'lower subsequent run preserves the personal best and increments plays')
assert(campaignStat.maxLevelReached === 5 && campaignStat.campaignClears === 1, 'lower subsequent victory still accumulates achievement progress')
const endlessBoard = 'pacman-endless-hardcore'
await db.submitScore(endlessBoard, 3000, { mode: 'endless', difficulty: 'hardcore', startStage: 1, revived: false, ranked: true, result: 'gameover', levelReached: 7 })
const endlessStat = await db.getMyGameStat(endlessBoard)
assert(endlessStat.maxLevelReached === 7 && endlessStat.difficulty === 'hardcore', 'Endless stage and Hardcore category state persists')

// ── friends ──
await db.signOutUser()
await db.signInWithIdentifier('alice_01', 'alicepw')
await db.sendFriendRequest('anurag')
const reqs = await db.listFriendRequests()
assert(reqs.incoming.length === 1 || reqs.outgoing.length === 1, 'friend request visible')
await db.signOutUser()
await db.signInWithIdentifier('anurag', 'hunter2')
const reqs2 = await db.listFriendRequests()
assert(reqs2.incoming.length === 1, 'incoming request for anurag')
await db.respondFriendRequest(reqs2.incoming[0].id, true)
const friends = await db.listFriends()
assert(friends.length === 1 && friends[0].username === 'alice_01', 'friend accepted')

// ── direct-message read receipts ──
const localChat = await db.getOrCreateDirectChat(friends[0].uid)
const sentDirectMessage = await db.sendDirectMessage(friends[0].uid, 'Hello from the inbox')
let localThreadMessages = []
const stopThread = db.subscribeDirectMessages(localChat.id, (items) => { localThreadMessages = items })
assert(localThreadMessages.length === 1 && localThreadMessages[0].id === sentDirectMessage.id, 'local direct-message thread receives the sent message')
const localReaction = await db.setDirectMessageReaction(localChat.id, sentDirectMessage.id, '👍')
assert(JSON.stringify(localReaction[u1.uid]) === JSON.stringify(['👍']), 'local direct-message reaction is persisted for the signed-in player')
assert(JSON.stringify(localThreadMessages[0].reactions[u1.uid]) === JSON.stringify(['👍']), 'local thread subscribers receive reaction updates')
await db.setDirectMessageReaction(localChat.id, sentDirectMessage.id, '👍')
assert(!Object.hasOwn(localThreadMessages[0].reactions, u1.uid), 'clicking the same local reaction again removes it')
stopThread()
await db.signOutUser()
await db.signInWithIdentifier('alice_01', 'alicepw')
await db.markDirectChatRead(localChat.id, sentDirectMessage.id)
const reply = await db.sendDirectMessage(u1.uid, 'I saw your message')
assert(reply.id && reply.senderUid === friends[0].uid, 'friend can reply in the same local thread')
await db.signOutUser()
await db.signInWithIdentifier('anurag', 'hunter2')
let localChats = []
const stopChats = db.subscribeDirectChats(u1.uid, (items) => { localChats = items })
const receiptChat = localChats.find((chat) => chat.id === localChat.id)
assert(receiptChat?.readReceipts?.[friends[0].uid]?.messageId === sentDirectMessage.id, 'conversation list carries the friend seen receipt')
assert(receiptChat?.lastSenderUid === friends[0].uid && receiptChat.lastMessageId === reply.id, 'latest friend reply remains identifiable as unread')
stopChats()

// ── notifications ──
await db.sendPrivateNotification({ targetUids: [friends[0].uid], title: 'hi', body: 'hello alice', type: 'private' })
await db.markNotificationsRead('all')
const mineNotifs = await db.listMyNotifications(10)
assert(mineNotifs.private.length === 0, 'sender does not see private note targeted at friend (correct)')
await db.sendGameInvite({ targetUid: friends[0].uid, gameId: 'tictactoe', gameName: 'Tic Tac Toe', roomCode: 'ROOM42' })
const operatorHistory = await db.adminListNotifications({ limit: 20 })
assert(operatorHistory.items.every((note) => note.type !== 'invite'), 'admin history excludes game invites')
const privateHistoryItem = operatorHistory.items.find((note) => note.title === 'hi')
assert(privateHistoryItem, 'private operator history item is available for editing')
await db.adminUpdateNotificationContent(privateHistoryItem.id, { title: 'updated notice', body: 'updated private body' })
const updatedHistory = await db.adminListNotifications({ limit: 20 })
assert(updatedHistory.items.some((note) => note.title === 'updated notice' && note.body === 'updated private body'), 'local admin history saves notification content')
await db.signOutUser()
await db.signInWithIdentifier('alice_01', 'alicepw')
const aliceNotifs = await db.listMyNotifications(10)
assert(aliceNotifs.private.some((note) => note.type === 'private' && note.body === 'updated private body'), 'recipient sees the edited private notification')
assert(aliceNotifs.private.some((note) => note.type === 'invite'), 'recipient still receives the game invite outside the editable list')
await db.markNotificationsRead('all')
await db.signOutUser()
await db.signInWithIdentifier('anurag', 'hunter2')

// ── operator functions ──
const users = await db.adminListUsers({ search: '' })
assert(users.length === 2, 'admin list users')
const stats = await db.adminStats()
assert(stats.users === 2, 'admin stats')
const cleared = await errMsg(db.adminClearLeaderboard(campaignBoard)) // operator → should succeed (returns undefined)
assert(cleared === null || cleared === undefined, 'operator can clear a ranked Pac-Man board')
const lbAfter = await db.getLeaderboard(campaignBoard, 10)
assert(lbAfter.length === 0, 'ranked Pac-Man board cleared by operator')

// ── ban blocks scoring ──
await db.adminSetBanned(friends[0].uid, true)
await db.signOutUser()
await db.signInWithIdentifier('alice_01', 'alicepw')
const banErr = await errMsg(db.submitScore(campaignBoard, 99, campaignMeta))
assert(banErr && /banned/i.test(banErr), 'banned user cannot submit score')
await db.signOutUser()
await db.signInWithIdentifier('anurag', 'hunter2')
await db.adminSetBanned(friends[0].uid, false)

// A saved leaderboard role can lag behind a later admin promotion. The game-panel
// preview opts into the current-role hydration path and must display the live role.
const roleBoard = 'current-role-refresh-test'
await db.submitScore(roleBoard, 500)
const oldRoleSnapshot = await db.getLeaderboard(roleBoard, 5)
assert(oldRoleSnapshot[0]?.role === 'operator', 'role-refresh fixture retains its historical operator snapshot')
const changedProfiles = JSON.parse(localStorage.getItem('ah.local.users') || '{}')
changedProfiles[u1.uid].role = 'admin'
localStorage.setItem('ah.local.users', JSON.stringify(changedProfiles))
const refreshedRoleBoard = await db.getLeaderboard(roleBoard, 5, { includeCurrentRoles: true })
assert(refreshedRoleBoard[0]?.role === 'admin', 'current-role leaderboard hydration replaces the historical operator snapshot')

console.log('\nALL DATA-LAYER SMOKE TESTS PASSED')
process.exit(0)
