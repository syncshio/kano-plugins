import { expect, it, vi } from 'vitest'
import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import {
  captureSnapshot,
  compareSnapshots,
  restoreSnapshot,
  type EnvironmentSnapshot
} from './environment-snapshots'

it('stages missing Git nodes and retries an interrupted replacement without losing the old checkout', async () => {
  const app: AppInstance = {
    id: 'comfy',
    name: 'ComfyUI',
    path: '/app',
    pluginId: 'comfyui',
    status: 'stopped',
    pythonPath: '/venv/bin/python',
    params: { baseDirectory: '/data' }
  }
  const root = '/data/custom_nodes/'
  const hash = 'a'.repeat(40)
  const target: EnvironmentSnapshot = {
    version: 1,
    created: new Date().toISOString(),
    commit: hash,
    packages: [],
    nodes: ['A', 'B'].map((name) => ({
      name,
      url: 'https://example.test/' + name,
      commit: hash,
      enabled: false
    }))
  }
  type Repo = { url: string; commit: string }
  const original = { url: 'https://example.test/original-A', commit: 'b'.repeat(40) }
  const repos = new Map<string, Repo>([
    [app.path, { url: 'core', commit: hash }],
    [root + 'A', original]
  ])
  const requireRepo = (path: string) => {
    const repo = repos.get(path)
    if (!repo) throw new Error('Missing checkout: ' + path)
    return repo
  }
  const clone = vi.fn(async (url: string, path: string) => {
    if (repos.has(path)) throw new Error('checkout exists')
    repos.set(path, { url, commit: 'c'.repeat(40) })
    return { path, commit: { hash: 'c'.repeat(40) } }
  })
  let failInstall = true
  const api = {
    apps: { getRuntime: () => ({ status: 'stopped' }), list: () => [app] },
    git: {
      batchGetRepoBasicInfo: vi.fn(async (paths: string[]) =>
        paths.map((path) => {
          const repo = requireRepo(path)
          return { path, info: { remote_url: repo.url, current_commit: { hash: repo.commit } } }
        })
      ),
      clone,
      checkout: vi.fn(async (path: string, ref: string) => {
        requireRepo(path).commit = ref
        return { hash: ref }
      })
    },
    python: {
      freeze: vi.fn(async () => '')
    },
    fs: {
      mkdir: vi.fn(),
      exists: async (path: string) =>
        path === root.slice(0, -1) || (path.endsWith('/.git') && repos.has(path.slice(0, -5))),
      listDir: async () =>
        [...repos.keys()]
          .filter((path) => path.startsWith(root))
          .map((path) => ({ name: path.slice(root.length), is_dir: true })),
      rename: async (from: string, to: string) => {
        if (to === root + 'B.disabled' && failInstall) throw new Error('rename failed')
        if (repos.has(to)) throw new Error('destination exists')
        repos.set(to, requireRepo(from))
        repos.delete(from)
      }
    }
  } as unknown as PluginApi

  await expect(restoreSnapshot(api, app, target)).rejects.toThrow('rename failed')
  const archived = [...repos].filter(([path]) => path.endsWith('/previous/A'))
  expect(archived).toHaveLength(1)
  expect(archived[0][1]).toEqual(original)
  expect(requireRepo(root + 'A.disabled')).toEqual({ url: target.nodes[0].url, commit: hash })
  failInstall = false
  await restoreSnapshot(api, app, target)
  expect(compareSnapshots(await captureSnapshot(api, app), target)).toEqual([])
  expect(repos.get(archived[0][0])).toEqual(original)
  expect(clone.mock.calls.map(([url]) => url)).toEqual([
    target.nodes[0].url,
    target.nodes[1].url,
    target.nodes[1].url
  ])
})
