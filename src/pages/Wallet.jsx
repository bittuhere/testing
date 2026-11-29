// Arcade Hub — /arc  (wallet: balance, earn by watching ads, spend on revives)
import { useEffect, useRef, useState } from 'react'
import { useArc } from '../context/ArcContext.jsx'
import { useUI } from '../context/UIContext.jsx'
import CONFIG from '../config.js'
import SEO from '../components/SEO.jsx'
import { sfx } from '../services/sfx.js'
import { Coins, Play, Loader2, Sparkles, Heart, Info, Gamepad2, Zap } from 'lucide-react'

export default function Wallet() {
  const { coins, grantFromAd, refresh } = useArc()
  const { toast } = useUI()
  const adCfg = CONFIG.adsterra?.reward
  const [watching, setWatching] = useState(false)
  const [secondsLeft, setSecondsLeft] = useState(0)
  const hostRef = useRef(null)

  useEffect(() => { refresh() }, [refresh])

  const startAd = () => {
    if (watching) return
    if (!adCfg?.script) {
      toast('The ad network is not connected yet — ask the operator to finish the Adsterra setup.', 'info')
      return
    }
    setWatching(true)
    setSecondsLeft(6)
  }

  // Inject the reward ad only AFTER the host becomes visible — Adsterra's
  // loader measures the container once at script execution; a display:none
  // host is 0px wide and the unit never renders.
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

  useEffect(() => {
    if (!watching || secondsLeft <= 0) return undefined
    const t = setInterval(() => setSecondsLeft((v) => v - 1), 1000)
    return () => clearInterval(t)
  }, [watching, secondsLeft])

  useEffect(() => {
    if (watching && secondsLeft === 0) {
      let cancelled = false
      grantFromAd().then((out) => {
        if (cancelled) return
        if (out?.ok) { toast('+5 ArcCoins — cha-ching!', 'success'); sfx.coin() }
        else if (out?.error === 'cooldown') toast(`Slow down, speedrunner — wait ${out.waitSeconds}s between ads.`, 'info')
        else if (out?.error === 'daily-cap') toast('Daily ad limit reached — come back tomorrow!', 'info')
        else toast('Ad reward could not be credited. Try again.', 'error')
        setWatching(false)
      })
      return () => { cancelled = true }
    }
    return undefined
  }, [watching, secondsLeft, grantFromAd, toast])

  return (
    <div className="page container arc-page">
      <SEO title="ArcCoins" description="ArcCoins — the Arcade Hub currency. Watch ads, stack coins, and revive mid-game when the pixels turn against you." path="arc" />
      <div className="page-head">
        <div>
          <span className="eyebrow">Your vault</span>
          <h1 className="page-title">Arc<span className="hl">Coins</span></h1>
          <p className="page-sub">The arcade&apos;s currency. Watch ads to earn, spend coins to revive when doom arrives.</p>
        </div>
      </div>

      <div className="arc-grid">
        <section className="arc-balance-card">
          <div className="arc-coin-orb" aria-hidden="true"><Coins size={56} strokeWidth={1.5} /></div>
          <div className="arc-balance-count">{coins}</div>
          <div className="arc-balance-label">ARCCOINS IN THE VAULT</div>
          <button className="btn btn-primary btn-lg arc-earn-btn" onClick={startAd} disabled={watching}>
            {watching ? <><Loader2 size={19} className="spin" /> Watching ad… {secondsLeft}s</> : <><Play size={19} /> Watch ad · +5 <Coins size={17} /></>}
          </button>
          <p className="arc-fineprint">One ad = 5 ArcCoins · max 40 ads per day · 30s cooldown between ads</p>
          {/* Reward ad renders here once the operator wires Adsterra (see README step 7) */}
          <div ref={hostRef} className={`arc-reward-host${watching ? ' live' : ''}`} aria-hidden={!watching} />
          {watching && <p className="arc-watching-hint"><Zap size={13} /> Keep this tab open — your coins land when the timer hits zero.</p>}
        </section>

        <section className="arc-rules-card">
          <h2><Sparkles size={18} /> How it works</h2>
          <ol className="arc-rules-list">
            <li><span className="arc-rule-num">01</span><div><strong>Watch an ad</strong><p>Every watched ad pays <b>+5 ArcCoins</b>, credited instantly to your vault.</p></div></li>
            <li><span className="arc-rule-num">02</span><div><strong>Die dramatically</strong><p>When a run ends you&apos;ll see the <em>Revive</em> option on the game-over screen.</p></div></li>
            <li><span className="arc-rule-num">03</span><div><strong>Spend to cheat death</strong><p>Revive costs <b>10</b>, then <b>15</b>, then <b>20</b> — +5 each revive within a 30-minute window.</p></div></li>
            <li><span className="arc-rule-num">04</span><div><strong>Pac-Man is special</strong><p>A revive there restores exactly <b>2 hearts</b> — spend them wisely.</p></div></li>
          </ol>
          <div className="arc-note"><Info size={15} /> No thanks is always available — it just waits 5 seconds and plays small. Your scores, your call.</div>
          <div className="arc-note arc-note-soft"><Gamepad2 size={15} /> Revives work in Flappy Bird, Snake, Dino Run and Pac-Man. Multiplayer games run on pure skill.</div>
          <div className="arc-note arc-note-soft"><Heart size={15} /> Coins are tied to your account — sign in on any device and your vault follows.</div>
        </section>
      </div>
    </div>
  )
}
