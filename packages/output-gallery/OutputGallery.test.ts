import { h, nextTick, reactive, type SetupContext } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  button,
  click,
  mockTextInput,
  mount,
  HostNode,
  cleanupMountedPluginComponents
} from '@syncshio/kano-plugin-sdk/testing'
import OutputGallery from './OutputGallery.vue'
import OutputMedia from './OutputMedia.vue'
import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import galleryPlugin from './index'
import { connectOutputGallery, type OutputGalleryService } from './connect'
import { resolveRevealLocation } from './output-gallery'
import { sdGallerySource } from '../sd-webui/gallery-source'

function mediaFileUrl(path: string, modified?: string, variant?: 'thumbnail'): string {
  const url = new URL('http://127.0.0.1/media/file')
  url.searchParams.set('path', path)
  if (modified) url.searchParams.set('modified', modified)
  if (variant) url.searchParams.set('variant', variant)
  return url.href
}

vi.mock('@syncshio/kano-plugin-sdk/host', async (load) => ({
  ...(await load<typeof import('@syncshio/kano-plugin-sdk/host')>()),
  Select: {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    setup:
      (p: { modelValue: string }, { emit }: SetupContext) =>
      () =>
        h('select', {
          value: p.modelValue,
          onChange: (value: string) => emit('update:modelValue', value)
        })
  },
  SkeletonCard: { render: () => h('div') },
  Button: {
    props: ['label'],
    setup:
      (p: { label?: string }, { slots }: SetupContext) =>
      () =>
        h('button', slots.default?.() ?? p.label)
  }
}))
vi.mock('./OutputPreview.vue', () => ({
  default: {
    props: ['item', 'hasNext'],
    emits: ['move', 'close'],
    setup:
      (
        p: { item: { name: string }; hasNext: boolean },
        { emit }: { emit: (event: string, ...args: unknown[]) => void }
      ) =>
      () =>
        h('dialog', { 'aria-label': p.item.name }, [
          h('button', { disabled: !p.hasNext, onClick: () => emit('move', 1) }, '下一项'),
          h('button', { onClick: () => emit('close') }, '关闭')
        ])
  }
}))
vi.mock('./ImageCompareDialog.vue', () => ({
  default: {
    props: ['leftItem', 'rightItem'],
    emits: ['close'],
    setup:
      (p: { leftItem: { name: string }; rightItem: { name: string } }, { emit }: SetupContext) =>
      () =>
        h('dialog', { 'aria-label': `对比 ${p.leftItem.name} vs ${p.rightItem.name}` }, [
          h('button', { onClick: () => emit('close') }, '关闭对比')
        ])
  }
}))
beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    queueMicrotask(callback)
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  Object.defineProperties(HostNode.prototype, {
    parentElement: {
      configurable: true,
      get() {
        return this.parent
      }
    },
    clientWidth: { configurable: true, value: 960, writable: true },
    clientHeight: { configurable: true, value: 640, writable: true },
    clientTop: { configurable: true, value: 0 },
    getBoundingClientRect: { configurable: true, writable: true, value: () => ({ top: 0 }) }
  })
})
afterEach(() => {
  cleanupMountedPluginComponents()
  for (const key of [
    'parentElement',
    'clientWidth',
    'clientHeight',
    'clientTop',
    'getBoundingClientRect'
  ])
    Reflect.deleteProperty(HostNode.prototype, key)
  vi.unstubAllGlobals()
})

it('shows the first directory load and navigates only the current name and media type matches', async () => {
  const entries = [{ name: '01.png' }, { name: '02.mp4' }, { name: '03.png' }, { name: '04.jpeg' }]
  const root = mount(OutputGallery, {
    instanceId: 'app',
    source: { root: '/comfy/output' },
    api: {
      fs: { listDir: async () => entries, mediaFileUrl: (path: string) => path }
    }
  })
  expect(root.find((n) => n.props['aria-label'] === '正在读取输出目录')).toBeDefined()
  await vi.waitFor(() => expect(root.content).toContain('01.png'))
  await click(button(root, '图片'))
  expect(root.content).not.toContain('02.mp4')
  const search = root.find((n) => n.tag === 'input')!
  mockTextInput(search)
  const input = (value: string) => {
    Object.assign(search, { value })
    search.dispatchEvent(new Event('input'))
  }
  input('.png')
  await nextTick()
  expect(root.content).not.toContain('04.jpeg')
  await click(button(root, '01.png'))
  await click(button(root, '下一项'))
  expect(root.find((n) => n.tag === 'dialog')?.props['aria-label']).toBe('03.png')
  expect(button(root, '下一项').props.disabled).toBe(true)
  await click(button(root, '关闭'))
  await click(button(root, '清空搜索'))
  expect(root.content).toContain('04.jpeg')
  expect(root.content).not.toContain('02.mp4')
  input('no-match')
  await nextTick()
  const empty = root.find((n) => n.props.role === 'status' && n.content === '没有匹配的文件')!
  await click(button(empty.parent!, '清空筛选'))
  expect(root.content).toContain('02.mp4')
})

it('mounts the shared page for two WebUI instances and switches only the chosen instance’s output', async () => {
  const provide = vi.fn()
  const listDir = vi.fn(async (path: string) => [{ name: path.split('/').at(-2) + '.png' }])
  await galleryPlugin.activate!({
    services: { provide },
    fs: { listDir, mediaFileUrl: (path: string) => path }
  } as unknown as PluginApi)
  const registerTab = vi.fn(
    (tab: import('@syncshio/kano-plugin-sdk').PluginWorkspaceTab) => (
      void tab,
      { id: 'tab', dispose: vi.fn() }
    )
  )
  connectOutputGallery(
    {
      services: {
        watch: (_token: unknown, notify: (services: OutputGalleryService[]) => void) => {
          notify([provide.mock.calls[0][1]])
          return { id: 'watch', dispose: vi.fn() }
        }
      },
      contribute: {
        tab: registerTab,
        action: vi.fn(() => ({ id: 'action', dispose: vi.fn() }))
      }
    } as unknown as PluginApi,
    sdGallerySource
  )
  const api = {
    fs: { exists: async () => true, readFile: async () => '{"outdir_samples":"custom/images"}' }
  }
  const tab = registerTab.mock.calls[0][0]
  const app: AppInstance = {
    id: 'one',
    path: '/one',
    name: 'SD',
    params: {},
    pluginId: 'sd-webui',
    status: 'stopped'
  }
  const first = mount(tab.component, { app, api })
  const second = mount(tab.component, { app: { ...app, id: 'two', path: '/two' }, api })
  await vi.waitFor(() => expect(first.content).toContain('one.png'))
  expect(second.content).toContain('two.png')
  const selector = first.find((node) => node.props['aria-label'] === '选择输出目录')!
  ;(selector.props.onChange as (value: string) => void)('/one/custom/images')
  await vi.waitFor(() => expect(first.content).toContain('custom.png'))
  expect(second.content).toContain('two.png')
  expect(listDir.mock.calls.map(([path]) => path)).toEqual([
    '/one/outputs',
    '/two/outputs',
    '/one/custom/images'
  ])
})

it('discards a previous instance’s pending directory read and recycle confirmation', async () => {
  let finishListing!: (files: { name: string }[]) => void
  let confirmRemoval!: (allowed: boolean) => void
  const trash = vi.fn()
  const props = reactive({
    instanceId: 'one',
    source: { root: '/one/output' },
    api: {
      ui: {
        confirm: () =>
          new Promise<boolean>((resolve) => {
            confirmRemoval = resolve
          })
      },
      fs: {
        listDir: (path: string) =>
          path === '/one/output'
            ? new Promise<{ name: string }[]>((resolve) => {
                finishListing = resolve
              })
            : Promise.resolve([{ name: path === '/two/output' ? 'second.png' : 'third.png' }]),
        mediaFileUrl: (path: string) => path,
        trash
      }
    }
  })
  const root = mount(OutputGallery, props)
  Object.assign(props, { instanceId: 'two', source: { root: '/two/output' } })
  await vi.waitFor(() => expect(root.content).toContain('second.png'))
  finishListing([{ name: 'first.png' }])
  await nextTick()
  await click(button(root, '批量选择'))
  await click(button(root, 'second.png'))
  const pending = click(button(root, '移至回收站'))
  Object.assign(props, { instanceId: 'three', source: { root: '/three/output' } })
  await vi.waitFor(() => expect(root.content).toContain('third.png'))
  confirmRemoval(true)
  await pending
  expect(trash).not.toHaveBeenCalled()
  expect(root.content).not.toMatch(/first\.png|second\.png|已选/)
})

it('zooms from the fitted image to natural pixels around the pointer and pans the overflow', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private resize: () => void) {}
      observe(node: HostNode) {
        Object.assign(node, {
          clientWidth: 400,
          clientHeight: 200,
          scrollLeft: 0,
          scrollTop: 0,
          getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 200 }),
          setPointerCapture: vi.fn()
        })
        this.resize()
      }
      disconnect() {}
    }
  )
  const root = mount(OutputMedia, {
    item: { kind: 'image', path: 'art.png', name: 'art.png', size: 2048 },
    source: 'art.png',
    hasPrevious: false,
    hasNext: false,
    busy: false
  })
  const img = root.find((n) => n.tag === 'img')!
  const canvas = root.find((n) => !!n.props.onWheel)! as HostNode & {
    scrollLeft: number
    scrollTop: number
  }
  Object.assign(img, {
    naturalWidth: 800,
    naturalHeight: 400,
    getBoundingClientRect: () => {
      const size = img.props.style as { width: string; height: string }
      return {
        left: -canvas.scrollLeft,
        top: -canvas.scrollTop,
        width: parseFloat(size.width),
        height: parseFloat(size.height)
      }
    }
  })
  ;(img.props.onLoad as () => void)()
  await nextTick()
  expect(root.content).toContain('800 × 400')
  expect(root.content).toContain('2 KiB')
  expect(button(root, '适应画布').content).toBe('50%')
  const pointer = { clientX: 120, clientY: 60, preventDefault() {} }
  await (canvas.props.onDblclick as (e: typeof pointer) => Promise<void>)(pointer)
  expect(button(root, '适应画布').content).toBe('100%')
  expect([canvas.scrollLeft, canvas.scrollTop]).toEqual([120, 60])
  const down = { ...pointer, button: 0, pointerId: 1, isPrimary: true }
  ;(canvas.props.onPointerdown as (e: typeof down) => void)(down)
  ;(canvas.props.onPointermove as (e: typeof down) => void)({ ...down, clientX: 100, clientY: 50 })
  expect([canvas.scrollLeft, canvas.scrollTop]).toEqual([140, 70])
  ;(canvas.props.onWheel as (e: unknown) => void)({ ...pointer, deltaMode: 0, deltaY: -100 })
  await nextTick()
  expect(parseInt(button(root, '适应画布').content)).toBeGreaterThan(100)
  await click(button(root, '适应画布'))
  expect(button(root, '适应画布').content).toBe('50%')
})

it('virtualizes a thousand files, sorts by size and retains only failed selections for retry', async () => {
  const confirm = vi.fn().mockResolvedValue(true)
  const files = Array.from({ length: 1200 }, (_, i) => ({
    name: i + '.png',
    size: i,
    mod_time: new Date(1000000 + i * 1000).toISOString()
  }))
  const trash = vi.fn().mockRejectedValueOnce(Error('文件被占用')).mockResolvedValue(undefined)
  const root = mount(OutputGallery, {
    instanceId: 'one',
    source: { root: '/app/output' },
    api: {
      ui: { confirm },
      fs: { listDir: async () => files, mediaFileUrl, trash }
    }
  })
  await vi.waitFor(() => expect(root.content).toContain('1199.png'))
  const thumbnail = new URL(String(root.find((node) => node.tag === 'img')?.props.src))
  expect(thumbnail.searchParams.get('path')).toBe('/app/output/1199.png')
  expect(thumbnail.searchParams.get('modified')).toBe(files[1199].mod_time)
  expect(thumbnail.searchParams.get('variant')).toBe('thumbnail')
  expect(root.find((n) => n.props['aria-setsize'] === 1200)).toBeDefined()
  expect(root.find((n) => n.props['aria-posinset'] === 300)).toBeUndefined()
  const sort = root.find((n) => n.tag === 'select')!
  ;(sort.props.onChange as (value: string) => void)('oldest')
  await nextTick()
  expect(root.content).toContain('0.png')
  ;(sort.props.onChange as (value: string) => void)('size')
  await nextTick()
  await click(button(root, '批量选择'))
  await click(button(root, '1199.png'))
  await click(button(root, '1198.png'))
  expect(root.content).toContain('已选 2 个文件')
  confirm.mockResolvedValueOnce(false)
  await click(button(root, '移至回收站'))
  expect(trash).not.toHaveBeenCalled()
  await click(button(root, '移至回收站'))
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(trash).toHaveBeenCalledTimes(2)
  expect(root.content).toContain('已选 1 个文件')
  expect(root.content).toContain('文件被占用')
  await click(button(root, '移至回收站'))
  expect(trash).toHaveBeenCalledTimes(3)
  expect(trash.mock.calls[2]).toEqual(trash.mock.calls[0])
})

it('uses indexed gallery RPC for walk mode, favorite toggling, and A/B compare', async () => {
  const rpcItems = [
    {
      path: '/comfy/output/2026-11/flux_a.webp',
      root_path: '/comfy/output',
      dir_path: '/comfy/output/2026-11',
      rel_dir: '2026-11',
      name: 'flux_a.webp',
      ext: '.webp',
      kind: 'image',
      size: 4096,
      mod_time: '2026-11-26T10:00:00Z',
      mod_time_unix: 1795687200,
      width: 1024,
      height: 1024,
      source_format: 'comfyui',
      positive: 'neon skyline',
      has_workflow: true,
      favorite: false,
      tag_ids: []
    },
    {
      path: '/comfy/output/2026-11/flux_b.png',
      root_path: '/comfy/output',
      dir_path: '/comfy/output/2026-11',
      rel_dir: '2026-11',
      name: 'flux_b.png',
      ext: '.png',
      kind: 'image',
      size: 8192,
      mod_time: '2026-11-26T09:00:00Z',
      mod_time_unix: 1795683600,
      width: 832,
      height: 1216,
      source_format: 'comfyui',
      positive: 'cyberpunk portrait',
      has_workflow: true,
      favorite: false,
      tag_ids: []
    }
  ]
  const scan = vi.fn(async (roots: string[], force = false) => {
    void roots
    void force
    return {
      total: 2,
      added: 2,
      updated: 0,
      removed: 0,
      duration_ms: 5,
      indexed_at: '2026-11-26'
    }
  })
  const query = vi.fn(async (params: { recursive?: boolean }) => {
    const recursive = Boolean(params?.recursive)
    return {
      items: recursive ? rpcItems : [rpcItems[0]],
      total: recursive ? 2 : 1,
      has_more: false,
      folders: []
    }
  })
  const facets = vi.fn(async () => ({
    total: 2,
    favorite_count: 0,
    workflow_count: 2,
    sources: [{ value: 'comfyui', count: 2 }],
    models: [{ value: 'diffusion_models/flux1-dev.safetensors', count: 2 }],
    loras: [],
    samplers: [{ value: 'euler', count: 2 }],
    tags: [{ id: 1, name: '精选', color: 'info', count: 0 }]
  }))
  const tree = vi.fn(async () => [])
  const setFavorite = vi.fn(async () => ({ ok: true }))

  const root = mount(OutputGallery, {
    instanceId: 'comfy-app',
    source: { root: '/comfy/output', describe: () => ({}) },
    api: {
      gallery: { scan, query, facets, tree, setFavorite },
      fs: { mediaFileUrl: (path: string) => path }
    }
  })

  await vi.waitFor(() => expect(root.content).toContain('flux_a.webp'))
  expect(scan).toHaveBeenCalledWith(['/comfy/output'], false)

  // Left sidebar highlights the active root via aria-current="page".
  const sidebar = root.find((n) => n.tag === 'aside' && n.props['aria-label'] === '图库导航')!
  expect(button(sidebar, '输出目录').props['aria-current']).toBe('page')

  // Fit mode & density render as distinct segmented tracks (not merged inline text).
  const fitGroup = root.find((n) => n.props['aria-label'] === '缩放适应方式')!
  const densityGroup = root.find((n) => n.props['aria-label'] === '图库密度')!
  expect(fitGroup.props['data-variant']).toBe('segmented')
  expect(densityGroup.props['data-variant']).toBe('segmented')

  // Advanced model/sampler Selects use non-empty sentinel values so labels render cleanly.
  await click(button(root, '筛选'))
  const modelSelect = root.find((n) => n.props['aria-label'] === '按模型或 LoRA 筛选')!
  const samplerSelect = root.find((n) => n.props['aria-label'] === '按采样器筛选')!
  expect(modelSelect.props.value).toBe('__all__')
  expect(samplerSelect.props.value).toBe('__all__')

  // Switch to Walk Mode (无限平铺) -> queries recursively and shows both images.
  await click(button(root, '无限平铺'))
  await vi.waitFor(() => expect(root.content).toContain('flux_b.png'))

  // Toggle favorite on first image.
  await click(button(root, '收藏 flux_a.webp'))
  expect(setFavorite).toHaveBeenCalledWith(['/comfy/output/2026-11/flux_a.webp'], true)

  // Select both images in batch mode and launch A/B Compare.
  await click(button(root, '批量选择'))
  await click(button(root, 'flux_a.webp'))
  await click(button(root, 'flux_b.png'))
  await click(button(root, '对比 (2)'))
  expect(root.find((n) => n.tag === 'dialog')?.props['aria-label']).toBe(
    '对比 flux_a.webp vs flux_b.png'
  )
})

it('resolves reveal locations using the deepest matching root across Windows and Unix paths', () => {
  expect(
    resolveRevealLocation('d:\\SD\\outputs\\txt2img-images\\2026-11-28\\0001.png', [
      { label: '输出目录', path: 'D:\\SD\\outputs' },
      { label: '文生图', path: 'D:\\SD\\outputs\\txt2img-images' }
    ])
  ).toEqual({
    rootPath: 'D:\\SD\\outputs\\txt2img-images',
    parts: ['2026-11-28']
  })

  expect(
    resolveRevealLocation('/comfy/output/top.png', [{ label: '输出目录', path: '/comfy/output' }])
  ).toEqual({
    rootPath: '/comfy/output',
    parts: []
  })
})

it('reveals a target image in a nested subfolder via OutputGallery.openFile and supports home recent creations toggle setting', async () => {
  const provide = vi.fn()
  const openTab = vi.fn(async () => {})
  const openPage = vi.fn(async () => {})
  const toastInfo = vi.fn()
  let settingsHandler: ((stored: Record<string, unknown>) => void) | undefined
  let showRecentSetting = true
  const setSetting = vi.fn(async (key: string, value: unknown) => {
    if (key === 'showRecentOnHome' && typeof value === 'boolean') {
      showRecentSetting = value
      settingsHandler?.({ showRecentOnHome: value })
    }
  })
  let registeredHomeSlot: import('@syncshio/kano-plugin-sdk').PluginUiSlot | undefined

  const nestedItem = {
    path: '/comfy/output/2026-11-28/target.png',
    root_path: '/comfy/output',
    dir_path: '/comfy/output/2026-11-28',
    rel_dir: '2026-11-28',
    name: 'target.png',
    ext: '.png',
    kind: 'image',
    size: 4096,
    mod_time: '2026-11-28T01:00:00Z',
    mod_time_unix: 1795827600,
    width: 1024,
    height: 1024,
    source_format: 'comfyui',
    positive: 'starlight',
    has_workflow: true,
    favorite: false,
    tag_ids: []
  }
  const rootItem = {
    ...nestedItem,
    path: '/comfy/output/root.png',
    dir_path: '/comfy/output',
    rel_dir: '',
    name: 'root.png',
    mod_time: '2026-11-27T12:00:00Z',
    mod_time_unix: 1795780800
  }
  const galleryApi = {
    scan: vi.fn(async () => ({
      total: 2,
      added: 0,
      updated: 0,
      removed: 0,
      duration_ms: 2,
      indexed_at: '2026-11-28'
    })),
    query: vi.fn(async (params: Record<string, unknown>) => {
      const dir = String(params?.dir ?? '')
      if (!dir && params?.recursive) {
        return { items: [nestedItem, rootItem], total: 2, has_more: false, folders: [] }
      }
      if (dir === '/comfy/output/2026-11-28') {
        return { items: [nestedItem], total: 1, has_more: false, folders: [] }
      }
      return {
        items: [rootItem],
        total: 1,
        has_more: false,
        folders: [
          {
            name: '2026-11-28',
            path: '/comfy/output/2026-11-28',
            rel_path: '2026-11-28',
            direct_count: 1,
            recursive_count: 1,
            has_children: false
          }
        ]
      }
    }),
    facets: vi.fn(async () => ({
      total: 2,
      favorite_count: 0,
      workflow_count: 2,
      sources: [],
      models: [],
      loras: [],
      samplers: [],
      tags: []
    })),
    tree: vi.fn(async () => [])
  }

  const pluginApi = {
    services: { provide },
    apps: { openTab },
    ui: { openPage, toast: { info: toastInfo, exception: vi.fn() } },
    settings: {
      get: vi.fn(async () => showRecentSetting),
      set: setSetting,
      onChange: vi.fn((handler: (stored: Record<string, unknown>) => void) => {
        settingsHandler = handler
        return { id: 'settings', dispose: vi.fn() }
      })
    },
    contribute: {
      page: vi.fn(() => ({ id: 'page', dispose: vi.fn() })),
      slot: vi.fn((slot: import('@syncshio/kano-plugin-sdk').PluginUiSlot) => {
        registeredHomeSlot = slot
        return { id: slot.id, dispose: vi.fn() }
      })
    },
    gallery: galleryApi,
    fs: { mediaFileUrl: (path: string) => path }
  } as unknown as PluginApi

  await galleryPlugin.activate!(pluginApi)

  const service = provide.mock.calls[0][1] as OutputGalleryService
  service.registerProvider!({
    pluginId: 'comfyui',
    list: () => [
      {
        appId: 'comfy-1',
        appName: 'ComfyUI',
        pluginId: 'comfyui',
        source: { root: '/comfy/output', describe: () => ({}) }
      }
    ]
  })

  expect(registeredHomeSlot?.slot).toBe('home:sections')
  await vi.waitFor(() => expect(registeredHomeSlot?.visibleWhen?.({})).toBe(true))

  // Mount the homepage recent creations slot and verify clicking the newest image opens the app tab & reveals it.
  const homeSlot = mount(registeredHomeSlot!.component, { api: pluginApi })
  await vi.waitFor(() => expect(homeSlot.content).toContain('最近创作'))
  const targetCard = homeSlot.find(
    (node) => node.tag === 'button' && node.props.title === 'ComfyUI · target.png'
  )!
  await click(targetCard)
  expect(openTab).toHaveBeenCalledWith('comfy-1', 'comfyui:outputs')

  // Mounting the gallery tab after openFile locates the nested subfolder and opens the exact image preview.
  const gallery = mount(service.page, {
    instanceId: 'comfy-1',
    source: { root: '/comfy/output', describe: () => ({}) }
  })

  await vi.waitFor(() => {
    expect(gallery.find((n) => n.tag === 'dialog')?.props['aria-label']).toBe('target.png')
  })
  expect(gallery.content).toContain('2026-11-28')

  // Calling openFile while mounted switches directly to another image.
  await click(button(gallery, '关闭'))
  expect(gallery.find((n) => n.tag === 'dialog')).toBeUndefined()

  await service.openFile!({
    appId: 'comfy-1',
    pluginId: 'comfyui',
    path: '/comfy/output/root.png',
    rootPath: '/comfy/output'
  })
  await vi.waitFor(() => {
    expect(gallery.find((n) => n.tag === 'dialog')?.props['aria-label']).toBe('root.png')
  })

  // Hiding via homepage button persists showRecentOnHome=false and immediately hides the home slot.
  await click(button(homeSlot, '在主页隐藏最近创作'))
  expect(setSetting).toHaveBeenCalledWith('showRecentOnHome', false)
  expect(registeredHomeSlot?.visibleWhen?.({})).toBe(false)
  expect(toastInfo).toHaveBeenCalledWith(
    '已隐藏主页最近创作',
    expect.stringContaining('输出图库设置'),
    expect.objectContaining({ action: expect.objectContaining({ label: '撤销' }) })
  )

  // Re-enabling via settings brings the home slot back immediately.
  await setSetting('showRecentOnHome', true)
  expect(registeredHomeSlot?.visibleWhen?.({})).toBe(true)
})
