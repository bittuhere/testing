// Arcade Hub — /arc  (wallet: balance, earn by watching ads, spend on revives)
import { useEffect, useState } from 'react'
import { useArc } from '../context/ArcContext.jsx'
import { useUI } from '../context/UIContext.jsx'
import CONFIG from '../config.js'
import { initH5Ads, showRewardedAd, h5AdsActive } from '../services/h5ads.js'
import SEO from '../components/SEO.jsx'
import { sfx } from '../services/sfx.js'
import { Coins, Play, Loader2, Sparkles, Heart, Info, Gamepad2, Zap } from 'lucide-react'

export default function Wallet() {
  const { coins, grantFromAd, refresh } = useArc()
  const { toast } = useUI()
  const [watching, setWatching] = useState(false)

  useEffect(() => { refresh() }, [refresh])
  useEffect(() => { if (h5AdsActive()) initH5Ads() }, [])

  const grantAdReward = async () => {
    const out = await grantFromAd()
    if (out?.ok) { toast('+5 ArcCoins — cha-ching!', 'success'); sfx.coin() }
    else if (out?.error === 'cooldown') toast(`Slow down — wait ${out.waitSeconds}s between ads.`, 'info')
    else if (out?.error === 'daily-cap') toast('Daily ad limit reached — come back tomorrow!', 'info')
    else toast('Ad reward could not be credited. Try again.', 'error')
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

  if (!CONFIG.ads?.h5Ads) {
    // H5_ADS is OFF (or unset) — the ArcCoins economy is hidden from players.
    return (
      <div className="page container arc-page">
        <SEO title="ArcCoins" description="ArcCoins — the Arcade Hub currency. Coming soon." path="arc" />
        <div className="page-head">
          <div>
            <span className="eyebrow">Arcade Hub</span>
            <h1 className="page-title">Arc<span className="hl">Coins</span></h1>
            <p className="page-sub">A little something is brewing in the vault.</p>
          </div>
        </div>
        <div className="arc-note arc-note-soft" style={{ maxWidth: 520 }}>
          <Gamepad2 size={15} /> ArcCoins are coming soon — watch tiny ads, stack coins, and revive mid-run when the pixels turn against you.
        </div>
      </div>
    )
  }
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
            {watching ? <><Loader2 size={19} className="spin" /> Watching…</> : <><Play size={19} /> Watch ad · +5 <Coins size={17} /></>}
          </button>
          <p className="arc-fineprint">One ad = 5 ArcCoins · max 40 ads per day · 30s cooldown between ads</p>
          {watching && <p className="arc-watching-hint"><Zap size={13} /> Ad playing — your coins land when it finishes.</p>}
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
