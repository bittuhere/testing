// Arcade Hub — outbound-email guard
// Two email paths exist in the app:
//   1) Firebase Auth emails (password reset, etc.) — quota is controlled by Firebase
//      and can't be read from the client; we can only react to error codes.
//   2) Verification codes via Google Apps Script — consumer Gmail quota is ~100/day;
//      when it's exhausted the script answers { ok:false, error: '...quota...' }.
// This module centralises cooldowns (persisted in localStorage) and error → message
// mapping so every "send email" surface behaves consistently and never silently
// burns the daily budget.

const KEY_PREFIX = 'ah.email-cd.'

/** Seconds remaining on a named cooldown (0 when clear). */
export function remainingCooldown(key) {
  try {
    const until = +(localStorage.getItem(KEY_PREFIX + key) || 0)
    return Math.max(0, Math.ceil((until - Date.now()) / 1000))
  } catch {
    return 0
  }
}

/** Arm a named cooldown for `seconds`. */
export function startCooldown(key, seconds = 45) {
  try { localStorage.setItem(KEY_PREFIX + key, String(Date.now() + seconds * 1000)) } catch { /* private mode */ }
}

/** True when the site is misconfigured for a given email path. */
export function looksLikeQuotaError(text) {
  return /quota|limit|rate limit|too many/i.test(String(text || ''))
}

/**
 * Map any Firebase Auth / Apps Script email failure to a human sentence.
 * Falls back to the original message so nothing is ever a dead end.
 */
export function classifyEmailError(err) {
  const code = err?.code || ''
  const raw = String(err?.userMessage || err?.message || '')
  if (looksLikeQuotaError(raw)) {
    return 'The email service hit its sending limit for now. Wait a few minutes and try again — or use “Continue with Google” instead.'
  }
  switch (code) {
    case 'auth/too-many-requests':
      return 'Too many email requests — Firebase paused sending to this address. Wait a few minutes and try again (or use “Continue with Google”).'
    case 'auth/operation-not-allowed':
      return 'Email sign-in/sending isn’t enabled on this Firebase project yet. Use “Continue with Google”.'
    case 'auth/invalid-email':
      return 'That email address doesn’t look valid.'
    case 'auth/user-not-found':
      return 'No account uses that email. Check the spelling — or sign up first.'
    case 'auth/network-request-failed':
      return 'No connection to Firebase. Check your internet and try again.'
    case 'auth/internal-error':
      return 'Firebase hit an internal error while sending. Try again in a minute.'
    case 'auth/email-already-in-use':
      return 'That email is already registered — try logging in instead.'
    default:
      if (code.startsWith('auth/')) return raw ? `Firebase: ${raw}` : 'Could not send the email. Please try again.'
      return err?.userMessage || raw || 'Something went wrong. Please try again.'
  }
}
