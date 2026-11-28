import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { button, HostNode, renderer } from '@syncshio/kano-plugin-sdk/testing'
import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
const httpApi = {
  get: vi.fn<PluginApi['http']['get']>(async () => ({
    status_code: 200,
    headers: {},
    body: '{}'
  }))
}
const streamHttp = vi.fn<PluginApi['http']['stream']>()
const startApp = vi.fn()
const pluginIo = {
  http: { ...httpApi, stream: streamHttp },
  apps: { start: startApp },
  ui: {
    toast: { success: vi.fn(), exception: vi.fn() },
    downloadTextFile: vi.fn()
  }
}
import ChatbotPage from './ChatbotPage.vue'

vi.mock('@syncshio/kano-plugin-sdk/host', async (load) => {
  const { h } = await import('vue')
  return {
    ...(await load<typeof import('@syncshio/kano-plugin-sdk/host')>()),
    ActionMenu: (props: {
      items: { id: string; label: string; disabled?: boolean }[]
      onSelect: (item: { id: string }) => void
    }) =>
      h(
        'div',
        props.items.map((item) =>
          h(
            'button',
            { disabled: !!item.disabled, onClick: () => props.onSelect(item) },
            item.label
          )
        )
      ),
    InputNumber: {
      props: { inputId: String, modelValue: Number },
      emits: ['input', 'update:modelValue'],
      setup:
        (
          props: { inputId: string; modelValue: number | null },
          { emit }: { emit: (event: string, value: unknown) => void }
        ) =>
        () =>
          h('input', {
            id: props.inputId,
            value: props.modelValue,
            onInput: (e: { target: { value: string } }) => {
              const value = e.target.value === '' ? null : Number(e.target.value)
              emit('input', { value })
              emit('update:modelValue', value)
            }
          })
    },
    Textarea: (props: object) => h('textarea', props),
    InfoTooltip: () => null,
    buildLocalWebviewUrl: () => 'http://127.0.0.1:8080',
    InputText: (props: object) => h('input', props),
    Drawer: (
      props: { visible?: boolean; header?: string },
      ctx: { slots: Record<string, () => unknown> }
    ) =>
      props.visible
        ? h('div', { role: 'dialog', 'aria-label': props.header }, ctx.slots.default?.() as never)
        : null
  }
})

async function click(node: HostNode) {
  ;(node.props.onClick as () => void)()
  await nextTick()
  await nextTick()
}

describe('llama.cpp conversation', () => {
  it('renames, exports and confirms removal of the chosen row without selecting it', async () => {
    const root = new HostNode('root')
    const thread = (id: string, title: string) => ({
      id,
      title,
      messages: [],
      systemPrompt: '',
      draft: id,
      sampling: {},
      images: []
    })
    const storage = {
      get: vi.fn(async () => ({
        activeId: 'a',
        conversations: [thread('a', '当前'), thread('b', '另一个')]
      })),
      set: vi.fn(async () => {})
    }
    const app = renderer.createApp(ChatbotPage, {
      app: { id: 'llama', status: 'stopped', params: {} } as AppInstance,
      api: {
        ...pluginIo,
        storage: { namespace: () => storage },
        onDispose: () => ({ dispose() {} })
      } as unknown as PluginApi
    })
    app.mount(root)
    try {
      await vi.waitFor(() => expect(root.content).toContain('另一个'))
      const other = () => root.find((n) => n.tag === 'li' && n.content.includes('另一个'))!
      await click(button(other(), '重命名'))
      const editor = root.find((n) => n.tag === 'input' && n.props['aria-label'] === '会话名称')!
      ;(editor.props['onUpdate:modelValue'] as (value: string) => void)('另一个项目')
      ;(editor.parent!.props.onSubmit as (e: unknown) => void)({ preventDefault() {} })
      await nextTick()
      expect(root.find((n) => n.tag === 'h1')?.content).toBe('当前')
      await click(button(other(), '导出 Markdown'))
      expect(pluginIo.ui.downloadTextFile).toHaveBeenCalledWith(
        '另一个项目.md',
        expect.stringContaining('# 另一个项目'),
        'text/markdown;charset=utf-8'
      )
      await click(button(other(), '删除会话'))
      expect(root.find((n) => n.props.role === 'dialog')?.content).toContain('另一个项目')
      await click(
        button(
          root.find((n) => n.props.role === 'dialog')!,
          '取消'
        )
      )
      expect(other()).toBeDefined()
      await click(button(other(), '删除会话'))
      await click(
        button(
          root.find((n) => n.props.role === 'dialog')!,
          '删除会话'
        )
      )
      expect(other()).toBeUndefined()
      expect(root.find((n) => n.tag === 'h1')?.content).toBe('当前')
      await click(button(root, '新对话'))
      expect(root.find((n) => n.tag === 'h1')?.content).toBe('新会话')
      await click(button(root, '会话设置'))
      const systemField = () =>
        root.find((n) => n.tag === 'textarea' && String(n.props.id).endsWith('-system'))!
      ;(systemField().props['onUpdate:modelValue'] as (value: string) => void)('仅用于新会话')
      await click(button(root, '当前'))
      expect(systemField().props.modelValue).toBe('')
      await click(button(root, '新会话'))
      expect(systemField().props.modelValue).toBe('仅用于新会话')
    } finally {
      app.unmount()
    }
  })
  it('restores the desktop panels after resizing and uses one modal at a time in a narrow workspace', async () => {
    let resize!: (width: number) => void
    const disconnect = vi.fn()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(fn: (entries: unknown[]) => void) {
          resize = (width) => fn([{ contentRect: { width } }])
        }
        observe() {}
        disconnect = disconnect
      }
    )
    const root = new HostNode('root')
    const app = renderer.createApp(ChatbotPage, {
      app: { id: 'llama', status: 'stopped', params: {} } as AppInstance,
      api: {
        ...pluginIo,
        storage: { namespace: () => ({ get: async () => null, set: vi.fn() }) },
        onDispose: () => ({ dispose() {} })
      } as unknown as PluginApi
    })
    app.mount(root)
    try {
      await nextTick()
      const pane = (title: string) =>
        root.find((n) => n.tag === 'aside' && n.props['aria-label'] === title)
      const dialog = () => root.find((n) => n.props.role === 'dialog')
      expect(pane('会话')).toBeDefined()
      await click(button(root, '会话设置'))
      expect(pane('会话设置')).toBeDefined()
      await click(button(root, '会话列表'))
      expect(pane('会话')).toBeUndefined()
      resize(680)
      await nextTick()
      expect(dialog()).toBeUndefined()
      expect(pane('会话设置')).toBeUndefined()
      await click(button(root, '会话列表'))
      expect(dialog()?.props['aria-label']).toBe('会话')
      await click(button(root, '新对话'))
      expect(dialog()).toBeUndefined()
      await click(button(root, '会话设置'))
      expect(dialog()?.props['aria-label']).toBe('会话设置')
      resize(1200)
      await nextTick()
      expect(dialog()).toBeUndefined()
      expect(pane('会话设置')).toBeDefined()
      expect(pane('会话')).toBeUndefined()
    } finally {
      app.unmount()
      expect(disconnect).toHaveBeenCalledOnce()
      vi.unstubAllGlobals()
    }
  })

  it('starts the stopped application from the empty conversation without consuming its draft', async () => {
    const root = new HostNode('root')
    const storage = {
      get: vi.fn(async () => ({ draft: '尚未发送', messages: [], systemPrompt: '' })),
      set: vi.fn()
    }
    const app = renderer.createApp(ChatbotPage, {
      app: {
        id: 'local',
        name: 'llama.cpp',
        path: '/apps/llama',
        pluginId: 'llamacpp',
        status: 'stopped',
        params: { model: '/models/test.gguf' }
      } satisfies AppInstance,
      api: {
        ...pluginIo,
        storage: { namespace: () => storage },
        onDispose: () => ({ dispose: vi.fn() })
      } as unknown as PluginApi
    })
    app.mount(root)
    try {
      await vi.waitFor(() => expect(root.content).toContain('test.gguf 尚未运行'))
      await click(root.find((node) => node.tag === 'button' && node.content === '启动应用')!)
      expect(startApp).toHaveBeenCalledWith('local')
      expect(root.find((node) => node.tag === 'textarea')?.props.value).toBe('尚未发送')
      expect(root.find((node) => node.props['aria-label'] === '发送')?.props.disabled).toBe(true)
    } finally {
      app.unmount()
    }
  })
  it('shows the active reasoning phase once and preserves the reasoning when the answer begins', async () => {
    const root = new HostNode('root')
    const storage = {
      get: vi.fn(async () => ({ messages: [], systemPrompt: '', draft: '问题' })),
      set: vi.fn()
    }
    let chunk!: (data: string) => void
    let finish!: () => void
    vi.mocked(streamHttp).mockImplementationOnce(async (_options, onData) => {
      chunk = onData
      await new Promise<void>((resolve) => {
        finish = resolve
      })
    })
    const app = renderer.createApp(ChatbotPage, {
      app: {
        id: 'llama',
        status: 'running',
        webUrl: 'http://127.0.0.1:8080',
        params: {}
      } as AppInstance,
      api: {
        ...pluginIo,
        storage: { namespace: () => storage },
        onDispose: () => ({ dispose: vi.fn() })
      } as unknown as PluginApi
    })
    app.mount(root)
    try {
      await nextTick()
      await nextTick()
      const keydown = root.find((node) => node.tag === 'textarea')!.props.onKeydown as (
        event: unknown
      ) => void
      const preventDefault = vi.fn()
      for (const modifier of [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }]) {
        keydown({ key: 'Enter', preventDefault, ...modifier })
      }
      expect(preventDefault).not.toHaveBeenCalled()
      expect(chunk).toBeUndefined()
      keydown({ key: 'Enter', preventDefault })
      expect(preventDefault).toHaveBeenCalledOnce()
      await nextTick()
      expect(root.content).toContain('正在生成…')
      const log = Object.assign(
        root.find((node) => node.props.role === 'log')!,
        {
          scrollHeight: 600,
          clientHeight: 100,
          scrollTop: 200
        }
      )
      ;(log.props.onScroll as () => void)()
      await nextTick()
      expect(root.find((node) => node.props['aria-label'] === '回到底部')).toBeDefined()
      chunk(JSON.stringify({ choices: [{ delta: { reasoning_content: '先计算…' } }] }))
      await nextTick()
      const summary = root.find(
        (node) => node.tag === 'button' && node.content.includes('正在思考…')
      )!
      expect(summary.content.trim()).toBe('正在思考…')
      expect(root.content).not.toContain('正在生成…')
      chunk(JSON.stringify({ choices: [{ delta: { content: '结果是 42' } }] }))
      await nextTick()
      expect(summary.content.trim()).toBe('思考过程')
      expect(root.content).toContain('先计算…')
      expect(root.content).toContain('结果是 42')
      expect(log.scrollTop).toBe(200)
      await click(root.find((node) => node.props['aria-label'] === '回到底部')!)
      expect(log.scrollTop).toBe(600)
      expect(root.find((node) => node.props['aria-label'] === '回到底部')).toBeUndefined()
      chunk('[DONE]')
    } finally {
      finish?.()
      await nextTick()
      app.unmount()
    }
  })
  it('preserves saved history on cancel and clears only messages after explicit confirmation', async () => {
    const saved = {
      messages: [{ id: '1', role: 'user', content: '已保存的消息', status: 'complete' }],
      systemPrompt: '用中文回答',
      draft: '未发送的草稿'
    }
    const storage = { get: vi.fn(async () => saved), set: vi.fn(async () => {}) }
    const root = new HostNode('root')
    const app = renderer.createApp(ChatbotPage, {
      app: { id: 'llama', status: 'running', params: {} } as AppInstance,
      api: {
        ...pluginIo,
        storage: { namespace: () => storage },
        onDispose: () => ({ dispose: () => {} })
      } as unknown as PluginApi
    })
    app.mount(root)
    try {
      await nextTick()
      await nextTick()
      const clear = root.find((node) => node.tag === 'button' && node.content === '清空会话')!
      expect(clear.props.disabled).toBe(false)
      expect(root.content).toContain('已保存的消息')

      await click(clear)
      const dialog = () => root.find((node) => node.props.role === 'dialog')
      expect(dialog()!.content).toContain('无法恢复')
      expect(storage.set).not.toHaveBeenCalled()
      await click(
        dialog()!.find((node) => node.tag === 'button' && node.content.trim() === '取消')!
      )
      expect(dialog()).toBeUndefined()
      expect(root.content).toContain('已保存的消息')
      expect(storage.set).not.toHaveBeenCalled()

      await click(clear)
      await click(
        dialog()!.find((node) => node.tag === 'button' && node.content.trim() === '清空会话')!
      )
      expect(dialog()).toBeUndefined()
      expect(storage.set).toHaveBeenCalledOnce()
      expect(storage.set).toHaveBeenLastCalledWith(
        'conversation',
        expect.objectContaining({
          conversations: [expect.objectContaining({ ...saved, messages: [] })]
        })
      )
      expect(root.find((node) => node.props.role === 'log')?.content).not.toContain('已保存的消息')
      expect(
        root.find((node) => node.tag === 'button' && node.content === '清空会话')?.props.disabled
      ).toBe(true)
    } finally {
      app.unmount()
    }
  })
  it('uploads or pastes images when the projector is configured, sends them with the first API key, and copies original replies', async () => {
    const root = new HostNode('root')
    const storage = { get: vi.fn(async () => null), set: vi.fn(async () => {}) }
    const writeText = vi.fn(async () => {})
    const file = new File(['a'], '猫.png', { type: 'image/png' })
    class Reader {
      result = 'data:image/png;base64,YQ=='
      onload = () => {}
      readAsDataURL() {
        this.onload()
      }
    }
    vi.stubGlobal('FileReader', Reader)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    vi.mocked(httpApi.get).mockResolvedValueOnce({
      status_code: 200,
      body: JSON.stringify({ model_path: '/models/vision.gguf', modalities: { vision: true } }),
      headers: {}
    })
    vi.mocked(streamHttp).mockImplementationOnce(async (_opts, onData) => {
      onData(
        '{"choices":[{"delta":{"content":"**猫**"},"finish_reason":"stop"}],"timings":{"predicted_per_second":15.5}}'
      )
    })
    const app = renderer.createApp(ChatbotPage, {
      app: {
        id: 'vision',
        status: 'running',
        webUrl: 'http://127.0.0.1:5555',
        params: { mmproj: 'mmproj.gguf', apiKey: 'first,second' }
      } as unknown as AppInstance,
      api: {
        ...pluginIo,
        storage: { namespace: () => storage },
        onDispose: () => ({ dispose: vi.fn() })
      } as unknown as PluginApi
    })
    app.mount(root)
    try {
      await vi.waitFor(() => expect(root.content).toContain('vision.gguf'))
      const fileInput = root.find((n) => n.props.type === 'file')!
      ;(fileInput.props.onChange as (e: unknown) => void)({
        target: { files: [file], value: 'file' }
      })
      await vi.waitFor(() => expect(root.find((n) => n.tag === 'img')).toBeDefined())
      await click(root.find((n) => n.props['aria-label'] === '移除 猫.png')!)
      const prevented = vi.fn()
      ;(root.find((n) => n.tag === 'textarea')!.props.onPaste as (e: unknown) => void)({
        preventDefault: prevented,
        clipboardData: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }] }
      })
      expect(prevented).toHaveBeenCalledOnce()
      await vi.waitFor(() => expect(root.find((n) => n.tag === 'img')).toBeDefined())
      ;(root.find((n) => n.tag === 'form')!.props.onSubmit as (e: unknown) => void)({
        preventDefault() {}
      })
      await vi.waitFor(() => expect(root.content).toContain('15.5 tok/s'))
      const opts = vi.mocked(streamHttp).mock.lastCall![0]
      expect(opts.url).toBe('http://127.0.0.1:5555/v1/chat/completions')
      expect(opts.headers).toEqual({ Authorization: 'Bearer first' })
      expect(JSON.parse(opts.body!)).toMatchObject({
        messages: [
          {
            role: 'user',
            content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,YQ==' } }]
          }
        ]
      })
      await click(root.find((n) => n.props['aria-label'] === '复制消息')!)
      expect(writeText).toHaveBeenCalledWith('**猫**')
    } finally {
      app.unmount()
      vi.unstubAllGlobals()
    }
  })
  it('saves sampling from the sidebar, validates the token limit and sends the new settings without restarting', async () => {
    const storage = {
      get: vi.fn(async () => ({ messages: [], systemPrompt: '', draft: '问题' })),
      set: vi.fn(async () => {})
    }
    const root = new HostNode('root')
    const app = renderer.createApp(ChatbotPage, {
      app: { id: 'sample', status: 'running', params: {} } as AppInstance,
      api: {
        ...pluginIo,
        storage: { namespace: () => storage },
        onDispose: () => ({ dispose: vi.fn() })
      } as unknown as PluginApi
    })
    vi.mocked(streamHttp).mockImplementationOnce(async (_opts, emit) => emit('[DONE]'))
    app.mount(root)
    try {
      await vi.waitFor(() =>
        expect(
          root.find((n) => n.tag === 'button' && n.props['aria-label'] === '会话设置')?.props
            .disabled
        ).toBe(false)
      )
      await click(root.find((n) => n.tag === 'button' && n.props['aria-label'] === '会话设置')!)
      const drawer = root.find((n) => n.tag === 'aside' && n.props['aria-label'] === '会话设置')!
      const set = (key: string, value: string) => {
        const node = drawer.find(
          (n) => n.tag === 'input' && String(n.props.id).endsWith('-' + key)
        )!
        ;(node.props.onInput as (event: unknown) => void)({ target: { value } })
      }
      const submit = () => {
        ;(drawer.find((n) => n.tag === 'form')!.props.onSubmit as (e: unknown) => void)({
          preventDefault() {}
        })
      }
      set('temperature', '0')
      set('top_p', '0.8')
      set('max_tokens', '0')
      await nextTick()
      submit()
      await nextTick()
      expect(drawer.content).toContain('正整数')
      expect(storage.set).not.toHaveBeenCalled()
      set('max_tokens', '42')
      await nextTick()
      submit()
      await nextTick()
      expect(drawer.content).not.toContain('尚未保存')
      ;(root.find((n) => n.tag === 'form')!.props.onSubmit as (e: unknown) => void)({
        preventDefault() {}
      })
      await vi.waitFor(() =>
        expect(JSON.parse(vi.mocked(streamHttp).mock.lastCall![0].body!)).toMatchObject({
          temperature: 0,
          top_p: 0.8,
          max_tokens: 42
        })
      )
    } finally {
      app.unmount()
    }
  })
})
