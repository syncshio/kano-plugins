import { afterEach, describe, it, expect, vi } from 'vitest'
import { HostNode, renderer } from '@syncshio/kano-plugin-sdk/testing'
import ChatMarkdown, { splitMarkdownBlocks } from './ChatMarkdown'

afterEach(() => vi.unstubAllGlobals())
describe('chat Markdown', () => {
  it('renders semantic Markdown, escapes raw HTML, highlights fenced code and copies the original source', async () => {
    const root = new HostNode('root')
    const writeText = vi.fn(),
      open = vi.fn(),
      source = 'const answer = "<img onerror=alert(1)>";\n'
    const content = [
      '# 标题',
      '- **one** with [*inner*](https://example.org)',
      '- two',
      '',
      '<img src=x onerror=alert(1)>',
      '',
      '[link](https://example.org) [bad](javascript:alert(1))',
      '',
      '```javascript',
      source.trimEnd(),
      '```'
    ].join('\n')
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const app = renderer.createApp(ChatMarkdown, { content, onOpen: open })
    app.mount(root)
    try {
      expect(root.find((n) => n.tag === 'h1')?.content).toBe('标题')
      expect(root.find((n) => n.tag === 'strong')?.content).toBe('one')
      const item = root.find((n) => n.tag === 'li')!
      expect(item.find((n) => n.tag === 'a')?.content).toBe('inner')
      expect(item.find((n) => n.tag === 'em')?.content).toBe('inner')
      expect(root.content).toContain('<img src=x onerror=alert(1)>')
      expect(root.find((n) => n.tag === 'img')).toBeUndefined()
      const code = root.find((n) => n.tag === 'code')!
      expect(code.props.innerHTML).toContain('hljs-keyword')
      expect(code.props.innerHTML).toContain('&lt;img')
      const button = root.find((n) => n.tag === 'button')!
      await (button.props.onClick as () => Promise<void>)()
      expect(writeText).toHaveBeenCalledWith(source)
      const anchor = root.find((n) => n.tag === 'a')!
      ;(anchor.props.onClick as (ev: { preventDefault: () => void }) => void)({
        preventDefault: vi.fn()
      })
      expect(open).toHaveBeenCalledWith('https://example.org/')
      expect(root.find((n) => String(n.props.href).startsWith('javascript:'))).toBeUndefined()
    } finally {
      app.unmount()
    }
  })

  it('renders inline and display KaTeX math and splits closed blocks without breaking fences', () => {
    const blocks = splitMarkdownBlocks(
      'First paragraph\n\n```ts\nconst a = 1\n\nconst b = 2\n```\n\n$$\nx^2 + y^2 = z^2\n$$'
    )
    expect(blocks).toHaveLength(3)
    expect(blocks[1]).toContain('const a = 1\n\nconst b = 2')

    const root = new HostNode('root')
    const app = renderer.createApp(ChatMarkdown, {
      content: 'Energy $E = mc^2$ and:\n\n$$\n\\sum_{i=1}^n i\n$$'
    })
    app.mount(root)
    try {
      const inlineMath = root.find((n) => n.props.class === 'kano-math-inline')
      const blockMath = root.find(
        (n) => typeof n.props.class === 'string' && n.props.class.includes('kano-math-block')
      )
      expect(inlineMath?.props.innerHTML).toContain('katex')
      expect(blockMath?.props.innerHTML).toContain('katex')
    } finally {
      app.unmount()
    }
  })
})
