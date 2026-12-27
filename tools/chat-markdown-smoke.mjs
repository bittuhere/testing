import assert from 'node:assert/strict'
import { parseChatInline, parseChatMarkdown } from '../src/utils/chat-markdown.js'

const inline = parseChatInline('*bold* _italic_ ~gone~ `mono` https://example.com/a?b=1, and www.example.org!')
assert.deepEqual(inline.filter((token) => ['bold', 'italic', 'strike', 'code', 'link'].includes(token.type)).map((token) => token.type), [
  'bold', 'italic', 'strike', 'code', 'link', 'link',
])
assert.equal(inline.find((token) => token.type === 'bold').children[0].value, 'bold')
assert.equal(inline.find((token) => token.type === 'code').value, 'mono')
assert.equal(inline.find((token) => token.type === 'link').href, 'https://example.com/a?b=1')
assert.ok(inline.some((token) => token.type === 'text' && token.value.includes(',')), 'sentence punctuation remains outside the link')
assert.ok(parseChatInline('javascript:alert(1)').every((token) => token.type === 'text'), 'non-http schemes are not links')
const escapedDelimiters = parseChatInline(String.raw`\*not bold\*`)
assert.equal(escapedDelimiters.map((token) => token.value || '').join(''), '*not bold*')
assert.ok(escapedDelimiters.every((token) => token.type === 'text'), 'backslash-escaped Markdown markers stay literal')

const blocks = parseChatMarkdown([
  'Hello *there*',
  '',
  '- first item',
  '* second item',
  '',
  '3. third',
  '4. fourth',
  '',
  '> quoted one',
  '> quoted two',
  '',
  '```js',
  'const answer = 42',
  '```',
  '',
  '`inline` and https://example.org/path.',
].join('\n'))
assert.deepEqual(blocks.map((block) => block.type), ['paragraph', 'list', 'list', 'quote', 'codeBlock', 'paragraph'])
assert.equal(blocks[1].ordered, false)
assert.equal(blocks[1].items.length, 2)
assert.equal(blocks[2].ordered, true)
assert.equal(blocks[2].start, 3)
assert.equal(blocks[3].lines.length, 2)
assert.equal(blocks[4].value, 'const answer = 42')
assert.ok(blocks[5].lines[0].some((token) => token.type === 'code'))
assert.ok(blocks[5].lines[0].some((token) => token.type === 'link'))
assert.equal(parseChatMarkdown('```single line```')[0].value, 'single line')
assert.equal(parseChatMarkdown('<img src=x onerror=alert(1)>')[0].lines[0][0].value, '<img src=x onerror=alert(1)>', 'HTML remains plain text')

console.log('Chat Markdown smoke passed: inline emphasis/code, safe HTTP links, punctuation trimming, bullets/numbered lists, quotes, fenced code blocks, and literal HTML.')
