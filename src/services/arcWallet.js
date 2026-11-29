// Arcade Hub — ArcCoins wallet (client side)
// Coins are SERVER-AUTHORITATIVE (Render + Firebase Admin SDK at /arc/*).
// This module caches the balance for instant UI, mints through the server only,
// and mirrors the whole economy to localStorage for Local Demo Mode.
//
// Rules (fixed by the operator):
//   1 watched ad   = +5 ArcCoins
//   Revive cost    = 10 + 5 × revives (rolling 30-minute window, server enforced)
//   Pac-Man revive = 2 hearts only
import CONFIG, { isFirebaseConfigured } from '../config.js'
import { auth } from '../firebase.js'

const LS_KEY = 'ah.arc.local' // Local Demo Mode wallet: { coins, grants[], reviveWindow, reviveWindowStart }
const LS_BAL = 'ah.arc.coins' // last known server balance (instant paint, stale OK)
const REVIVE_WINDOW_MS = 30 * 60_000

export const adReward = CONFIG.arc?.adReward ?? 5
export const reviveBase = CONFIG.arc?.reviveBase ?? 10
export const reviveStep = CONFIG.arc?.reviveStep ?? 5
export const reviveCostFor = (reviveCount) => reviveBase + reviveCount * reviveStep

const now = () => Date.now()

function readLocalWallet() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || '{}')
    return { coins: 0, lastAdGrant: 0, grantDay: '', grantToday: 0, reviveWindow: 0, reviveWindowStart: 0, totalRevives: 0, ...raw }
  } catch {
    return { coins: 0, lastAdGrant: 0, grantDay: '', grantToday: 0, reviveWindow: 0, reviveWindowStart: 0, totalRevives: 0 }
  }
}
function writeLocalWallet(w) {
  localStorage.setItem(LS_KEY, JSON.stringify(w))
  localStorage.setItem(LS_BAL, String(w.coins))
  window.dispatchEvent(new Event('ah:arc'))
}

const cachedBalance = () => Number(localStorage.getItem(LS_BAL) || 0)

const bearer = async () => {
  const user = auth?.currentUser
  if (!user) return null
  return user.getIdToken()
}
const post = async (path, body, withAuth = true) => {
  const headers = { 'Content-Type': 'application/json' }
  if (withAuth) {
    const token = await bearer()
    if (!token) return { ok: false, error: 'Sign in to use ArcCoins.' }
    headers.Authorization = `Bearer ${token}`
  }
  const res = await fetch(`${CONFIG.socketUrl}${path}`, { method: 'POST', headers, body: JSON.stringify(body || {}) })
  return res.json().catch(() => ({ ok: false, error: 'Bad response from the server.' }))
}

/** Local Demo Mode — everything runs in this browser. */
const local = {
  async balance() { return { ok: true, coins: readLocalWallet().coins } },
  async grantAd() {
    const w = readLocalWallet()
    const t = now()
    const day = new Date(t).toISOString().slice(0, 10)
    const grantToday = w.grantDay === day ? w.grantToday : 0
    if (t - w.lastAdGrant < 30_000) return { ok: false, error: 'cooldown', waitSeconds: Math.ceil((30_000 - (t - w.lastAdGrant)) / 1000), coins: w.coins }
    if (grantToday >= (CONFIG.arc?.maxAdGrantsPerDay ?? 40)) return { ok: false, error: 'daily-cap', coins: w.coins }
    const next = { ...w, coins: w.coins + adReward, lastAdGrant: t, grantDay: day, grantToday: grantToday + 1 }
    writeLocalWallet(next)
    return { ok: true, gained: adReward, coins: next.coins }
  },
  async reviveSpend() {
    const w = readLocalWallet()
    const t = now()
    const inWindow = t - w.reviveWindowStart < REVIVE_WINDOW_MS
    const count = inWindow ? w.reviveWindow : 0
    const cost = reviveCostFor(count)
    if (w.coins < cost) return { ok: false, error: 'insufficient', need: cost, coins: w.coins, reviveCount: count }
    const next = { ...w, coins: w.coins - cost, reviveWindow: count + 1, reviveWindowStart: count === 0 ? t : w.reviveWindowStart, totalRevives: (w.totalRevives || 0) + 1 }
    writeLocalWallet(next)
    return { ok: true, cost, coins: next.coins, reviveCount: count + 1 }
  },
}

export async function fetchBalance() {
  if (!isFirebaseConfigured) return local.balance()
  try {
    const out = await post('/arc/balance')
    if (out?.ok) localStorage.setItem(LS_BAL, String(out.coins))
    return out
  } catch {
    return { ok: false, error: 'unreachable', coins: cachedBalance() }
  }
}

export async function grantAdReward() {
  const out = isFirebaseConfigured ? await post('/arc/grant-ad').catch(() => ({ ok: false, error: 'unreachable' })) : await local.grantAd()
  if (out?.ok) {
    localStorage.setItem(LS_BAL, String(out.coins))
    window.dispatchEvent(new Event('ah:arc'))
  }
  return out
}

export async function spendRevive() {
  const out = isFirebaseConfigured ? await post('/arc/revive-spend').catch(() => ({ ok: false, error: 'unreachable' })) : await local.reviveSpend()
  if (out?.ok) {
    localStorage.setItem(LS_BAL, String(out.coins))
    window.dispatchEvent(new Event('ah:arc'))
  }
  return out
}

export function cachedCoins() { return cachedBalance() }
