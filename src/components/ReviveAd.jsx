// Arcade Hub — Revive panel shown on the game-over overlay.
// Rules: reviving spends ArcCoins (10 → 15 → 20… per 30-min window, server-enforced).
// "No thanks" is ALWAYS present but locked for the first 5 seconds and styled
// smaller than the Watch-Ad button. Clicking it reveals the normal game-over actions.
import { useEffect, useRef, useState } from 'react'
import { useArc } from '../context/ArcContext.jsx'
import { useUI } from '../context/UIContext.jsx'
import { reviveCostFor, adReward } from '../services/arcWallet.js'
import CONFIG from '../config.js'
import { sfx } from '../services/sfx.js'
import { Coins, Play, Heart, Loader2, Zap, Ghost, X } from 'lucide-react'

const AD_COUNTDOWN = 6
const DECLINE_LOCK_SECONDS = 5

export default function ReviveAd({ gameName, reviveIndex = 0, onRevive, onDecline, isPacMan = false }) {
  const { coins, grantFromAd, spendForRevive } = useArc()
  const { toast } = useUI()
  const adCfg = CONFIG.adsterra?.reward
  const [watching, setWatching] = useState(false)
  const [secondsLeft, setSecondsLeft] = useState(0)
  const [lockLeft, setLockLeft] = useState(DECLINE_LOCK_SECONDS)
  const [busy, setBusy] = useState(false)
  const hostRef = useRef(null)

  const cost = reviveCostFor(reviveIndex)
  const canAfford = coins >= cost

  // "No thanks" lock ticker
  useEffect(() => {
    if (lockLeft <= 0) return undefined
    const t = setInterval(() => setLockLeft((v) => Math.max(0, v - 1)), 1000)
    return () => clearInterval(t)
  }, [lockLeft])

  // Inject the reward ad only AFTER the host becomes visible.
  // Adsterra's loader measures the container once at script execution — a
  // display:none host is 0px wide and the unit never renders.
  useEffect(() => {
    if (!watching) return undefined
    const host = hostRef.current
    if (!host || host.dataset.injected === '1') return undefined
    host.dataset.injected = '1'
    const box = document.createElement('div')
    box.id = adCfg.containerId
    host.appendChild(box)
    const script = document.createElement('script')
    script.src = adCfg.script
    script.async = true
    host.appendChild(script)
    return undefined
  }, [watching, adCfg?.script, adCfg?.containerId])

  // Ad countdown ticker
  useEffect(() => {
    if (!watching || secondsLeft <= 0) return undefined
    const t = setInterval(() => setSecondsLeft((v) => v - 1), 1000)
    return () => clearInterval(t)
  }, [watching, secondsLeft])

  // Ad finished → credit coins
  useEffect(() => {
    if (watching && secondsLeft === 0) {
      let cancelled = false
      grantFromAd().then((out) => {
        if (cancelled) return
        if (out?.ok) { toast(`+${adReward} ArcCoins`, 'success'); sfx.coin() }
        else if (out?.error === 'cooldown') toast(`Ad cooldown — wait ${out.waitSeconds}s.`, 'info')
        else if (out?.error === 'daily-cap') toast('Daily ad limit reached — come back tomorrow.', 'info')
        else toast('Ad reward could not be credited.', 'error')
        setWatching(false)
      })
      return () => { cancelled = true }
    }
    return undefined
  }, [watching, secondsLeft, grantFromAd, toast])

  const startAd = () => {
    if (watching) return
    if (!adCfg?.script) {
      toast('Ads are not connected yet — the operator still owes us an Adsterra link.', 'info')
      return
    }
    setWatching(true)
    setSecondsLeft(AD_COUNTDOWN)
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

      {/* Reward ad surface */}
      <div ref={hostRef} className={`revive-ad-host${watching ? ' live' : ''}`} aria-hidden={!watching} />
      {watching && <p className="revive-ad-hint"><Zap size={13} /> Ad playing — reward lands in <b>{secondsLeft}s</b></p>}

      <div className="revive-actions">
        <button type="button" className="btn btn-secondary revive-watch-btn" onClick={startAd} disabled={watching}>
          {watching ? <><Loader2 size={18} className="spin" /> Watching… {secondsLeft}s</> : <><Play size={19} /> Watch ad · +{adReward} <Coins size={17} /></>}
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
