// Arcade Hub — /fix-account
// Repair tool for old accounts whose password was never created (Google-only or
// pre-password builds): "log in crashes because there is nothing to check a password against."
// The server diagnoses the account; if it has no password provider, we email a
// set-password link — completing it repairs the account permanently.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import CONFIG from '../config.js'
import SEO from '../components/SEO.jsx'
import { validateEmail } from '../utils/validation.js'
import { resolveSiteBaseUrl } from '../utils/site-base-url.js'
import { sfx } from '../services/sfx.js'
import {
  Wrench, MailQuestion, CheckCircle2, Loader2, AlertTriangle, ArrowRight, ShieldCheck, LogIn, Sparkles,
} from 'lucide-react'

const clientBaseUrl = () => resolveSiteBaseUrl(import.meta.env.BASE_URL, window.location.href).href

const post = async (path, body) => {
  const res = await fetch(`${CONFIG.socketUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return res.json().catch(() => ({ ok: false, error: 'bad-response' }))
}

export default function FixAccount() {
  const [email, setEmail] = useState('')
  const [stage, setStage] = useState('idle') // idle | analyzing | analyzed | repairing | repaired
  const [diag, setDiag] = useState(null)
  const [notice, setNotice] = useState(null) // {tone:'error'|'info', message}

  const analyze = async (e) => {
    e?.preventDefault?.()
    setNotice(null)
    const v = validateEmail(email)
    if (!v.ok) { setNotice({ tone: 'error', message: v.error }); return }
    setStage('analyzing')
    try {
      const out = await post('/auth/analyze', { email: v.value })
      if (out?.ok) { setDiag(out); setStage('analyzed') }
      else { setNotice({ tone: 'error', message: out?.error || 'Could not reach the account service. Try again shortly.' }); setStage('idle') }
    } catch {
      setNotice({ tone: 'error', message: 'Could not reach the account service — check your connection.' })
      setStage('idle')
    }
  }

  const repair = async () => {
    setNotice(null)
    setStage('repairing')
    try {
      const out = await post('/auth/repair', { email: email.trim().toLowerCase(), baseUrl: clientBaseUrl() })
      if (out?.ok) {
        setStage('repaired')
        sfx.coin()
      } else if (out?.error === 'already-password') {
        setNotice({ tone: 'info', message: out.message })
        setStage('analyzed')
      } else if (out?.error === 'no-account') {
        setNotice({ tone: 'info', message: out.message })
        setStage('analyzed')
      } else {
        setNotice({ tone: 'error', message: out?.message || 'The repair email could not be sent. Try again shortly.' })
        setStage('analyzed')
      }
    } catch {
      setNotice({ tone: 'error', message: 'The repair service is unreachable — try again shortly.' })
      setStage('analyzed')
    }
  }

  return (
    <div className="fix-account-page">
      <SEO title="Fix your account" description="Repair an old Arcade Hub account whose password was never created — we email you a secure set-password link." path="fix-account" />
      <div className="fix-account-card">
        <span className="eyebrow">Account repair bay</span>
        <h1 className="fix-account-title"><Wrench size={26} strokeWidth={2.2} /> Fix my <span className="hl">old account</span></h1>
        <p className="fix-account-sub">
          Signed up long ago and the login crashes? Chances are your account exists but was never given a password.
          Type the email you used and we&apos;ll check — then send you a one-tap repair link that sets your first password.
        </p>

        {stage !== 'repaired' && (
          <form onSubmit={analyze} className="fix-account-form" noValidate>
            <label className="field-label" htmlFor="fix-email">The email you signed up with</label>
            <input id="fix-email" className="field-input" type="email" placeholder="you@example.com" value={email} onChange={(e) => { setEmail(e.target.value); setStage('idle'); setDiag(null) }} autoComplete="email" autoFocus />
            <div className="fix-account-actions">
              <button type="submit" className="btn btn-primary btn-lg" disabled={stage === 'analyzing' || !email.trim()}>
                {stage === 'analyzing' ? <><Loader2 size={17} className="spin" /> Inspecting…</> : <><MailQuestion size={17} /> Scan my account</>}
              </button>
            </div>
          </form>
        )}

        {notice && <p className={`form-status ${notice.tone === 'error' ? 'error' : 'success'}`} role="status">{notice.message}</p>}

        {diag && stage !== 'repaired' && (
          <div className="fix-account-diag" aria-live="polite">
            {!diag.exists && (
              <div className="diag-row diag-miss">
                <AlertTriangle size={22} />
                <div><strong>No account found for that email.</strong><p>Check the spelling, or create a fresh account — it takes 30 seconds.</p></div>
              </div>
            )}
            {diag.exists && diag.hasPassword && (
              <div className="diag-row diag-ok">
                <ShieldCheck size={22} />
                <div><strong>Good news — a password already exists.</strong><p>Use the normal login, or &ldquo;Forgot password?&rdquo; on the login page to reset it.</p></div>
              </div>
            )}
            {diag.exists && !diag.hasPassword && (
              <div className="diag-row diag-fix">
                <Sparkles size={22} />
                <div>
                  <strong>Found it — this account has no password.</strong>
                  <p>Signed up with {diag.hasGoogle ? 'Google' : 'an old build'}. We&apos;ll email a secure link that sets your first password. Everything you earned stays yours.</p>
                  <button className="btn btn-primary btn-lg" style={{ marginTop: 12 }} onClick={repair} disabled={stage === 'repairing'}>
                    {stage === 'repairing' ? <><Loader2 size={17} className="spin" /> Sending repair link…</> : <><Wrench size={17} /> Email me the repair link <ArrowRight size={16} /></>}
                  </button>
                </div>
              </div>
            )}
            {diag.exists && !diag.emailVerified && (
              <p className="fix-account-note"><AlertTriangle size={13} /> Your email is also unverified — the repair link doubles as a verification.</p>
            )}
          </div>
        )}

        {stage === 'repaired' && (
          <div className="fix-account-done" aria-live="polite">
            <CheckCircle2 size={52} strokeWidth={1.6} />
            <h2>Repair link sent!</h2>
            <p>Open the email we just sent to <strong>{email.trim().toLowerCase()}</strong> and tap <em>Set my password</em>. The link lives for 1 hour and works once.</p>
            <ol className="fix-account-steps">
              <li>Open the email (check spam / promotions too)</li>
              <li>Tap the big yellow <strong>SET MY PASSWORD</strong> button</li>
              <li>Choose a password of 8+ characters</li>
              <li>Return here and log in — done</li>
            </ol>
            <Link className="btn btn-primary btn-lg btn-block" to="/login"><LogIn size={18} /> Go to login <ArrowRight size={17} /></Link>
          </div>
        )}

        <p className="fix-account-foot">This page never asks for your password. Arcade Hub staff will never ask for it either.</p>
      </div>
    </div>
  )
}
