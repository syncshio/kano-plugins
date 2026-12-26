import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h, nextTick, type SetupContext } from 'vue'
import type { PluginApi, PluginHardwareSnapshot } from '@syncshio/kano-plugin-sdk'
import { HostNode, renderer, click, button } from '@syncshio/kano-plugin-sdk/testing'
import TitlebarHardwareWidget from './TitlebarHardwareWidget.vue'

vi.mock('@syncshio/kano-plugin-sdk/host', () => ({
  Button: {
    props: ['label'],
    setup:
      (props: { label?: string }, { slots }: SetupContext) =>
      () =>
        h('button', props.label || slots.default?.())
  },
  CapacityMeter: {
    props: ['label', 'percent'],
    setup: (p: { label: string; percent: number }) => () =>
      h('meter', { 'aria-label': p.label, value: p.percent })
  },
  Checkbox: 'checkbox',
  KanoIcon: () => null
}))

const gb = 1024 ** 3
const sample: PluginHardwareSnapshot = {
  serverId: 'ssh-fixture',
  serverName: '远程渲染机',
  isRemote: true,
  connected: true,
  updatedAt: 1700000000000,
  cpuPercent: 0,
  memory: { usedBytes: 16 * gb, totalBytes: 64 * gb, usedPercent: 25 },
  gpus: [
    { id: 'a', name: '卡 A', vramUsedBytes: 0, vramTotalBytes: 8 * gb, vramUsedPercent: 0 },
    {
      id: 'b',
      name: '卡 B',
      vramUsedBytes: 7 * gb,
      vramTotalBytes: 8 * gb,
      vramUsedPercent: 87.5,
      utilizationPercent: 46,
      temperatureC: 64,
      powerWatts: 140
    }
  ]
}
const unmounts: Array<() => void> = []
beforeEach(() => vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 900 })))
afterEach(() => {
  unmounts.splice(0).forEach((dispose) => dispose())
  vi.unstubAllGlobals()
})
function fixture(initialSettings = Promise.resolve<Record<string, unknown>>({})) {
  const root = new HostNode('root')
  const disposeHardware = vi.fn()
  const disposeSettings = vi.fn()
  let sampleChanged!: (sample: PluginHardwareSnapshot | null) => void
  let settingsChanged!: (values: Record<string, unknown>) => void
  const api = {
    system: {
      observeHardware(fn: typeof sampleChanged) {
        sampleChanged = fn
        fn(sample)
        return { id: 'hardware', dispose: disposeHardware }
      },
      refresh: vi.fn().mockResolvedValue(undefined)
    },
    settings: {
      getAll: () => initialSettings,
      onChange(fn: typeof settingsChanged) {
        settingsChanged = fn
        return { id: 'settings', dispose: disposeSettings }
      },
      set: vi.fn(async (key: string, value: unknown) => settingsChanged({ [key]: value }))
    },
    ui: { openServerManager: vi.fn().mockResolvedValue(undefined) }
  }
  const app = renderer.createApp(TitlebarHardwareWidget, { api: api as unknown as PluginApi })
  app.mount(root)
  unmounts.push(() => app.unmount())
  const trigger = root.find((n) => n.tag === 'button' && !!n.props.popovertarget)!
  return { root, api, trigger, sampleChanged, settingsChanged, disposeHardware, disposeSettings }
}

it('subscribes to the current executor, respects thresholds and releases both observers on removal', async () => {
  const f = fixture()
  expect(f.trigger.content).toBe('VRAM 7/8G · GPU 46%')
  const dot = f.trigger.find((n) => n.props['aria-hidden'] === 'true')!
  expect(dot.props.class).toContain('bg-warning-dot')
  const publish = async (percent: number) => {
    f.sampleChanged({ ...sample, gpus: [{ ...sample.gpus[1], vramUsedPercent: percent }] })
    await nextTick()
  }
  await publish(80)
  expect(dot.props.class).toContain('bg-text-muted')
  await publish(92)
  expect(dot.props.class).toContain('bg-warning-dot')
  await publish(92.1)
  expect(dot.props.class).toContain('bg-danger-dot')
  f.sampleChanged({ ...sample, connected: false })
  await nextTick()
  expect(f.trigger.content).toBe('已断开')
  f.sampleChanged(null)
  await nextTick()
  expect(f.trigger.content).toBe('等待读数')
  unmounts.pop()!()
  expect(f.disposeHardware).toHaveBeenCalledTimes(1)
  expect(f.disposeSettings).toHaveBeenCalledTimes(1)
})

it('applies fresh preferences ahead of a delayed read and falls back to RAM or CPU without a GPU', async () => {
  let finish!: (values: Record<string, unknown>) => void
  const initial = new Promise<Record<string, unknown>>((resolve) => {
    finish = resolve
  })
  const f = fixture(initial)
  f.settingsChanged({ showVram: false, showGpuUtil: false, showTemp: true, showRam: true })
  finish({ showVram: true })
  await initial
  await nextTick()
  expect(f.trigger.content).toBe('64°C · RAM 16/64G')
  f.settingsChanged({ showVram: true, showRam: false })
  f.sampleChanged({ ...sample, gpus: [] })
  await nextTick()
  expect(f.trigger.content).toBe('RAM 16/64G')
  f.sampleChanged({
    ...sample,
    gpus: [],
    memory: { usedBytes: null, totalBytes: null, usedPercent: null }
  })
  await nextTick()
  expect(f.trigger.content).toBe('CPU 0%')
  f.settingsChanged({ showVram: false, showGpuUtil: false, showRam: false, showTemp: false })
  await nextTick()
  expect(f.trigger.props['aria-label']).toBe('硬件状态')
})

it('opens an anchored native popover with every GPU, capacity meters, refresh, settings and server navigation', async () => {
  const f = fixture()
  const panel = f.root.find((n) => n.props.role === 'dialog')!
  expect(panel.props.id).toBe(f.trigger.props.popovertarget)
  expect(panel.props.popover).toBe('auto')
  const hide = vi.fn()
  Object.assign(panel, { getBoundingClientRect: () => ({ width: 320 }), hidePopover: hide })
  Object.assign(f.trigger.parent!, {
    getBoundingClientRect: () => ({ left: 520, bottom: 34, right: 790 })
  })
  const toggle = panel.props.onToggle as (event: { newState: string }) => void
  toggle({ newState: 'open' })
  await nextTick()
  expect(f.trigger.props['aria-expanded']).toBe(true)
  expect(panel.props.style).toMatchObject({ left: '520px', top: '40px' })
  expect(panel.content).toContain('远程渲染机')
  expect(panel.content).toContain('卡 A')
  expect(panel.content).toContain('温度 64°C')
  expect(panel.content).toContain('功耗 140 W')
  expect(
    panel.find((n) => n.tag === 'meter' && n.props['aria-label'] === '卡 B 显存')?.props.value
  ).toBe(87.5)
  expect(
    panel.find((n) => n.tag === 'meter' && n.props['aria-label'] === '内存')?.props.value
  ).toBe(25)
  f.api.system.refresh.mockRejectedValueOnce(Error('执行端未连接'))
  await click(button(panel, '刷新硬件状态'))
  expect(panel.find((n) => n.props.role === 'alert')?.content).toBe('执行端未连接')
  await click(button(panel, '刷新硬件状态'))
  expect(panel.find((n) => n.props.role === 'alert')).toBeUndefined()
  const ram = panel
    .find((n) => n.tag === 'label' && n.content.trim() === '内存用量')!
    .find((n) => n.tag === 'checkbox')!
  await (ram.props['onUpdate:modelValue'] as (value: boolean) => Promise<void>)(true)
  await nextTick()
  expect(f.api.settings.set).toHaveBeenCalledExactlyOnceWith('showRam', true)
  expect(f.trigger.content).toContain('RAM 16/64G')
  await click(button(panel, '管理服务器与硬件'))
  expect(f.api.ui.openServerManager).toHaveBeenCalledTimes(1)
  expect(hide).toHaveBeenCalledTimes(1)
  toggle({ newState: 'closed' })
  await nextTick()
  expect(f.trigger.props['aria-expanded']).toBe(false)
})

it('progressively degrades the titlebar pill as available slot width narrows', async () => {
  let resize!: (entries: Array<{ contentRect: { width: number } }>) => void
  Object.defineProperty(HostNode.prototype, 'parentElement', {
    configurable: true,
    get() {
      return this.parent
    }
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: typeof resize) {
        resize = cb
      }
      observe() {}
      disconnect() {}
    }
  )
  try {
    const f = fixture()
    expect(f.trigger.content).toBe('VRAM 7/8G · GPU 46%')
    resize([{ contentRect: { width: 120 } }])
    await nextTick()
    expect(f.trigger.content).toBe('VRAM 7/8G')
    expect(f.trigger.props['aria-label']).toContain('GPU 46%')
    resize([{ contentRect: { width: 64 } }])
    await nextTick()
    expect(f.trigger.content.trim()).toBe('')
    expect(f.trigger.props['aria-label']).toContain('VRAM 7/8G')
    resize([{ contentRect: { width: 220 } }])
    await nextTick()
    expect(f.trigger.content).toBe('VRAM 7/8G · GPU 46%')
  } finally {
    Reflect.deleteProperty(HostNode.prototype, 'parentElement')
  }
})

it('prefers the discrete primary compute GPU over a busier integrated GPU and supports manual pinning', async () => {
  const f = fixture()
  const panel = f.root.find((n) => n.props.role === 'dialog')!
  f.sampleChanged({
    ...sample,
    gpus: [
      {
        id: 'amd-0',
        name: 'AMD Radeon(TM) 780M Graphics',
        vendor: 'amd',
        vramUsedBytes: 5.6 * gb,
        vramTotalBytes: 6 * gb,
        vramUsedPercent: 93.3
      },
      {
        id: 'nvidia-1',
        name: 'NVIDIA GeForce RTX 4060 Laptop GPU',
        vendor: 'nvidia',
        vramUsedBytes: 1 * gb,
        vramTotalBytes: 8 * gb,
        vramUsedPercent: 12.5,
        utilizationPercent: 15
      }
    ]
  })
  await nextTick()
  expect(f.trigger.content).toBe('VRAM 1/8G · GPU 15%')
  expect(f.trigger.props.title).toContain('RTX 4060')

  await click(button(panel, '在顶栏固定显示 AMD Radeon(TM) 780M Graphics'))
  expect(f.trigger.content).toBe('VRAM 5.6/6G')
  await click(button(panel, '取消固定 AMD Radeon(TM) 780M Graphics，恢复自动选择'))
  expect(f.trigger.content).toBe('VRAM 1/8G · GPU 15%')

  // Same vendor: higher total VRAM discrete GPU beats a busier iGPU.
  f.sampleChanged({
    ...sample,
    gpus: [
      {
        id: 'amd-0',
        name: 'AMD Radeon(TM) 780M Graphics',
        vramUsedBytes: 5.6 * gb,
        vramTotalBytes: 6 * gb,
        vramUsedPercent: 93.3
      },
      {
        id: 'amd-1',
        name: 'AMD Radeon RX 9070 XT',
        vramUsedBytes: 2 * gb,
        vramTotalBytes: 16 * gb,
        vramUsedPercent: 12.5
      }
    ]
  })
  await nextTick()
  expect(f.trigger.content).toBe('VRAM 2/16G')

  // Switching server clears any pinned GPU selection.
  await click(button(panel, '在顶栏固定显示 AMD Radeon(TM) 780M Graphics'))
  expect(f.trigger.content).toBe('VRAM 5.6/6G')
  f.sampleChanged({
    ...sample,
    serverId: 'other-server',
    gpus: [
      {
        id: 'amd-0',
        name: 'AMD Radeon(TM) 780M Graphics',
        vramUsedBytes: 5.6 * gb,
        vramTotalBytes: 6 * gb,
        vramUsedPercent: 93.3
      },
      {
        id: 'amd-1',
        name: 'AMD Radeon RX 9070 XT',
        vramUsedBytes: 2 * gb,
        vramTotalBytes: 16 * gb,
        vramUsedPercent: 12.5
      }
    ]
  })
  await nextTick()
  expect(f.trigger.content).toBe('VRAM 2/16G')
})

it('falls back to RAM in the titlebar when detected GPUs report total VRAM without live usage', async () => {
  const f = fixture()
  const panel = f.root.find((n) => n.props.role === 'dialog')!
  f.sampleChanged({
    ...sample,
    gpus: [
      {
        id: 'amd-0',
        name: 'AMD Radeon(TM) 780M Graphics',
        vendor: 'amd',
        vramUsedBytes: null,
        vramTotalBytes: 6 * gb,
        vramUsedPercent: null
      }
    ]
  })
  await nextTick()
  expect(f.trigger.content).toBe('RAM 16/64G')
  expect(panel.content).toContain('AMD Radeon(TM) 780M Graphics')
  expect(panel.content).toContain('6 GiB')
  expect(
    panel.find(
      (n) => n.tag === 'meter' && n.props['aria-label'] === 'AMD Radeon(TM) 780M Graphics 显存'
    )
  ).toBeUndefined()
})
