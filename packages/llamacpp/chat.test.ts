import { describe, expect, it, vi, type Mock } from 'vitest'
import type { PluginStorageApi } from '@syncshio/kano-plugin-sdk'
import { createChatSession } from './chat'

function fixture(
  stream: Mock<Parameters<typeof createChatSession>[0]['stream']> = vi.fn(
    async (_messages, onData) => {
      onData(
        JSON.stringify({ choices: [{ delta: { reasoning_content: '想一想', content: '你好' } }] })
      )
      onData('[DONE]')
    }
  )
) {
  const storage = {
    get: vi.fn(async () => null),
    set: vi.fn(async (_key: string, _value: unknown) => {})
  }
  const session = createChatSession({
    storage: storage as unknown as PluginStorageApi,
    isRunning: () => true,
    stream
  })
  return { session, storage, stream }
}
describe('llama.cpp conversation', () => {
  it('batches bursts into one frame and flushes the last partial delta when stopped', async () => {
    let frame!: FrameRequestCallback
    const schedule = vi.fn((callback: FrameRequestCallback) => {
      frame = callback
      return 7
    })
    const cancel = vi.fn()
    vi.stubGlobal('requestAnimationFrame', schedule)
    vi.stubGlobal('cancelAnimationFrame', cancel)
    let chunk!: (data: string) => void
    const { session, storage } = fixture(
      vi.fn(async (_body, emit, signal) => {
        chunk = emit
        await new Promise<void>((done) =>
          signal.addEventListener('abort', () => done(), { once: true })
        )
      })
    )
    try {
      await session.load()
      session.state.draft = 'hello'
      const request = session.send()
      const delta = (content: string) =>
        chunk(JSON.stringify({ choices: [{ delta: { content } }] }))
      delta('first')
      delta(' second')
      expect(schedule).toHaveBeenCalledTimes(1)
      expect(session.state.messages[1].content).toBe('')
      frame(16)
      expect(session.state.messages[1].content).toBe('first second')
      delta(' third')
      expect(schedule).toHaveBeenCalledTimes(2)
      session.stop()
      await request
      expect(cancel).toHaveBeenCalledWith(7)
      expect(storage.set.mock.lastCall?.[1]).toMatchObject({
        conversations: [
          { messages: [{ role: 'user' }, { content: 'first second third', status: 'stopped' }] }
        ]
      })
    } finally {
      session.stopAll()
      vi.unstubAllGlobals()
    }
  })
  it('streams reasoning and text, sends history and system prompt, and saves a complete conversation', async () => {
    const { session, storage, stream } = fixture()
    await session.load()
    session.state.systemPrompt = '用中文回答'
    session.state.draft = '你好'
    await session.send()
    expect(JSON.parse(stream.mock.calls[0][0]).messages).toEqual([
      { role: 'system', content: '用中文回答' },
      { role: 'user', content: '你好' }
    ])
    expect(session.state.messages[1]).toMatchObject({
      content: '你好',
      reasoning: '想一想',
      status: 'complete'
    })
    expect(storage.set.mock.lastCall?.[1]).toMatchObject({
      conversations: [{ draft: '', messages: [{ role: 'user' }, { status: 'complete' }] }]
    })
    await session.retry()
    expect(session.state.messages).toHaveLength(2)
    expect(JSON.parse(stream.mock.calls[1][0]).messages).toHaveLength(2)
  })
  it('reports truncated or malformed replies and allows retry without duplicating the user message', async () => {
    const { session } = fixture(
      vi.fn(async (_messages, onData) => {
        onData('{"choices":[{"delta":{"content":"partial"}}]}')
      })
    )
    await session.load()
    session.state.draft = 'question'
    await session.send()
    expect(session.state.messages[1]).toMatchObject({
      content: 'partial',
      status: 'error',
      error: expect.stringContaining('提前结束')
    })
    await session.retry()
    expect(session.state.messages).toHaveLength(2)
  })
  it('aborts generation and preserves partial output', async () => {
    const { session } = fixture(
      vi.fn(
        (_messages, onData, signal) =>
          new Promise<void>((_resolve, reject) => {
            onData('{"choices":[{"delta":{"content":"partial"}}]}')
            signal.addEventListener('abort', () => reject(new Error('aborted')))
          })
      )
    )
    await session.load()
    session.state.draft = 'question'
    const request = session.send()
    expect(session.state.busy).toBe(true)
    session.stop()
    await request
    expect(session.state.messages[1]).toMatchObject({ content: 'partial', status: 'stopped' })
    expect(session.state.busy).toBe(false)
  })
  it('keeps storage errors visible and does not overwrite unread history', async () => {
    const { session, storage, stream } = fixture()
    storage.get.mockRejectedValue(new Error('disk unavailable'))
    await session.load()
    session.state.draft = 'question'
    await session.send()
    await session.persist()
    expect(stream).not.toHaveBeenCalled()
    expect(storage.set).not.toHaveBeenCalled()
    expect(session.state.storageError).toContain('disk unavailable')
  })
  it.each(['error', 'stopped'] as const)(
    'omits both halves of a %s turn from the next request while preserving the transcript',
    async (status) => {
      const { session, stream } = fixture()
      await session.load()
      session.state.draft = 'first'
      await session.send()
      stream.mockImplementationOnce(async (_messages, onData) => {
        onData('{"choices":[{"delta":{"content":"partial"}}]}')
        if (status === 'stopped') session.stop()
      })
      session.state.draft = 'unfinished'
      await session.send()
      session.state.draft = 'next'
      await session.send()
      expect(JSON.parse(stream.mock.lastCall![0]).messages).toEqual([
        { role: 'user', content: 'first' },
        { role: 'assistant', content: '你好' },
        { role: 'user', content: 'next' }
      ])
      expect(session.state.messages[3]).toMatchObject({ status, content: 'partial' })
    }
  )
})
