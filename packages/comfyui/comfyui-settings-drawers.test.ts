import { h, nextTick, reactive, type SetupContext } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import {
  button,
  click,
  mount,
  cleanupMountedPluginComponents,
  type HostNode
} from '@syncshio/kano-plugin-sdk/testing'
import SharedModelSettings from './SharedModelSettings.vue'
import EnvironmentSnapshots from './EnvironmentSnapshots.vue'
import type { SharedModelRoot } from './shared-models'

vi.mock('@syncshio/kano-plugin-sdk/host', async (load) => ({
  ...(await load<typeof import('@syncshio/kano-plugin-sdk/host')>()),
  Button: {
    props: ['label', 'badge'],
    setup:
      (p: { label?: string; badge?: string }, { slots }: SetupContext) =>
      () =>
        h('button', slots.default?.() ?? [p.label, p.badge])
  },
  InspectorDrawer: {
    props: ['visible', 'title'],
    emits: ['update:visible', 'after-hide'],
    setup:
      (p: { visible: boolean; title: string }, { emit, slots }: SetupContext) =>
      () =>
        p.visible
          ? h('aside', [
              p.title,
              slots.default?.(),
              h(
                'button',
                {
                  onClick: () => {
                    emit('update:visible', false)
                    emit('after-hide')
                  }
                },
                '关闭'
              )
            ])
          : null
  },
  InputText: {
    props: ['modelValue'],
    setup: (p: { modelValue: string }) => () => h('input', { value: p.modelValue })
  },
  ToggleSwitch: {
    props: ['inputId', 'modelValue'],
    setup:
      (p: { inputId: string; modelValue: boolean }, { emit }: SetupContext) =>
      () =>
        h('button', {
          id: p.inputId,
          role: 'switch',
          'aria-checked': p.modelValue,
          onClick: () => emit('update:modelValue', !p.modelValue)
        })
  },
  Select: { render: () => h('select') },
  ConfirmDialog: { render: () => null }
}))

afterEach(() => cleanupMountedPluginComponents())

async function openDrawer(trigger: HostNode) {
  const focus = vi.fn()
  const activate = trigger.props.onClick as (event: { currentTarget: HostNode }) => void
  activate({ currentTarget: Object.assign(trigger, { focus }) })
  await nextTick()
  return focus
}

it('manages references in the shared-directory drawer and keeps the toolbar count in sync', async () => {
  const app = reactive({
    id: 'comfy',
    path: '/workspace',
    status: 'stopped',
    params: { sharedModelRoots: [] as SharedModelRoot[] }
  })
  const fsApi = {
    isDir: vi.fn(async () => true),
    exists: vi.fn(async () => false),
    mkdir: vi.fn(),
    writeFile: vi.fn()
  }
  const setParam = vi.fn(async (_id: string, _key: string, roots: SharedModelRoot[]) => {
    app.params.sharedModelRoots = roots
  })
  const api = {
    apps: { list: () => [], setParam },
    services: { list: () => [] },
    fs: fsApi,
    ui: { openDirectory: vi.fn(async () => '/shared'), toast: { success: vi.fn(), error: vi.fn() } }
  }
  const root = mount(SharedModelSettings, { app, api })
  expect(root.find((n) => n.tag === 'form')).toBeUndefined()
  expect(button(root, '共享目录').content.trim()).toBe('共享目录')
  const focus = await openDrawer(button(root, '共享目录'))
  const drawer = root.find((n) => n.tag === 'aside')!
  expect(drawer.content).toContain('尚未引用外部共享目录。')
  await click(button(drawer, '浏览…'))
  expect(drawer.find((n) => n.tag === 'input')?.props.value).toBe('/shared')
  const submit = drawer.find((n) => n.tag === 'form')!.props.onSubmit as (
    event: Event
  ) => Promise<void>
  await submit(new Event('submit'))
  await nextTick()
  expect(setParam).toHaveBeenCalledWith('comfy', 'sharedModelRoots', [
    { path: '/shared', label: '/shared', layout: 'comfyui' }
  ])
  expect(fsApi.writeFile).toHaveBeenCalledWith(
    '/workspace/.kano/extra_model_paths.yaml',
    expect.stringContaining('/shared')
  )
  await click(button(drawer, '关闭'))
  expect(focus).toHaveBeenCalledOnce()
  expect(root.find((n) => n.tag === 'input')).toBeUndefined()
  await click(button(root, '共享目录，已配置 1 个'))
  await click(button(root, '移除引用 /shared'))
  expect(setParam).toHaveBeenLastCalledWith('comfy', 'sharedModelRoots', [])
  expect(button(root, '共享目录').props['aria-label']).toBe('共享目录')
})

it('shows the automatic-snapshot switch inside the drawer and reports save errors there', async () => {
  const app = reactive({
    id: 'comfy',
    path: '/workspace',
    status: 'stopped',
    params: { snapshotBeforeUpdate: false }
  })
  const setParam = vi.fn(async (_id: string, _key: string, value: boolean) => {
    app.params.snapshotBeforeUpdate = value
  })
  const exists = vi.fn(async () => false)
  const root = mount(EnvironmentSnapshots, {
    app,
    api: { apps: { setParam }, fs: { exists } }
  })
  expect(root.find((n) => n.props.role === 'switch')).toBeUndefined()
  expect(exists).not.toHaveBeenCalled()
  const focus = await openDrawer(button(root, '环境快照'))
  const drawer = root.find((n) => n.tag === 'aside')!
  await vi.waitFor(() => expect(drawer.content).toContain('尚未保存环境快照'))
  const toggle = drawer.find((n) => n.props.role === 'switch')!
  expect(
    drawer.find((n) => n.tag === 'label' && n.content === '更新前自动保存快照')?.props.for
  ).toBe(toggle.props.id)
  await click(toggle)
  expect(setParam).toHaveBeenCalledWith('comfy', 'snapshotBeforeUpdate', true)
  expect(toggle.props['aria-checked']).toBe(true)
  setParam.mockRejectedValueOnce(new Error('保存失败'))
  await click(toggle)
  await vi.waitFor(() =>
    expect(drawer.find((n) => n.props.role === 'alert')?.content).toContain('保存失败')
  )
  expect(toggle.props['aria-checked']).toBe(true)
  await click(button(drawer, '关闭'))
  expect(focus).toHaveBeenCalledOnce()
  expect(root.find((n) => n.props.role === 'switch')).toBeUndefined()
})
