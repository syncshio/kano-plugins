import { expect, it, vi } from 'vitest'
import {
  SharedModelDirectories,
  type AppInstance,
  type AppPluginApi,
  type SharedModelDirectoriesService
} from '@syncshio/kano-plugin-sdk'
import { sdWebuiPlugin } from './index'

vi.mock('@syncshio/kano-plugin-sdk/host', () => ({ buildLocalWebviewUrl: vi.fn() }))

it('opens the internal market for the selected app and exposes its SD model layout', async () => {
  const app = { id: 'forge', name: 'Forge', path: '/forge' } as AppInstance
  const openMarket = vi.fn(async () => {})
  const provide = vi.fn()
  const api = {
    app: { id: 'forge', pluginId: 'sd-webui' },
    apps: { list: () => [app] },
    models: { openMarket },
    services: { provide, watch: vi.fn(() => ({ id: 'watch', dispose: vi.fn() })) }
  } as unknown as AppPluginApi
  const action = sdWebuiPlugin.app?.actions?.find((action) => action.id === 'model-market')
  expect(action?.run).toBeTypeOf('function')
  await action!.run!(app, api)
  expect(openMarket).toHaveBeenCalledExactlyOnceWith('', 'forge')
  await sdWebuiPlugin.activate?.(api)
  expect(provide.mock.calls[0]?.[0]).toBe(SharedModelDirectories)
  const shared = provide.mock.calls[0]?.[1] as SharedModelDirectoriesService
  expect(shared.list()).toEqual([
    { appId: 'forge', name: 'Forge', path: '/forge', layout: 'sd-webui' }
  ])
})
