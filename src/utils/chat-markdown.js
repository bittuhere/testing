const INLINE_TOKEN = /(\\[*_~`]|`[^`\n]+`|https?:\/\/[^\s<]+|www\.[^\s<]+|\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/giu
const BULLET_LINE = /^\s*(?:\*|-)\s+(.+)$/u
const ORDERED_LINE = /^\s*(\d{1,3})\.\s+(.+)$/u
const QUOTE_LINE = /^\s*>\s?(.*)$/u

function trimUrlPunctuation(value) {
  let url = value
  let trailing = ''
  while (/[.,!?;:]$/u.test(url)) {
    trailing = url.slice(-1) + trailing
    url = url.slice(0, -1)
  }
  while (url.endsWith(')') && (url.match(/\(/gu) || []).length < (url.match(/\)/gu) || []).length) {
    trailing = ')' + trailing
    url = url.slice(0, -1)
  }
  return { url, trailing }
}

function makeLinkToken(raw) {
  const { url, trailing } = trimUrlPunctuation(raw)
  const href = url.toLowerCase().startsWith('www.') ? `https://${url}` : url
  try {
    const parsed = new URL(href)
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) {
      return [{ type: 'text', value: raw }]
    }
    return [
      { type: 'link', value: url, href: parsed.href },
      ...(trailing ? [{ type: 'text', value: trailing }] : []),
    ]
  } catch {
    return [{ type: 'text', value: raw }]
  }
}

export function parseChatInline(input) {
  const text = String(input ?? '')
  const tokens = []
  let cursor = 0
  for (const match of text.matchAll(INLINE_TOKEN)) {
    if (match.index > cursor) tokens.push({ type: 'text', value: text.slice(cursor, match.index) })
    const value = match[0]
    if (value.startsWith('\\')) tokens.push({ type: 'text', value: value.slice(1) })
    else if (value.startsWith('`')) tokens.push({ type: 'code', value: value.slice(1, -1) })
    else if (/^(?:https?:\/\/|www\.)/iu.test(value)) tokens.push(...makeLinkToken(value))
    else if (value.startsWith('*')) tokens.push({ type: 'bold', children: parseChatInline(value.slice(1, -1)) })
    else if (value.startsWith('_')) tokens.push({ type: 'italic', children: parseChatInline(value.slice(1, -1)) })
    else if (value.startsWith('~')) tokens.push({ type: 'strike', children: parseChatInline(value.slice(1, -1)) })
    cursor = match.index + value.length
  }
  if (cursor < text.length) tokens.push({ type: 'text', value: text.slice(cursor) })
  return tokens
}

function isBlockStart(line) {
  return line.trim().startsWith('```') || BULLET_LINE.test(line) || ORDERED_LINE.test(line) || QUOTE_LINE.test(line)
}

export function parseChatMarkdown(input) {
  const lines = String(input ?? '').replace(/\r\n?/gu, '\n').split('\n')
  const blocks = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) { index += 1; continue }

    const inlineFence = line.trim().match(/^```([^`]*)```$/u)
    if (inlineFence) {
      blocks.push({ type: 'codeBlock', value: inlineFence[1] })
      index += 1
      continue
    }

    if (line.trim().startsWith('```')) {
      index += 1
      const codeLines = []
      while (index < lines.length && !lines[index].trim().startsWith('```')) {
        codeLines.push(lines[index])
        index += 1
      }
      if (index < lines.length) index += 1
      blocks.push({ type: 'codeBlock', value: codeLines.join('\n') })
      continue
    }

    const quote = line.match(QUOTE_LINE)
    if (quote) {
      const quoteLines = []
      while (index < lines.length) {
        const current = lines[index].match(QUOTE_LINE)
        if (!current) break
        quoteLines.push(parseChatInline(current[1]))
        index += 1
      }
      blocks.push({ type: 'quote', lines: quoteLines })
      continue
    }

    const bullet = line.match(BULLET_LINE)
    const ordered = line.match(ORDERED_LINE)
    if (bullet || ordered) {
      const isOrdered = !!ordered
      const items = []
      const start = isOrdered ? Number(ordered[1]) || 1 : 1
      while (index < lines.length) {
        const current = lines[index].match(isOrdered ? ORDERED_LINE : BULLET_LINE)
        if (!current) break
        items.push(parseChatInline(current[isOrdered ? 2 : 1]))
        index += 1
      }
      blocks.push({ type: 'list', ordered: isOrdered, start, items })
      continue
    }

    const paragraphLines = []
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index])) {
      paragraphLines.push(parseChatInline(lines[index]))
      index += 1
    }
    // A line that starts with a lone delimiter is still plain paragraph text.
    if (!paragraphLines.length) {
      paragraphLines.push(parseChatInline(lines[index] || ''))
      index += 1
    }
    blocks.push({ type: 'paragraph', lines: paragraphLines })
  }

  return blocks
}
