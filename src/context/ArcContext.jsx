// Arcade Hub — ArcCoins context. Single source of truth for the coin balance
// across navbar chip, wallet page and the game-over revive panel.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useAuth } from './AuthContext.jsx'
import { fetchBalance, grantAdReward, spendRevive, cachedCoins } from '../services/arcWallet.js'

const ArcContext = createContext(null)

export function ArcProvider({ children }) {
  const { profile, authReady } = useAuth()
  const [coins, setCoins] = useState(() => cachedCoins())

  const refresh = useCallback(async () => {
    const out = await fetchBalance()
    if (out?.ok) setCoins(out.coins)
    return out
  }, [])

  useEffect(() => {
    if (!authReady) return
    if (!profile) { setCoins(0); return }
    refresh()
    const onEvent = () => { fetchBalance().then((o) => o?.ok && setCoins(o.coins)).catch(() => {}) }
    window.addEventListener('ah:arc', onEvent)
    // Low-frequency background refresh keeps the chip honest without hammering the server
    const t = setInterval(() => { if (!document.hidden) refresh() }, 120_000)
    return () => { window.removeEventListener('ah:arc', onEvent); clearInterval(t) }
  }, [authReady, profile?.uid, refresh])

  const grantFromAd = useCallback(async () => {
    const out = await grantAdReward()
    if (out?.ok) setCoins(out.coins)
    return out
  }, [])

  const spendForRevive = useCallback(async () => {
    const out = await spendRevive()
    if (out?.ok) setCoins(out.coins)
    return out
  }, [])

  const value = useMemo(
    () => ({ coins, refresh, grantFromAd, spendForRevive }),
    [coins, refresh, grantFromAd, spendForRevive],
  )
  return <ArcContext.Provider value={value}>{children}</ArcContext.Provider>
}

export function useArc() {
  const ctx = useContext(ArcContext)
  if (!ctx) throw new Error('useArc must be used inside <ArcProvider>')
  return ctx
}
