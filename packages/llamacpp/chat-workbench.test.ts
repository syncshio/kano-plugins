import { describe, it, expect, vi } from 'vitest'
import type { PluginStorageApi } from '@syncshio/kano-plugin-sdk'
import { createChatSession } from './chat'
import { chatHeaders, chatRequestBody, readChatImage, readServerProps } from './chat-api'
import { markdownExport, readConversations, validSampling } from './conversation'
const image = { name: '猫.png', url: 'data:image/png;base64,YQ==' }
function fixture(previous: unknown = null) {
  let stored = previous
  const storage = {
    get: vi.fn(async () => stored),
    set: vi.fn(async (_key: string, value: unknown) => {
      stored = value
    })
  }
  const stream = vi.fn<Parameters<typeof createChatSession>[0]['stream']>(async (_body, data) => {
    data(
      JSON.stringify({
        choices: [{ delta: { content: 'answer' }, finish_reason: 'stop' }],
        timings: { predicted_per_second: 42.25 }
      })
    )
  })
  const session = createChatSession({
    storage: storage as unknown as PluginStorageApi,
    isRunning: () => true,
    stream
  })
  return { session, storage, stream }
}
describe('llama chat workbench', () => {
  it('preserves a legacy conversation, persists rename, selection and deletion, and keeps a compose session after removing the last one', async () => {
    const f = fixture({
      messages: [{ id: 'm', role: 'assistant', status: 'streaming', content: '未完成' }],
      systemPrompt: '原提示',
      draft: '原草稿'
    })
    const { session: s } = f
    await s.load()
    const original = s.state.activeId
    expect(s.state.messages[0].status).toBe('stopped')
    s.create()
    const second = s.state.activeId
    s.rename('其他会话')
    s.state.draft = 'second'
    s.select(original)
    expect(s.state.draft).toBe('原草稿')
    s.remove(original)
    await s.persist()
    const restored = readConversations(f.storage.set.mock.calls.at(-1)![1])
    expect(restored.activeId).toBe(second)
    expect(restored.conversations).toMatchObject([
      { title: '其他会话', messages: [], draft: 'second' }
    ])
    s.remove(second)
    expect(s.state.conversations).toHaveLength(1)
    expect(s.state.draft).toBe('')
  })
  it('sends embedded images and per-conversation sampling, exports Markdown and uses reported generation throughput', async () => {
    const { session: s, stream } = fixture()
    await s.load()
    s.state.active.images = [image]
    s.state.active.sampling = { temperature: 0, top_p: 0.5, max_tokens: 12 }
    await s.send()
    expect(JSON.parse(stream.mock.calls[0][0])).toMatchObject({
      temperature: 0,
      top_p: 0.5,
      max_tokens: 12,
      messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: image.url } }] }]
    })
    expect(s.state.active.images).toEqual([])
    expect(s.state.messages[1].tokensPerSecond).toBe(42.25)
    expect(markdownExport(s.state.active)).toContain('![猫.png](' + image.url + ')')
    s.state.draft = 'follow-up'
    await s.send()
    expect(JSON.parse(stream.mock.lastCall![0]).messages).toHaveLength(3)
    const first = s.state.messages[0]
    await s.edit(first.id, 'edited')
    const edited = JSON.parse(stream.mock.lastCall![0]).messages
    expect(edited).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'edited' },
          { type: 'image_url', image_url: { url: image.url } }
        ]
      }
    ])
    expect(s.state.messages).toHaveLength(2)
    // Message branching preserves original turn history and allows switching back.
    expect(s.state.messages[0].siblingBranches).toHaveLength(2)
    expect(s.state.messages[0].branchIndex).toBe(1)
    s.switchBranch(s.state.messages[0].id, -1)
    expect(s.state.messages).toHaveLength(4)
    expect(s.state.messages[2].content).toBe('follow-up')
    s.switchBranch(s.state.messages[0].id, 1)
    expect(s.state.messages).toHaveLength(2)
    expect(s.state.messages[0].content).toBe('edited')
    // Pinning and text attachments persist cleanly.
    s.togglePin()
    expect(s.state.active.pinned).toBe(true)
    s.state.active.attachments = [{ name: 'main.py', content: 'print(1)', size: 8 }]
    s.state.draft = 'explain'
    await s.send()
    expect(JSON.parse(stream.mock.lastCall![0]).messages.at(-1).content).toContain(
      '[附件: main.py]'
    )
    s.create()
    expect(s.state.active.sampling).toEqual({})
  })
  it('keeps an active stream attached to its original conversation after switching away and cancels all on shutdown', async () => {
    const { session: s, stream } = fixture()
    let chunk!: (value: string) => void
    stream.mockImplementationOnce(async (_body, data, signal) => {
      chunk = data
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true })
      )
    })
    await s.load()
    const first = s.state.activeId
    s.state.draft = 'busy'
    const request = s.send()
    s.remove(first)
    expect(s.state.activeId).toBe(first)
    s.create()
    expect(s.state.busy).toBe(false)
    chunk('{"choices":[{"delta":{"content":"original only"}}]}')
    expect(s.state.messages).toEqual([])
    s.stopAll()
    await request
    s.select(first)
    expect(s.state.messages[1]).toMatchObject({ status: 'stopped', content: 'original only' })
  })
  it('rejects oversized requests before touching drafts or previously saved turns and does not invent model or speed', async () => {
    const { session: s, stream } = fixture()
    await s.load()
    s.state.draft = 'x'.repeat(16 * 1024 * 1024)
    await s.send()
    expect(s.state.error).toContain('16 MiB')
    expect(s.state.messages).toEqual([])
    expect(s.state.draft.length).toBe(16 * 1024 * 1024)
    expect(stream).not.toHaveBeenCalled()
    expect(readServerProps('{}')).toEqual({ model: '', vision: undefined })
    expect(
      readServerProps(
        JSON.stringify({ model_path: 'C:/models/a.gguf', modalities: { vision: true } })
      )
    ).toEqual({ model: 'a.gguf', vision: true })
    expect(chatHeaders(' foo,bar')).toEqual({ Authorization: 'Bearer foo' })
    expect(chatHeaders('')).toBeUndefined()
    expect(JSON.parse(chatRequestBody([], {}))).not.toHaveProperty('temperature')
    expect(validSampling({ max_tokens: 0 })).toBe(false)
    expect(validSampling({ top_p: 1.1 })).toBe(false)
    expect(validSampling({ temperature: 0, max_tokens: -1 })).toBe(true)
  })
  it('reads supported image files and refuses unsupported or empty input', async () => {
    class Reader {
      result = 'data:image/png;base64,YQ=='
      onload = () => {}
      readAsDataURL() {
        this.onload()
      }
    }
    vi.stubGlobal('FileReader', Reader)
    try {
      await expect(
        readChatImage(new File(['a'], '猫.png', { type: 'image/png' }))
      ).resolves.toEqual(image)
      expect(() => readChatImage(new File(['x'], 'x.svg', { type: 'image/svg+xml' }))).toThrow(
        '请选择'
      )
      expect(() => readChatImage(new File([], 'x.png', { type: 'image/png' }))).toThrow('为空')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
