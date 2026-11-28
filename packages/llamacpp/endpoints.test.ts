import { expect, it, vi } from 'vitest'
import { listInferenceEndpoints } from './endpoints'
import type { AppInstance } from '@syncshio/kano-plugin-sdk'
vi.mock('./launch', () => ({
  serverUrl: ({ port }: { port: number }) => 'http://127.0.0.1:' + port
}))
it('advertises live and configured endpoints without credentials', () => {
  const app: AppInstance = {
    id: 'a',
    name: 'configured',
    pluginId: 'llamacpp',
    path: '/a',
    params: { port: 9001, apiKey: 'secret' },
    status: 'stopped'
  }
  const live = { ...app, id: 'b', status: 'running' as const, webUrl: 'http://localhost:9002' }
  expect(listInferenceEndpoints([app, live])).toEqual([
    {
      id: 'a',
      name: 'configured',
      status: 'stopped',
      baseURL: 'http://127.0.0.1:9001/v1',
      requiresApiKey: true
    },
    {
      id: 'b',
      name: 'configured',
      status: 'running',
      baseURL: 'http://localhost:9002/v1',
      requiresApiKey: true
    }
  ])
})
