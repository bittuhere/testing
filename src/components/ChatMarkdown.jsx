import { Fragment } from 'react'
import { parseChatMarkdown } from '../utils/chat-markdown.js'

function renderInline(tokens, keyPrefix) {
  return tokens.map((token, index) => {
    const key = `${keyPrefix}-${index}`
    if (token.type === 'bold') return <strong key={key}>{renderInline(token.children, key)}</strong>
    if (token.type === 'italic') return <em key={key}>{renderInline(token.children, key)}</em>
    if (token.type === 'strike') return <s key={key}>{renderInline(token.children, key)}</s>
    if (token.type === 'code') return <code className="chat-inline-code" key={key}>{token.value}</code>
    if (token.type === 'link') return <a key={key} href={token.href} target="_blank" rel="noopener noreferrer">{token.value}</a>
    return <Fragment key={key}>{token.value}</Fragment>
  })
}

export default function ChatMarkdown({ text, className = '' }) {
  const blocks = parseChatMarkdown(text)
  return (
    <div className={`chat-rich-text${className ? ` ${className}` : ''}`}>
      {blocks.map((block, index) => {
        const key = `block-${index}`
        if (block.type === 'codeBlock') return <pre className="chat-code-block" key={key}><code>{block.value}</code></pre>
        if (block.type === 'quote') return (
          <blockquote className="chat-markdown-quote" key={key}>
            {block.lines.map((line, lineIndex) => <div key={`${key}-${lineIndex}`}>{renderInline(line, `${key}-${lineIndex}`)}</div>)}
          </blockquote>
        )
        if (block.type === 'list') {
          const List = block.ordered ? 'ol' : 'ul'
          return <List className="chat-markdown-list" start={block.ordered ? block.start : undefined} key={key}>
            {block.items.map((item, itemIndex) => <li key={`${key}-${itemIndex}`}>{renderInline(item, `${key}-${itemIndex}`)}</li>)}
          </List>
        }
        return <p key={key}>{block.lines.map((line, lineIndex) => (
          <Fragment key={`${key}-${lineIndex}`}>
            {lineIndex > 0 && <br />}
            {renderInline(line, `${key}-${lineIndex}`)}
          </Fragment>
        ))}</p>
      })}
    </div>
  )
}
