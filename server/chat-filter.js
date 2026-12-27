'use strict'

const { Filter } = require('glin-profanity')

const profanityFilter = new Filter({
  languages: ['english'],
  detectLeetspeak: true,
  leetspeakLevel: 'moderate',
  normalizeUnicode: true,
  cacheResults: true,
  maxCacheSize: 1000,
  replaceWith: '*',
})

const INVISIBLE_CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g
const CHAT_WORDS = /[\p{L}\p{N}@!$|]+/gu

function sanitizeChatText(raw, maxLength = 500) {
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

function filterChatText(raw, maxLength = 500) {
  const clean = sanitizeChatText(raw, maxLength)
  if (!clean) return { text: '', flagged: false, hits: 0 }

  const direct = profanityFilter.checkProfanity(clean)
  if (direct.containsProfanity) {
    return {
      text: sanitizeChatText(direct.processedText ?? clean, maxLength),
      flagged: true,
      hits: Array.isArray(direct.profaneWords) ? direct.profaneWords.length : 1,
    }
  }

  let hits = 0
  const text = clean.replace(CHAT_WORDS, (word) => {
    if (!leetCandidates(word).some((candidate) => profanityFilter.checkProfanity(candidate).containsProfanity)) return word
    hits += 1
    return '*'
  })
  return { text: sanitizeChatText(text, maxLength), flagged: hits > 0, hits }
}

/** Produce a one-line, control-free preview for a system notification. */
function directMessagePushExcerpt(raw, maxLength = 120) {
  const limit = Math.max(20, Math.min(160, Number(maxLength) || 120))
  const normalized = sanitizeChatText(raw, 500).replace(/\s+/gu, ' ').trim()
  if (!normalized) return 'New message'
  const characters = Array.from(normalized)
  if (characters.length <= limit) return normalized
  return `${characters.slice(0, limit - 1).join('')}…`
}

module.exports = { sanitizeChatText, filterChatText, directMessagePushExcerpt }
