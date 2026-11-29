/**
 * Arcade Hub — Google Apps Script Web App (mail pipe + legacy code sender)
 * =======================================================================
 * Deploy:  1. script.google.com → New project → paste this file
 *          2. Project Settings → Script properties → add:
 *               MAIL_SECRET = <long random string>   (same value as Render's MAIL_SECRET)
 *          3. Deploy → New deployment → Type: Web app
 *               Execute as:      Me          (your Google account sends the mail)
 *               Who has access:  Anyone
 *          4. Copy the /exec URL into:
 *               • Render env var  APPS_SCRIPT_URL   (server relays mail through it)
 *               • src/config.js → appsScriptUrl / VITE_APPS_SCRIPT_URL  (6-digit codes)
 *
 * Behaviour:
 *  - POST { action:'send',   email }                 → 6-digit code flow (existing)
 *  - POST { action:'verify', email, code }           → check code (existing)
 *  - POST { action:'send-mail', secret, to, subject, html, text }
 *        → relays a fully-branded HTML email composed by the Render server.
 *          Requires Script property MAIL_SECRET — without it this action is refused.
 *          Per-recipient: 6 mails/day. Global: 250 mails/day (protects the Gmail quota).
 *  - Codes never persist beyond 10 minutes; CacheService is volatile by design.
 *  - No SMTP anywhere: delivery is GmailApp/MailApp HTTPS — Render-friendly.
 */

const CODE_TTL_SECONDS = 600;            // 10 minutes
const SEND_LIMIT = 3;                    // max code sends per email per 15 min
const SEND_WINDOW_SECONDS = 900;
const VERIFY_LIMIT = 5;                  // max wrong attempts per email per 10 min
const RELAY_RECIPIENT_DAILY = 6;         // send-mail: max per recipient per day
const RELAY_GLOBAL_DAILY = 250;          // send-mail: global daily cap (Gmail consumer quota is 100/day — see note)

// ── entry points ───────────────────────────────────────────────────────────
function doPost(e) {
  try {
    const body = parse_(e);
    const action = String(body.action || '').toLowerCase();
    if (action === 'send')      return json_(sendCode_(body.email));
    if (action === 'verify')    return json_(verifyCode_(body.email, body.code));
    if (action === 'send-mail') return json_(relayMail_(body));
    return json_({ ok: false, error: 'Unknown action.' });
  } catch (err) {
    console.error('doPost failed:', err);
    return json_({ ok: false, error: 'Verification service error. Try again shortly.' });
  }
}

function doGet() {
  return json_({ ok: true, service: 'Arcade Hub mail relay', hint: 'POST {action:send|verify|send-mail, …}' });
}

// ── send (6-digit code) ────────────────────────────────────────────────────
function sendCode_(rawEmail) {
  const email = normalizeEmail_(rawEmail);
  if (!email) return { ok: false, error: 'That email address looks invalid.' };

  const cache = CacheService.getScriptCache();
  const sendKey = 'sendcount:' + email;
  const sent = Number(cache.get(sendKey) || '0');
  if (sent >= SEND_LIMIT) {
    return { ok: false, error: 'Too many codes requested — please wait 15 minutes before trying again.' };
  }

  const code = String(Math.floor(100000 + Math.random() * 900000));
  cache.put('code:' + email, code, CODE_TTL_SECONDS);
  cache.put('verifycount:' + email, '0', CODE_TTL_SECONDS);
  cache.put(sendKey, String(sent + 1), SEND_WINDOW_SECONDS);

  sendCodeMail_(email, code);
  return { ok: true };
}

// ── verify (6-digit code) ──────────────────────────────────────────────────
function verifyCode_(rawEmail, rawCode) {
  const email = normalizeEmail_(rawEmail);
  const code = String(rawCode || '').replace(/\D/g, '');
  if (!email) return { ok: false, error: 'That email address looks invalid.' };
  if (code.length !== 6) return { ok: false, error: 'Enter the 6-digit code.' };

  const cache = CacheService.getScriptCache();
  const attemptKey = 'verifycount:' + email;
  const attempts = Number(cache.get(attemptKey) || '0');
  if (attempts >= VERIFY_LIMIT) {
    cache.remove('code:' + email);
    return { ok: false, error: 'Too many wrong attempts — request a fresh code.' };
  }

  const expected = cache.get('code:' + email);
  if (!expected) return { ok: false, error: 'That code has expired. Request a new one.' };
  if (expected !== code) {
    cache.put(attemptKey, String(attempts + 1), CODE_TTL_SECONDS);
    return { ok: false, error: 'Wrong code — check the email and try again.' };
  }

  cache.remove('code:' + email);
  cache.remove(attemptKey);
  return { ok: true };
}

// ── send-mail (relay for the Render server) ───────────────────────────────
function relayMail_(body) {
  const expected = PropertiesService.getScriptProperties().getProperty('MAIL_SECRET');
  if (!expected) return { ok: false, error: 'Mail relay is not configured (MAIL_SECRET missing).' };
  if (String(body.secret || '') !== expected) return { ok: false, error: 'Forbidden.' };

  const to = normalizeEmail_(body.to);
  if (!to) return { ok: false, error: 'Invalid recipient.' };
  const subject = String(body.subject || 'Arcade Hub').slice(0, 140);
  const html = String(body.html || '');
  const text = String(body.text || 'Arcade Hub').slice(0, 4000);
  if (!html || html.length > 60000) return { ok: false, error: 'Invalid body.' };

  const cache = CacheService.getScriptCache();
  const day = Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd');
  const toKey = 'relaymail:' + day + ':' + to;
  const globalKey = 'relaymail:' + day + ':__all';
  const toCount = Number(cache.get(toKey) || '0');
  const globalCount = Number(cache.get(globalKey) || '0');
  if (toCount >= RELAY_RECIPIENT_DAILY) return { ok: false, error: 'Daily mail limit reached for this address.' };
  if (globalCount >= RELAY_GLOBAL_DAILY) return { ok: false, error: 'Daily mail budget exhausted — try again tomorrow.' };
  cache.put(toKey, String(toCount + 1), 86400);
  cache.put(globalKey, String(globalCount + 1), 86400);

  GmailApp.sendEmail(to, subject, text, { htmlBody: html, name: 'Arcade Hub' });
  return { ok: true };
}

// ── mailer: verification code (branded, table-based, Gmail-safe) ──────────
function sendCodeMail_(email, code) {
  const subject = 'Your Arcade Hub code: ' + code;
  const html = wrapEmail_({
    kicker: 'Verification code',
    title: 'The cabinet wants to know it’s really you.',
    bodyHtml:
      '<p style="margin:0 0 6px">Punch this one-time code into Arcade Hub to finish signing up:</p>'
      + '<div style="font-family:\'Courier New\',monospace;font-size:44px;letter-spacing:14px;text-indent:14px;text-align:center;background:#0B0B12;border:2px dashed #3BD6FF;border-radius:14px;padding:20px 8px;margin:16px 0;color:#FFFFFF;font-weight:700">' + code + '</div>'
      + '<p style="margin:0">It expires in <b style="color:#FFD34D">10 minutes</b>. Arcade Hub staff will <b>never</b> ask you for this code — not in chat, not in DMs, not ever.</p>',
    footnote: 'Didn’t try to sign up? Someone typed your email by mistake — ignore this message and the link does nothing.',
  });
  const text = 'Arcade Hub verification code: ' + code + '\nExpires in 10 minutes. Never share it with anyone.';
  GmailApp.sendEmail(email, subject, text, { htmlBody: html, name: 'Arcade Hub' });
}

// Shared dark-arcade shell (kept Gmail-safe: tables + inline styles only)
function wrapEmail_({ kicker, title, bodyHtml, footnote }) {
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'
    + '<body style="margin:0;padding:0;background:#0B0B12">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0B0B12;padding:28px 12px">'
    + '<tr><td align="center">'
    +   '<table role="presentation" width="520" cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;background:#14141D;border:2px solid #26263A;border-radius:18px;overflow:hidden">'
    +     '<tr><td style="background:#FFB400;padding:14px 26px;border-bottom:4px solid #101018">'
    +       '<span style="font-family:\'Arial Black\',Arial,sans-serif;font-size:22px;letter-spacing:2px;color:#101018">🕹 ARCADE&nbsp;HUB</span>'
    +       '<span style="float:right;font-family:\'Courier New\',monospace;font-size:11px;font-weight:700;color:#3A2A00;padding-top:6px;letter-spacing:1px">PLAYER&nbsp;MAIL</span>'
    +     '</td></tr>'
    +     '<tr><td style="padding:26px 32px 10px 32px">'
    +       '<p style="margin:0 0 4px;font-family:\'Courier New\',monospace;font-size:11px;letter-spacing:2.5px;color:#FF4D8D;text-transform:uppercase">' + kicker + '</p>'
    +       '<h1 style="margin:0 0 12px;font-family:\'Arial Black\',Arial,sans-serif;font-size:21px;line-height:1.28;color:#F5F5FA">' + title + '</h1>'
    +       '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.65;color:#C9C9D6">' + bodyHtml + '</div>'
    +     '</td></tr>'
    +     '<tr><td style="padding:16px 32px 24px 32px;border-top:1px solid #23232F">'
    +       '<p style="margin:14px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.6;color:#6E6E84">' + footnote + '<br>Arcade Hub · <a href="https://bittuhere.github.io/" style="color:#8AE0FF;text-decoration:none">bittuhere.github.io</a></p>'
    +     '</td></tr>'
    +   '</table>'
    + '</td></tr></table></body></html>';
}

// ── helpers ────────────────────────────────────────────────────────────────
function parse_(e) {
  if (e && e.postData && e.postData.contents) {
    try { return JSON.parse(e.postData.contents); } catch (ignore) { /* fall through */ }
  }
  return (e && e.parameter) || {};
}

function normalizeEmail_(raw) {
  const email = String(raw || '').trim().toLowerCase();
  if (!/^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(email)) return null;
  if (email.length > 320) return null;
  return email;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
