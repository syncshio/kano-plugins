import { describe, expect, it, vi } from 'vitest'
import type { PluginApi } from '@syncshio/kano-plugin-sdk'
import { createGitMirrorController } from './state'

function createMockPluginApi(overrides?: {
  initialSettings?: Record<string, unknown>
  httpGet?: ReturnType<typeof vi.fn>
}) {
  const settingsStore: Record<string, unknown> = {
    enabled: true,
    useOfficialCatalog: true,
    fallbackToOrigin: true,
    githubMirrorPrefix: '',
    rawMirrorPrefix: '',
    ...overrides?.initialSettings
  }
  const storageStore = new Map<string, unknown>()
  const changeListeners: Array<(all: Record<string, unknown>) => void> = []
  const httpGet = overrides?.httpGet ?? vi.fn()

  const api = {
    onDispose: vi.fn(),
    settings: {
      getAll: vi.fn(async () => ({ ...settingsStore })),
      get: vi.fn(async (id: string) => settingsStore[id]),
      set: vi.fn(async (id: string, value: unknown) => {
        settingsStore[id] = value
        const snapshot = { ...settingsStore }
        for (const listener of changeListeners) listener(snapshot)
      }),
      onChange: vi.fn((cb: (all: Record<string, unknown>) => void) => {
        changeListeners.push(cb)
        return { dispose: vi.fn() }
      })
    },
    storage: {
      get: vi.fn(async (key: string) => storageStore.get(key) ?? null),
      set: vi.fn(async (key: string, value: unknown) => {
        storageStore.set(key, value)
      }),
      delete: vi.fn(async (key: string) => {
        storageStore.delete(key)
      })
    },
    http: {
      get: httpGet
    },
    ui: {
      toast: {
        exception: vi.fn()
      }
    }
  } as unknown as PluginApi

  return { api, settingsStore, storageStore, httpGet }
}

describe('git-mirror controller state', () => {
  it('validates prefix URLs and saves both prefixes sequentially without clobbering', async () => {
    const { api, settingsStore } = createMockPluginApi()
    const controller = createGitMirrorController(api)

    expect(await controller.savePrefixes('ghfast.top', '')).toBeTruthy()
    expect(api.settings.set).not.toHaveBeenCalled()

    expect(
      await controller.savePrefixes('https://ghfast.top', 'https://raw.kkgithub.com')
    ).toBeNull()
    expect(controller.githubMirrorPrefix.value).toBe('https://ghfast.top')
    expect(controller.rawMirrorPrefix.value).toBe('https://raw.kkgithub.com')
    expect(settingsStore.githubMirrorPrefix).toBe('https://ghfast.top')
    expect(settingsStore.rawMirrorPrefix).toBe('https://raw.kkgithub.com')
  })

  it('probes prefix mirrors without appending .git/info/refs and rejects HTML login pages on repo probes', async () => {
    const httpGet = vi
      .fn()
      .mockResolvedValueOnce({
        status_code: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
        body: '<!DOCTYPE html><html><title>Sign in</title></html>'
      })
      .mockResolvedValueOnce({
        status_code: 200,
        headers: { 'content-type': 'application/x-git-upload-pack-advertisement' },
        body: '001e# service=git-upload-pack\n0000'
      })
      .mockResolvedValueOnce({
        status_code: 200,
        headers: { 'content-type': 'text/html' },
        body: '<html>ok</html>'
      })

    const { api } = createMockPluginApi({ httpGet })
    const controller = createGitMirrorController(api)

    const loginRedirect = await controller.probeMirror(
      'https://jihulab.com/private/repo.git',
      'repo'
    )
    expect(loginRedirect.ok).toBe(false)
    expect(httpGet).toHaveBeenNthCalledWith(
      1,
      'https://jihulab.com/private/repo.git/info/refs?service=git-upload-pack',
      { timeout: 8 }
    )

    const validRepo = await controller.probeMirror(
      'https://jihulab.com/hanamizuki/comfyui.git',
      'repo'
    )
    expect(validRepo.ok).toBe(true)

    const prefixProbe = await controller.probeMirror(
      'https://ghfast.top/https://github.com/',
      'prefix'
    )
    expect(prefixProbe.ok).toBe(true)
    expect(httpGet).toHaveBeenNthCalledWith(3, 'https://ghfast.top', { timeout: 8 })
  })
})
