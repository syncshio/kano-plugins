import { computed, defineComponent, h, type VNodeChild } from 'vue'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import MarkdownIt from 'markdown-it'
import texmath from 'markdown-it-texmath'
import ChatCodeBlock from './ChatCodeBlock.vue'

const md = new MarkdownIt({ html: false, linkify: true, breaks: true }).use(texmath, {
  engine: katex,
  delimiters: ['dollars', 'brackets'],
  katexOptions: { throwOnError: false, strict: false }
})

const allowedTags = new Set([
  'p',
  'ul',
  'ol',
  'li',
  'blockquote',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'em',
  's',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td'
])

function httpLink(value: string | number | null) {
  try {
    const url = new URL(String(value ?? ''))
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

/**
 * Split streaming markdown into stable closed blocks + final active block without
 * breaking fenced code blocks (``` / ~~~) or display math blocks ($$ / \[...\]).
 */
export function splitMarkdownBlocks(source: string): string[] {
  if (!source) return []
  const lines = source.split('\n')
  const blocks: string[] = []
  let current: string[] = []
  let fenceChar: '`' | '~' | null = null
  let fenceLen = 0
  let inDollarMath = false
  let inBracketMath = false

  for (const line of lines) {
    const trimmed = line.trim()
    if (!inDollarMath && !inBracketMath) {
      const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed)
      if (fenceMatch) {
        const ch = fenceMatch[1][0] as '`' | '~'
        const len = fenceMatch[1].length
        if (!fenceChar) {
          fenceChar = ch
          fenceLen = len
        } else if (fenceChar === ch && len >= fenceLen && trimmed.slice(len).trim() === '') {
          fenceChar = null
          fenceLen = 0
        }
      }
    }
    if (!fenceChar) {
      if (!inBracketMath && trimmed === '$$') {
        inDollarMath = !inDollarMath
      } else if (!inDollarMath && trimmed === '\\[') {
        inBracketMath = true
      } else if (inBracketMath && trimmed === '\\]') {
        inBracketMath = false
      }
    }

    if (!fenceChar && !inDollarMath && !inBracketMath && trimmed === '') {
      if (current.length) {
        blocks.push(current.join('\n'))
        current = []
      }
      continue
    }
    current.push(line)
  }
  if (current.length) blocks.push(current.join('\n'))
  return blocks
}

function renderMathHtml(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      strict: false
    })
  } catch {
    return ''
  }
}

export default defineComponent({
  name: 'ChatMarkdown',
  props: { content: { type: String, required: true } },
  emits: { open: (_href: string) => true },
  setup(props, { emit }) {
    const blockCache = new Map<string, VNodeChild[]>()

    function anchor(href: string | number | null, children: VNodeChild[]) {
      const url = httpLink(href)
      return url
        ? h(
            'a',
            {
              href: url,
              onClick: (event: MouseEvent) => {
                event.preventDefault()
                emit('open', url)
              }
            },
            children
          )
        : h('span', children)
    }

    function render(tokens: ReturnType<typeof md.parse>): VNodeChild[] {
      const out: VNodeChild[] = []
      const stack: { token: (typeof tokens)[number]; children: VNodeChild[] }[] = []
      const current = () => stack.at(-1)?.children ?? out
      for (const token of tokens) {
        if (token.nesting === 1) {
          stack.push({ token, children: [] })
          continue
        }
        if (token.nesting === -1) {
          const frame = stack.pop()
          if (!frame) continue
          const { token: opening, children } = frame
          if (opening.type === 'link_open') {
            current().push(anchor(opening.attrGet('href'), children))
          } else {
            const tag = allowedTags.has(opening.tag) ? opening.tag : 'span'
            const start = tag === 'ol' ? opening.attrGet('start') : null
            current().push(h(tag, start !== null ? { start } : null, children))
          }
          continue
        }
        const children = current()
        if (token.type === 'inline') children.push(...render(token.children ?? []))
        else if (token.type === 'text') children.push(token.content)
        else if (token.type === 'softbreak' || token.type === 'hardbreak') children.push(h('br'))
        else if (token.type === 'hr') children.push(h('hr'))
        else if (token.type === 'image')
          children.push(anchor(token.attrGet('src'), [token.content || '图片']))
        else if (token.type === 'code_inline') children.push(h('code', token.content))
        else if (token.type === 'fence' || token.type === 'code_block') {
          const lang = token.info.trim().split(/\s+/)[0] || ''
          children.push(h(ChatCodeBlock, { source: token.content, language: lang }))
        } else if (token.type.startsWith('math_')) {
          const displayMode = token.type.includes('block') || token.type === 'math_inline_double'
          const html = renderMathHtml(token.content, displayMode)
          if (html) {
            children.push(
              h(displayMode ? 'div' : 'span', {
                class: displayMode
                  ? 'kano-math-block my-2 overflow-x-auto py-1'
                  : 'kano-math-inline',
                innerHTML: html
              })
            )
          } else {
            children.push(h('code', token.content))
          }
        }
      }
      return out
    }

    function renderBlock(block: string, cacheable: boolean): VNodeChild[] {
      if (cacheable) {
        const hit = blockCache.get(block)
        if (hit) return hit
      }
      const nodes = render(md.parse(block, {}))
      if (cacheable) {
        if (blockCache.size > 256) {
          const firstKey = blockCache.keys().next().value
          if (firstKey !== undefined) blockCache.delete(firstKey)
        }
        blockCache.set(block, nodes)
      }
      return nodes
    }

    const content = computed(() => {
      const blocks = splitMarkdownBlocks(props.content)
      if (blocks.length <= 1) return renderBlock(props.content, false)
      const nodes: VNodeChild[] = []
      for (let i = 0; i < blocks.length; i++) {
        nodes.push(...renderBlock(blocks[i], i < blocks.length - 1))
      }
      return nodes
    })

    return () => h('div', { class: 'kano-chat-markdown break-words text-content' }, content.value)
  }
})
