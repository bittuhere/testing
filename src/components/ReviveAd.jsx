// Arcade Hub — Revive panel shown on the game-over overlay.
// Rules: reviving spends ArcCoins (10 → 15 → 20… per 30-min window, server-enforced).
// "No thanks" is ALWAYS present but locked for the first 5 seconds and styled
// smaller than the Watch-Ad button. Clicking it reveals the normal game-over actions.
import { useEffect, useState } from 'react'
import { useArc } from '../context/ArcContext.jsx'
import { useUI } from '../context/UIContext.jsx'
import { reviveCostFor, adReward } from '../services/arcWallet.js'
import CONFIG from '../config.js'
import { initH5Ads, showRewardedAd, h5AdsActive } from '../services/h5ads.js'
import { sfx } from '../services/sfx.js'
import { Coins, Play, Heart, Loader2, Zap, Ghost, X } from 'lucide-react'

const DECLINE_LOCK_SECONDS = 5

export default function ReviveAd({ gameName, reviveIndex = 0, onRevive, onDecline, isPacMan = false }) {
  const { coins, grantFromAd, spendForRevive } = useArc()
  const { toast } = useUI()
  const [watching, setWatching] = useState(false)
  const [lockLeft, setLockLeft] = useState(DECLINE_LOCK_SECONDS)
  const [busy, setBusy] = useState(false)

  const cost = reviveCostFor(reviveIndex)
  const canAfford = coins >= cost

  const adsActive = h5AdsActive() // AdSense H5 Games Ads live (VITE_H5_ADS=ON + client)
  useEffect(() => { if (adsActive) initH5Ads() }, [adsActive])

  // "No thanks" lock ticker
  useEffect(() => {
    if (lockLeft <= 0) return undefined
    const t = setInterval(() => setLockLeft((v) => Math.max(0, v - 1)), 1000)
    return () => clearInterval(t)
  }, [lockLeft])

  const grantAdReward = async () => {
    const out = await grantFromAd()
    if (out?.ok) { toast(`+${adReward} ArcCoins`, 'success'); sfx.coin() }
    else if (out?.error === 'cooldown') toast(`Ad cooldown — wait ${out.waitSeconds}s.`, 'info')
    else if (out?.error === 'daily-cap') toast('Daily ad limit reached — come back tomorrow.', 'info')
    else toast('Ad reward could not be credited.', 'error')
  }

  const startAd = async () => {
    if (watching) return
    if (typeof window === 'undefined' || typeof window.adBreak !== 'function') {
      if (!CONFIG.ads?.adsenseClient) {
        toast('Rewarded ads are not connected yet — the operator still owes an AdSense approval.', 'info')
        return
      }
      initH5Ads()
      toast('Rewarded ad service is warming up — tap again in a few seconds.', 'info')
      return
    }
    setWatching(true)
    const result = await showRewardedAd('arc_coin_reward')
    setWatching(false)
    if (result === 'viewed') await grantAdReward()
    else if (result === 'dismissed') toast('Watch the full ad to earn ArcCoins.', 'info')
    else toast('No rewarded ad available right now — try again later.', 'info')
  }

  const revive = async () => {
    if (busy) return
    setBusy(true)
    const out = await spendForRevive()
    setBusy(false)
    if (out?.ok) {
      sfx.coin()
      toast(`Revived for ${out.cost} ArcCoins!`, 'success')
      onRevive?.(out)
    } else if (out?.error === 'insufficient') {
      toast(`Need ${out.need} ArcCoins — you have ${out.coins}. Watch another ad!`, 'info')
    } else {
      toast('Revive failed — try again in a moment.', 'error')
    }
  }

  return (
    <div className="revive-panel" role="group" aria-label="Revive options">
      <div className="revive-head">
        <Ghost size={22} aria-hidden="true" />
        <div>
          <strong>One more run?</strong>
          <span>{gameName} can continue right here — for ArcCoins.</span>
        </div>
      </div>

      <div className="revive-balance"><Coins size={17} /> <b>{coins}</b> ArcCoins</div>

      {watching && <p className="revive-ad-hint"><Zap size={13} /> Ad playing — your coins land when it finishes.</p>}

      <div className="revive-actions">
        <button type="button" className="btn btn-secondary revive-watch-btn" onClick={startAd} disabled={watching}>
          {watching ? <><Loader2 size={18} className="spin" /> Watching…</> : <><Play size={19} /> Watch ad · +{adReward} <Coins size={17} /></>}
        </button>

        <button type="button" className="btn btn-primary revive-confirm-btn" onClick={revive} disabled={busy || !canAfford || watching} title={canAfford ? `Revive for ${cost} ArcCoins` : `You need ${cost} ArcCoins — watch an ad first`}>
          {busy ? <Loader2 size={19} className="spin" /> : <Heart size={19} />}
          Revive · {cost} <Coins size={17} />
          {isPacMan && <span className="revive-pacman-note">restores 2 hearts</span>}
        </button>
      </div>
      {!canAfford && <p className="revive-cant">Not enough coins — watch {Math.ceil((cost - coins) / adReward)} more ad{Math.ceil((cost - coins) / adReward) === 1 ? '' : 's'} to revive.</p>}
      <p className="revive-scaling-note">Costs climb by +5 each revive (10 → 15 → 20…) — window resets after 30 idle minutes.</p>

      {/* No thanks — locked for 5s, deliberately small */}
      <button type="button" className="revive-decline" onClick={onDecline} disabled={lockLeft > 0} aria-label={lockLeft > 0 ? `No thanks available in ${lockLeft} seconds` : 'No thanks — show game over screen'}>
        {lockLeft > 0 ? <>No thanks <span className="revive-lock">{lockLeft}s</span></> : <><X size={12} /> No thanks</>}
      </button>
    </div>
  )
}
