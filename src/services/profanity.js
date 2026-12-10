// Shared client-side sanitization and profanity masking for chat composers.
// The server repeats this filter; client filtering is a UX layer, not a trust boundary.
import { Filter } from 'glin-profanity'

const filter = new Filter({
  languages: ['english'],
  detectLeetspeak: true,
  leetspeakLevel: 'moderate',
  normalizeUnicode: true,
  cacheResults: true,
  maxCacheSize: 300,
  replaceWith: '*',
})

// Drop invisible formatting/control characters that can spoof, reorder, or hide
// chat text. Newlines and ordinary spaces remain available for multi-line DMs.
const INVISIBLE_CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g
const CHAT_WORDS = /[\p{L}\p{N}@!$|]+/gu

export function sanitizeChatText(raw, maxLength = 500) {
  const limit = Math.max(1, Math.min(500, Number(maxLength) || 500))
  return String(raw ?? '')
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    .replace(INVISIBLE_CONTROLS, '')
    .slice(0, limit)
    .trim()
}

function leetCandidates(word) {
  const lower = word.toLowerCase()
  const common = lower
    .replace(/[0]/g, 'o')
    .replace(/[1!|]/g, 'i')
    .replace(/[2]/g, 'z')
    .replace(/[3]/g, 'e')
    .replace(/[4@]/g, 'a')
    .replace(/[5$]/g, 's')
    .replace(/[6]/g, 'g')
    .replace(/[7]/g, 't')
    .replace(/[8]/g, 'b')
    .replace(/[9]/g, 'g')
  // 4 is usually "a", but it is also commonly typed as "u" in f4ck/f4cking.
  const alternate = lower
    .replace(/[0]/g, 'o')
    .replace(/[1!|]/g, 'i')
    .replace(/[2]/g, 'z')
    .replace(/[3]/g, 'e')
    .replace(/[4]/g, 'u')
    .replace(/[5$]/g, 's')
    .replace(/[6]/g, 'g')
    .replace(/[7]/g, 't')
    .replace(/[8]/g, 'b')
    .replace(/[9]/g, 'g')
  return common === alternate ? [common] : [common, alternate]
}

export function filterChatText(raw, maxLength = 500) {
  const clean = sanitizeChatText(raw, maxLength)
  if (!clean) return { text: '', flagged: false, hits: 0 }

  const direct = filter.checkProfanity(clean)
  if (direct.containsProfanity) {
    return {
      text: sanitizeChatText(direct.processedText ?? clean, maxLength),
      flagged: true,
      hits: Array.isArray(direct.profaneWords) ? direct.profaneWords.length : 1,
    }
  }

  // glin-profanity catches a broad set of variants, but some number substitutions
  // vary by word (for example f4cking). Check bounded per-word alternatives and
  // mask the original token without rewriting any harmless parts of the message.
  let hits = 0
  const text = clean.replace(CHAT_WORDS, (word) => {
    if (!leetCandidates(word).some((candidate) => filter.checkProfanity(candidate).containsProfanity)) return word
    hits += 1
    return '*'
  })
  return { text: sanitizeChatText(text, maxLength), flagged: hits > 0, hits }
}
