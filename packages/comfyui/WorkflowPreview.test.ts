import { h, nextTick, reactive, type SetupContext } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  mount,
  click,
  button,
  mockTextInput,
  cleanupMountedPluginComponents
} from '@syncshio/kano-plugin-sdk/testing'
import { parseWorkflow } from './workflow'
import WorkflowModels from './WorkflowModels.vue'
import WorkflowPreview from './WorkflowPreview.vue'
import WorkflowParameters from './WorkflowParameters.vue'
import WorkflowGraph from './WorkflowGraph.vue'
import WorkflowsPage from './WorkflowsPage.vue'
const mocks = vi.hoisted(() => ({
  queue: vi.fn(),
  market: vi.fn(),
  list: vi.fn(),
  exists: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
  start: vi.fn(),
  restart: vi.fn(),
  tab: vi.fn()
}))
const app = {
  id: 'target',
  name: 'AI',
  pluginId: 'comfyui',
  path: '/app',
  params: { modelsDirectory: '/catalog' },
  status: 'running' as const,
  webUrl: 'http://server:8188'
}
const api = {
  fs: { exists: mocks.exists },
  http: { getJson: mocks.get, postJson: mocks.post },
  extensions: { defaultScan: vi.fn(), toggle: vi.fn() },
  models: { list: mocks.list, openMarket: mocks.market },
  downloads: { enqueue: mocks.queue },
  apps: { list: () => [app], start: mocks.start, restart: mocks.restart, openTab: mocks.tab }
} as unknown as import('@syncshio/kano-plugin-sdk').PluginApi
vi.mock('@syncshio/kano-plugin-sdk/host', async (load) => ({
  ...(await load<typeof import('@syncshio/kano-plugin-sdk/host')>()),
  Button: {
    props: ['label'],
    setup:
      (p: { label?: string }, { slots }: SetupContext) =>
      () =>
        h('button', slots.default?.() ?? p.label)
  },
  ConfirmDialog: {
    props: ['message'],
    setup: (p: { message: string }) => () => h('dialog', p.message)
  },
  CopyButton: {
    props: ['label', 'text'],
    setup: (p: { label: string; text: string }) => () => h('button', { title: p.text }, p.label)
  },
  Dialog: { render: () => h('div') },
  KanoIcon: { render: () => h('span') },
  SkeletonCard: { render: () => h('div') },
  SettingsSection: {
    setup:
      (_: unknown, { slots }: { slots: { default: () => unknown[] } }) =>
      () =>
        h('section', slots.default() as never[])
  },
  Select: { render: () => h('select') },
  SegmentedControl: { render: () => h('div') },
  resolvePath: (base: string, path: string) => (path.startsWith('/') ? path : base + '/' + path),
  createLaunchCheck: vi.fn(),
  selectLaunchCapability: vi.fn()
}))
beforeEach(() => {
  vi.resetAllMocks()
  mocks.exists.mockResolvedValue(false)
  mocks.list.mockResolvedValue([])
})
afterEach(() => vi.unstubAllGlobals())
const workflow = parseWorkflow({
  nodes: [
    {
      id: 1,
      type: 'LoraLoader',
      properties: {
        models: [{ name: 'set/net.safetensors', directory: 'loras', url: 'https://host/model' }]
      }
    },
    { id: 2, type: 'VAELoader', widgets_values: ['v.pt'] }
  ]
})
it('queues linked models in their target directory and opens the market for unlinked references', async () => {
  const close = vi.fn()
  const root = mount(WorkflowModels, { api, app, workflow, onClose: close })
  await vi.waitFor(() => expect(root.content).toContain('加入下载'))
  expect(mocks.list).toHaveBeenCalledWith(app.id)
  await click(button(root, '加入下载'))
  expect(mocks.queue).toHaveBeenCalledWith({
    appId: app.id,
    url: 'https://host/model',
    directory: '/catalog/loras/set',
    filename: 'net.safetensors'
  })
  expect(root.content).toContain('已加入下载')
  await click(button(root, '在模型市场搜索'))
  expect(mocks.market).toHaveBeenCalledWith('v.pt', app.id, 'vae')
  expect(close).toHaveBeenCalledOnce()
})
it('ignores an obsolete model scan and reports errors without offering downloads', async () => {
  let resolve!: (value: unknown[]) => void
  mocks.list.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done
      })
  )
  mocks.list.mockRejectedValueOnce(new Error('offline'))
  const props = reactive({ api, app, workflow })
  const root = mount(WorkflowModels, props)
  props.app = { ...app, id: 'other' }
  await nextTick()
  await vi.waitFor(() => expect(root.content).toContain('offline'))
  resolve([])
  await nextTick()
  expect(mocks.exists).not.toHaveBeenCalled()
  expect(root.content).not.toContain('加入下载')
})
it('opens node parameters from the canvas and hands a successfully saved workflow to WebUI', async () => {
  mocks.get.mockResolvedValue({ LoraLoader: {}, VAELoader: {} })
  const close = vi.fn()
  const root = mount(WorkflowPreview, { api, workflow, initialAppId: app.id, onClose: close })
  expect(button(root, '放大')).toBeDefined()
  expect(button(root, '适应画布')).toBeDefined()
  expect(button(root, '自动整理布局')).toBeDefined()
  await click(button(root, '自动整理布局'))
  expect(button(root, '恢复原始布局')).toBeDefined()
  const group = root.find((n) => n.props['data-node-id'] === '2')!
  const focus = vi.fn()
  const proto = Object.getPrototypeOf(group)
  Object.defineProperty(proto, 'focus', { configurable: true, value: focus })
  const key = group.props.onKeydown as Array<(e: unknown) => void>
  const event = { key: 'Enter', preventDefault() {} }
  for (const handle of key) handle(event)
  await nextTick()
  await nextTick()
  expect(focus).toHaveBeenCalled()
  delete proto.focus
  expect(
    root.find((n) => n.props.tabindex === '-1' && n.content.includes('VAELoader'))
  ).toBeDefined()
  expect(mocks.get).toHaveBeenCalledWith('http://server:8188/object_info')
  expect(button(root, '保存工作流并打开 WebUI').props.severity).toBeUndefined()
  expect(button(root, '重启 ComfyUI').props.severity).toBe('secondary')
  await click(button(root, '重启 ComfyUI'))
  expect(mocks.restart).toHaveBeenCalledWith(app.id)
  mocks.post.mockResolvedValue({ status_code: 200, body: '' })
  mocks.tab.mockRejectedValueOnce(new Error('tab failed'))
  await click(button(root, '保存工作流并打开 WebUI'))
  expect(root.content).toContain('tab failed')
  expect(close).not.toHaveBeenCalled()
  await click(button(root, '打开 WebUI'))
  expect(mocks.post).toHaveBeenCalledTimes(1)
  expect(mocks.tab).toHaveBeenCalledWith(app.id, 'webview')
  expect(close).toHaveBeenCalledOnce()
})

it('expands structured parameters and offers the full value for non-empty strings and numbers', async () => {
  const prompt = '一个详细的提示词。'.repeat(20)
  const root = mount(WorkflowParameters, {
    values: { settings: [prompt], empty: '', seed: 0, model: 'net.safetensors', enabled: true }
  })
  expect(root.content).toContain('空字符串')
  expect(button(root, '复制 随机种子').props.title).toBe('0')
  expect(button(root, '复制 模型').props.title).toBe('net.safetensors')
  expect(button(root, '复制 模型').props.class).toContain('kano-row-actions')
  expect(root.content).not.toContain('复制 empty')
  expect(root.content).not.toContain('复制 enabled')
  expect(root.content).not.toContain(prompt)
  await click(button(root, 'settings'))
  expect(root.content).toContain(prompt)
  expect(button(root, '复制 参数 1').props.title).toBe(prompt)
  expect(button(root, '复制 参数 1').props.class).not.toContain('kano-row-actions')
})

it('cycles through missing nodes and locates nodes via canvas search', async () => {
  const chain = parseWorkflow({
    nodes: ['AlphaNode', 'MissingOne', 'MissingTwo', 'FinalNode'].map((type, i) => ({
      id: i + 1,
      type
    })),
    links: [
      [1, 1, 0, 2, 0],
      [2, 2, 0, 3, 0],
      [3, 3, 0, 4, 0]
    ]
  })
  const selected: string[] = []
  const root = mount(WorkflowGraph, {
    workflow: chain,
    selected: '2',
    missing: ['MissingOne', 'MissingTwo'],
    onSelect: (id: string) => selected.push(id)
  })
  expect(root.content).toContain('缺失 2')
  expect(root.find((n) => n.props['data-node-id'] === '2')!.props.class).toContain('border-dashed')
  await click(button(root, '定位下一个缺失节点'))
  await click(button(root, '定位下一个缺失节点'))
  expect(selected).toEqual(['2', '3'])

  const search = root.find(
    (n) => n.tag === 'input' && n.props['aria-label'] === '在画布中搜索节点'
  )!
  mockTextInput(search)
  Object.assign(search, { value: 'FinalNode' })
  search.dispatchEvent(new Event('input'))
  await nextTick()
  const keydown = search.props.onKeydown as Array<(e: unknown) => void>
  for (const fn of keydown) fn({ key: 'Enter', preventDefault() {} })
  await nextTick()
  expect(selected.at(-1)).toBe('4')
})

it('filters the current workflow directory and only trashes its file after confirmation', async () => {
  const file = { name: 'Scene.json', is_dir: false, size: 1536, mod_time: '2026-11-21T10:00:00Z' }
  const folder = { name: 'Nested', is_dir: true, size: 0 }
  const fsApi = {
    exists: vi.fn().mockResolvedValue(true),
    listDir: vi.fn().mockResolvedValueOnce([folder]).mockResolvedValueOnce([file]),
    trash: vi.fn().mockRejectedValueOnce(new Error('文件被占用')).mockResolvedValueOnce(undefined),
    readFile: vi.fn()
  }
  const root = mount(WorkflowsPage, { app, api: { fs: fsApi } })
  await vi.waitFor(() => expect(root.content).toContain('Nested'))
  await click(button(root, '打开目录 Nested'))
  await vi.waitFor(() => expect(root.content).toContain('1.5 KiB'))
  expect(root.find((n) => n.tag === 'time')?.props.datetime).toBe(file.mod_time)
  const search = root.find(
    (n) => n.props['aria-label'] === '搜索工作流文件名' && n.tag === 'input'
  )!
  mockTextInput(search)
  Object.assign(search, { value: 'unmatched' })
  search.dispatchEvent(new Event('input'))
  await nextTick()
  expect(root.content).toContain('没有匹配的工作流')
  const empty = root.find((n) => n.props.role === 'status' && n.content === '没有匹配的工作流')!
  await click(button(empty.parent!, '清空搜索'))
  const path = '/app/user/default/workflows/Nested/Scene.json'
  const trashButton = () => button(root, '移至回收站 Scene.json')
  const dialog = () => root.find((n) => n.tag === 'dialog')!
  await click(trashButton())
  expect(dialog().content).toContain(path)
  ;(dialog().props['onUpdate:visible'] as (v: boolean) => void)(false)
  await nextTick()
  expect(fsApi.trash).not.toHaveBeenCalled()
  await click(trashButton())
  await (dialog().props.onConfirm as () => Promise<void>)()
  await nextTick()
  expect(root.content).toContain('文件被占用')
  await click(trashButton())
  await (dialog().props.onConfirm as () => Promise<void>)()
  await nextTick()
  expect(fsApi.trash).toHaveBeenLastCalledWith(path)
  expect(root.content).toContain('此目录暂无工作流')
  expect(fsApi.readFile).not.toHaveBeenCalled()
  expect(fsApi.listDir).toHaveBeenCalledTimes(2)
})

it('batches only linked missing models, retains successes and retries failed items', async () => {
  const flow = parseWorkflow({
    nodes: [
      {
        id: 1,
        type: 'LoraLoader',
        properties: {
          models: ['installed', 'first', 'retry', 'unlinked'].map((id) => ({
            name: id + '.pt',
            directory: 'loras',
            url: id === 'unlinked' ? undefined : 'https://host/' + id
          }))
        }
      }
    ]
  })
  mocks.list.mockResolvedValue([{ full_path: '/catalog/loras/installed.pt' }])
  mocks.queue
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('网络中断'))
    .mockResolvedValue(undefined)
  const root = mount(WorkflowModels, { api, app, workflow: flow })
  await vi.waitFor(() => expect(root.content).toContain('全部加入下载'))
  await click(button(root, '全部加入下载'))
  expect(mocks.queue.mock.calls.map((call) => call[0].filename)).toEqual(['first.pt', 'retry.pt'])
  expect(root.content).toContain('网络中断')
  await click(button(root, '全部加入下载'))
  expect(mocks.queue.mock.calls.map((call) => call[0].filename)).toEqual([
    'first.pt',
    'retry.pt',
    'retry.pt'
  ])
  expect(root.content).not.toContain('全部加入下载')
})

it('imports a dropped workflow to the open folder without replacing existing JSON, even when offline', async () => {
  const fs = {
    exists: vi.fn().mockResolvedValue(true),
    listDir: vi
      .fn()
      .mockResolvedValueOnce([{ name: 'Scenes', is_dir: true }])
      .mockResolvedValue([]),
    mkdir: vi.fn(),
    writeFile: vi.fn(),
    rename: vi.fn(),
    trash: vi.fn()
  }
  const root = mount(WorkflowsPage, { app: { ...app, status: 'stopped' }, api: { fs } })
  await vi.waitFor(() => expect(root.content).toContain('Scenes'))
  await click(button(root, '打开目录 Scenes'))
  await vi.waitFor(() => expect(root.content).toContain('此目录暂无工作流'))
  const page = root.find((n) => !!n.props.onDrop)!
  const source = { nodes: [{ id: 1, type: 'KSampler' }] }
  const files = [new File([JSON.stringify(source)], 'Scene.json')]
  ;(page.props.onDrop as (e: unknown) => void)({
    dataTransfer: { files },
    preventDefault() {},
    stopPropagation() {}
  })
  await vi.waitFor(() => expect(fs.rename).toHaveBeenCalledOnce())
  expect(fs.mkdir).toHaveBeenCalledWith('/app/user/default/workflows/Scenes')
  expect(JSON.parse(fs.writeFile.mock.calls[0][1])).toEqual(source)
  expect(fs.rename.mock.calls[0][1]).toMatch(/Scenes\/Scene-[a-f0-9-]+\.json$/)
})

it('navigates between upstream and downstream neighbor nodes inside the parameter inspector', async () => {
  mocks.get.mockResolvedValue({ CheckpointLoaderSimple: {}, KSampler: {}, SaveImage: {} })
  const chain = parseWorkflow({
    nodes: [
      {
        id: 1,
        type: 'CheckpointLoaderSimple',
        title: '模型加载器',
        widgets_values: ['a.safetensors']
      },
      { id: 2, type: 'KSampler', title: '主采样器', widgets_values: [42, 'fixed', 20, 7] },
      { id: 3, type: 'SaveImage', title: '保存图像', widgets_values: ['ComfyUI'] }
    ],
    links: [
      [1, 1, 0, 2, 0, 'MODEL'],
      [2, 2, 0, 3, 0, 'IMAGE']
    ]
  })
  const root = mount(WorkflowPreview, { api, workflow: chain, initialAppId: app.id })
  const midNode = root.find((n) => n.props['data-node-id'] === '2')!
  await click(midNode)
  expect(root.content).toContain('上游：')
  expect(root.content).toContain('下游：')
  await click(button(root, '模型加载器'))
  expect(
    root.find((n) => n.props.tabindex === '-1' && n.content.includes('CheckpointLoaderSimple'))
  ).toBeDefined()
  await click(button(root, '主采样器'))
  await click(button(root, '保存图像'))
  expect(
    root.find((n) => n.props.tabindex === '-1' && n.content.includes('SaveImage'))
  ).toBeDefined()
})
