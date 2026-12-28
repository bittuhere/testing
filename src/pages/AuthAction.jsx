// Arcade Hub — /auth/action
// Destination of the self-hosted email action links (verify email / reset password).
// The oobCode arrives in the URL; Firebase Admin SDK generated the link, so no
// firebaseapp.com handler page is involved.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  applyActionCode, verifyPasswordResetCode, confirmPasswordReset, sendPasswordResetEmail,
  signInWithEmailAndPassword, signOut,
} from 'firebase/auth'
import { auth } from '../firebase.js'
import { isFirebaseConfigured } from '../config.js'
import CONFIG from '../config.js'
import SEO from '../components/SEO.jsx'
import { sfx } from '../services/sfx.js'
import { validateEmail } from '../utils/validation.js'
import { finishPasswordReset } from '../services/db.js'
import { resolveSiteBaseUrl } from '../utils/site-base-url.js'
import {
  BadgeCheck, KeyRound, Loader2, AlertTriangle, MailCheck, ArrowRight, ShieldCheck, Eye, EyeOff, Sparkles,
} from 'lucide-react'

const clientBaseUrl = () => resolveSiteBaseUrl(import.meta.env.BASE_URL, window.location.href).href

const friendlyAuthError = (err) => {
  const code = String(err?.code || '')
  if (code.includes('expired-action-code')) return { title: 'This link expired', body: 'Action links are single-use and time-boxed. Request a fresh one below — it takes ten seconds.' }
  if (code.includes('invalid-action-code') || code.includes('missing-action-code')) return { title: 'This link is not valid', body: 'It may have already been used, or a mail scanner opened it before you did. Request a fresh link below.' }
  if (code.includes('user-disabled')) return { title: 'This account is disabled', body: 'Contact the operator from the Contact page and we will sort it out.' }
  if (code.includes('user-not-found')) return { title: 'No account found', body: 'This link points at an account that no longer exists. You can sign up instead.' }
  if (code.includes('weak-password')) return { title: 'Password too weak', body: 'Use at least 8 characters with a mix of letters and numbers.' }
  return { title: 'Something went wrong', body: 'The link could not be processed right now. Request a fresh one below.' }
}

async function requestFreshLink(email, type) {
  try {
    const res = await fetch(`${CONFIG.socketUrl}/auth/send-link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, type, baseUrl: clientBaseUrl() }),
    })
    const data = await res.json().catch(() => null)
    if (data?.ok) return { ok: true }
    if (data?.error) return { ok: false, error: data.error }
    return { ok: false, error: 'The server refused the request. Try again shortly.' }
  } catch {
    // Server unreachable — fall back to Firebase's own reset mail (still delivers, less pretty)
    if (type === 'reset' && auth) {
      try { await sendPasswordResetEmail(auth, email); return { ok: true, fallback: true } } catch (err) { return { ok: false, error: err?.code || 'send-failed' } }
    }
    return { ok: false, error: 'unreachable' }
  }
}

function ResendPanel({ defaultEmail = '', type = 'verify' }) {
  const [email, setEmail] = useState(defaultEmail)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null) // {ok, message}
  const submit = async (e) => {
    e.preventDefault()
    const v = validateEmail(email)
    if (!v.ok) { setResult({ ok: false, message: v.error || 'Enter a valid email address.' }); return }
    setBusy(true)
    setResult(null)
    const out = await requestFreshLink(email.trim().toLowerCase(), type)
    setBusy(false)
    setResult(out.ok
      ? { ok: true, message: out.fallback ? 'Sent via Firebase (server relay offline) — check your inbox.' : 'Fresh link sent — check your inbox (and spam).' }
      : { ok: false, message: out.error === 'unreachable' ? 'Could not reach the mail service. Try again shortly.' : out.error })
    if (out.ok) sfx.coin()
  }
  return (
    <form className="auth-action-resend" onSubmit={submit}>
      <label className="field-label" htmlFor="resend-email">Email address</label>
      <div className="verify-code-row" style={{ letterSpacing: 0 }}>
        <input id="resend-email" className="field-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" required style={{ letterSpacing: 'normal', fontFamily: 'inherit', fontSize: '1rem', textAlign: 'left', padding: '0 14px' }} />
        <button type="submit" className="btn btn-secondary" disabled={busy}>{busy ? <Loader2 size={17} className="spin" /> : 'Resend'}</button>
      </div>
      {result && <p className={`form-status ${result.ok ? 'success' : 'error'}`} role="status">{result.message}</p>}
    </form>
  )
}

export default function AuthAction() {
  const [params] = useSearchParams()
  const mode = params.get('mode') || ''
  const oobCode = params.get('oobCode') || ''

  const [status, setStatus] = useState('loading') // loading | success | form | error
  const [errorInfo, setErrorInfo] = useState(null)
  const [accountEmail, setAccountEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [pwBusy, setPwBusy] = useState(false)
  const [pwError, setPwError] = useState('')
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncError, setSyncError] = useState('')
  const applied = useRef(false)

  useEffect(() => {
    if (!isFirebaseConfigured || applied.current) { if (!isFirebaseConfigured) setStatus('error'); setErrorInfo({ title: 'Firebase is not configured', body: 'This build has no Firebase project attached.' }); return undefined }
    if (!oobCode || (mode !== 'verifyEmail' && mode !== 'resetPassword' && mode !== 'recoverEmail')) {
      setStatus('error')
      setErrorInfo({ title: 'Incomplete action link', body: 'The URL is missing its security code. Open the exact link from your email.' })
      return undefined
    }
    applied.current = true
    if (mode === 'verifyEmail') {
      applyActionCode(auth, oobCode)
        .then(() => { setStatus('success'); sfx.coin() })
        .catch((err) => { setStatus('error'); setErrorInfo(friendlyAuthError(err)) })
      return undefined
    }
    if (mode === 'recoverEmail') {
      applyActionCode(auth, oobCode)
        .then(() => { setStatus('success'); sfx.coin() })
        .catch((err) => { setStatus('error'); setErrorInfo(friendlyAuthError(err)) })
      return undefined
    }
    // resetPassword — verify the code first, show the set-password form
    verifyPasswordResetCode(auth, oobCode)
      .then((email) => { setAccountEmail(email); setStatus('form') })
      .catch((err) => { setStatus('error'); setErrorInfo(friendlyAuthError(err)) })
    return undefined
  }, [mode, oobCode])

  const syncResetPasswordHash = async () => {
    if (!accountEmail || !password) throw new Error('The reset email or password is missing. Request a fresh reset link and try again.')
    if (auth.currentUser) await signOut(auth)
    await signInWithEmailAndPassword(auth, accountEmail, password)
    const result = await finishPasswordReset(password)
    if (!result?.synced) throw new Error('Firebase accepted the password, but Arcade Hub did not confirm the secure hash sync.')
    await signOut(auth).catch(() => {})
  }

  const submitNewPassword = async (e) => {
    e.preventDefault()
    setPwError('')
    setSyncError('')
    if (password.length < 8) { setPwError('Use at least 8 characters.'); return }
    setPwBusy(true)
    let resetAccepted = false
    try {
      await confirmPasswordReset(auth, oobCode, password)
      resetAccepted = true
      await syncResetPasswordHash()
      setStatus('success')
      setPassword('')
      sfx.coin()
    } catch (err) {
      if (resetAccepted) {
        setSyncError(err?.userMessage || 'Firebase accepted the new password, but the secure server-side sync failed. Retry the sync before signing in.')
        setStatus('sync-error')
      } else {
        setPwError(friendlyAuthError(err).body)
      }
    } finally {
      setPwBusy(false)
    }
  }

  const retryPasswordSync = async () => {
    setSyncBusy(true)
    setSyncError('')
    try {
      await syncResetPasswordHash()
      setStatus('success')
      setPassword('')
      sfx.coin()
    } catch (err) {
      setSyncError(err?.userMessage || 'Secure password sync is still unavailable. Retry when the Arcade Hub server is online.')
    } finally {
      setSyncBusy(false)
    }
  }

  const isVerify = mode === 'verifyEmail'
  const resendType = mode === 'verifyEmail' ? 'verify' : 'reset'

  return (
    <div className="auth-action-page">
      <SEO title={isVerify ? 'Verify your email' : 'Set a new password'} path="auth/action" />
      <div className="auth-action-card">
        <div className="auth-action-badge" aria-hidden="true">
          {status === 'success' ? <BadgeCheck size={54} strokeWidth={1.6} /> : isVerify ? <MailCheck size={54} strokeWidth={1.6} /> : <KeyRound size={54} strokeWidth={1.6} />}
        </div>

        {status === 'loading' && (
          <>
            <h1 className="auth-action-title">Securing your session…</h1>
            <p className="auth-action-sub"><Loader2 className="spin inline-spin" size={17} /> Verifying the link — one moment.</p>
          </>
        )}

        {status === 'success' && (
          <>
            <h1 className="auth-action-title">{isVerify ? 'Email verified!' : 'Password updated!'}</h1>
            <p className="auth-action-sub">
              {isVerify
                ? 'Your address is confirmed — your scores, friends and ArcCoins are locked to this account now.'
                : 'Your new password is live. Sign in with it right away — and if the account was Google-only, email sign-in now works too.'}
            </p>
            <Link className="btn btn-primary btn-lg btn-block" to="/login">{isVerify ? 'Go to login' : 'Sign in now'} <ArrowRight size={18} /></Link>
            <Link className="auth-action-ghost" to="/">Back to the arcade</Link>
          </>
        )}

        {status === 'sync-error' && (
          <>
            <div className="auth-action-error-icon"><AlertTriangle size={40} strokeWidth={1.6} /></div>
            <h1 className="auth-action-title">Password saved — sync pending</h1>
            <p className="auth-action-sub">Firebase accepted your new password, but Arcade Hub could not confirm the matching server-side SHA-256 digest. Keep this page open and retry the sync before signing in; your legacy SHA-1 record is not changed unless the server confirms the update.</p>
            {syncError && <p className="form-status error" role="alert">{syncError}</p>}
            <button type="button" className="btn btn-primary btn-lg btn-block" onClick={retryPasswordSync} disabled={syncBusy}>
              {syncBusy ? <><Loader2 size={18} className="spin" /> Syncing…</> : <><ShieldCheck size={18} /> Retry secure sync</>}
            </button>
            <Link className="auth-action-ghost" to="/contact">Need help? Contact the operator</Link>
          </>
        )}

        {status === 'form' && (
          <>
            <h1 className="auth-action-title">Choose a new password</h1>
            <p className="auth-action-sub">Setting a password for <strong>{accountEmail}</strong></p>
            <form onSubmit={submitNewPassword} noValidate>
              <label className="field-label" htmlFor="new-password">New password</label>
              <div className="password-wrap">
                <input id="new-password" className="field-input" type={showPw ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" autoFocus />
                <button type="button" className="password-toggle" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? 'Hide password' : 'Show password'}>
                  {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              {pwError && <p className="form-status error" role="alert">{pwError}</p>}
              <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={pwBusy} style={{ marginTop: 14 }}>
                {pwBusy ? <><Loader2 size={18} className="spin" /> Saving…</> : <><ShieldCheck size={18} /> Save new password</>}
              </button>
            </form>
            <p className="auth-footnote" style={{ marginTop: 14 }}><ShieldCheck size={13} /> 8+ characters. Your password travels over HTTPS to Firebase Auth and the trusted server; the server stores only a SHA-256 digest, never the plaintext.</p>
          </>
        )}

        {status === 'error' && (
          <>
            <div className="auth-action-error-icon"><AlertTriangle size={40} strokeWidth={1.6} /></div>
            <h1 className="auth-action-title">{errorInfo?.title || 'Something went wrong'}</h1>
            <p className="auth-action-sub">{errorInfo?.body}</p>
            <ResendPanel defaultEmail="" type={resendType} />
            <Link className="auth-action-ghost" to="/contact">Still stuck? Contact the operator</Link>
          </>
        )}

        <p className="auth-action-foot"><Sparkles size={12} /> Arcade Hub · one account, every cabinet</p>
      </div>
    </div>
  )
}
