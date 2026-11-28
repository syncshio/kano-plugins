import { expect, it, vi } from 'vitest'
import type { PluginApi, AppInstance } from '@syncshio/kano-plugin-sdk'
import {
  captureSnapshot,
  compareSnapshots,
  frozenRequirements,
  listSnapshots,
  parseSnapshot,
  prepareSnapshotForUpdate,
  restoreSnapshot,
  saveSnapshot,
  serializeSnapshot,
  trashSnapshot,
  type EnvironmentSnapshot
} from './environment-snapshots'

const app: AppInstance = {
  name: 'ComfyUI',
  pluginId: 'comfyui',
  status: 'stopped',
  path: '/app',
  pythonPath: 'venv/bin/python',
  id: 'app',
  params: { baseDirectory: '/data' }
}
const commit = 'a'.repeat(40)
it('resolves missing CPU/CUDA PyTorch wheels alongside the normal package index', () => {
  const installed = ['torchvision==0.29.0+cu130']
  const target = [...installed, 'torch==2.14.0+cu130', 'torchaudio==2.14.0+cpu', 'other==1.0+test']
  expect(frozenRequirements(installed, target).split('\n')).toEqual([
    '--find-links https://download.pytorch.org/whl/cu130/torch/',
    '--find-links https://download.pytorch.org/whl/cpu/torchaudio/',
    ...target,
    ''
  ])
})
const snap: EnvironmentSnapshot = {
  version: 1,
  created: '2026-11-21T01:00:00.000Z',
  commit,
  packages: ['z==2', 'a==1'],
  nodes: [{ name: 'Node', enabled: false, commit, url: 'https://example.com/node.git' }]
}
it('serializes stable freeze ordering and compares commits, enabled state and dependency changes', () => {
  const parsed = parseSnapshot(serializeSnapshot(snap))
  expect(parsed.packages).toEqual(['a==1', 'z==2'])
  expect(compareSnapshots(parsed, snap)).toEqual([])
  const changed = {
    ...snap,
    commit: 'b'.repeat(40),
    nodes: [{ ...snap.nodes[0], enabled: true }],
    packages: ['new==1', 'Z==3']
  }
  expect(compareSnapshots(parsed, changed)).toEqual(
    expect.arrayContaining([
      { group: 'core', kind: 'change', text: 'aaaaaaaaa → bbbbbbbbb' },
      { group: 'nodes', kind: 'change', text: expect.stringContaining('禁用') },
      { group: 'packages', kind: 'remove', text: 'a==1' },
      { group: 'packages', kind: 'add', text: 'new==1' },
      { group: 'packages', kind: 'change', text: 'z==2 → Z==3' }
    ])
  )
  expect(() =>
    parseSnapshot(serializeSnapshot({ ...snap, nodes: [{ ...snap.nodes[0], name: '../node' }] }))
  ).toThrow('快照格式')
})
it('persists optional notes, lists older snapshots and keeps unreadable entries individually removable', async () => {
  const dir = '/app/.kano/snapshots'
  const data = new Map([
    [dir + '/old.json', serializeSnapshot(snap)],
    [dir + '/broken.json', '{']
  ])
  const trash = vi.fn(async (path: string) => {
    data.delete(path)
  })
  const api = {
    git: {
      batchGetRepoBasicInfo: async () => [
        { path: app.path, info: { current_commit: { hash: commit } } }
      ]
    },
    python: {
      freeze: async () => ''
    },
    fs: {
      mkdir: vi.fn(),
      exists: async (path: string) => path === dir,
      listDir: async () =>
        [...data.keys()].map((path) => ({ name: path.slice(dir.length + 1), is_dir: false })),
      readFile: async (path: string) => data.get(path),
      writeFile: async (path: string, content: string) => data.set(path, content),
      rename: async (from: string, to: string) => {
        data.set(to, data.get(from)!)
        data.delete(from)
      },
      trash
    }
  } as unknown as PluginApi
  const file = await saveSnapshot(api, app, '  更新前  ')
  expect(await listSnapshots(api, app)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ file, note: '更新前' }),
      expect.objectContaining({ file: 'old.json', created: snap.created }),
      expect.objectContaining({ file: 'broken.json', error: expect.any(String) })
    ])
  )
  await expect(trashSnapshot(api, app, '../old.json')).rejects.toThrow('有效快照')
  await trashSnapshot(api, app, 'broken.json')
  expect(trash.mock.calls).toEqual([[dir + '/broken.json']])
  expect(await listSnapshots(api, app)).toHaveLength(2)
})
it('captures disabled and non-git nodes from the configured executor and uses the selected Python', async () => {
  const freeze = vi.fn(async () => 'z==2\na==1\n')
  const batchGetRepoBasicInfo = vi.fn(async () => [
    { path: '/app', info: { current_commit: { hash: commit } } },
    {
      path: '/data/custom_nodes/Node.disabled',
      info: { current_commit: { hash: commit }, remote_url: snap.nodes[0].url }
    }
  ])
  const api = {
    git: { batchGetRepoBasicInfo },
    python: { freeze },
    fs: {
      exists: vi.fn(async () => true),
      listDir: vi.fn(async () => [
        { name: 'Node.disabled', is_dir: true },
        { name: 'helper.py', is_dir: false },
        { name: 'README.md', is_dir: false }
      ])
    }
  } as unknown as PluginApi
  const s = await captureSnapshot(api, app)
  expect(s.nodes).toEqual(
    expect.arrayContaining([
      snap.nodes[0],
      { name: 'helper.py', enabled: true, url: '', commit: '' }
    ])
  )
  expect(s.nodes).toHaveLength(2)
  expect(freeze).toHaveBeenCalledWith('/app/venv/bin/python')
})
it('declines a restore while the executor reports an active app', async () => {
  const api = { apps: { getRuntime: () => ({ status: 'running' }) } } as unknown as PluginApi
  await expect(restoreSnapshot(api, app, snap)).rejects.toThrow('停止')
})
it('restores tracked nodes, archives extras and syncs the selected interpreter before checking the result', async () => {
  let core = 'b'.repeat(40)
  let nodeCommit = core
  let filename = 'Node'
  let hasExtra = true
  let freeze = 'extra==1\n'
  let requirements = ''
  const rename = vi.fn(async (from: string, to: string) => {
    if (from.endsWith('extra.py')) hasExtra = false
    else filename = to.slice(to.lastIndexOf('/') + 1)
  })
  const syncFrozen = vi.fn(async () => {
    freeze = requirements
  })
  const api = {
    apps: {
      getRuntime: () => ({ status: 'stopped' }),
      list: () => [{ ...app, pythonPackageIndex: 'https://mirror.example/simple' }]
    },
    git: {
      batchGetRepoBasicInfo: vi.fn(async () => [
        { path: app.path, info: { current_commit: { hash: core } } },
        {
          path: '/data/custom_nodes/' + filename,
          info: { current_commit: { hash: nodeCommit }, remote_url: snap.nodes[0].url }
        }
      ]),
      checkout: vi.fn(async (path: string, ref: string) => {
        if (path === app.path) core = ref
        else nodeCommit = ref
        return { hash: ref }
      })
    },
    python: {
      freeze: vi.fn(async () => freeze),
      syncFrozen
    },
    fs: {
      exists: async () => true,
      mkdir: vi.fn(),
      rename,
      listDir: async () => [
        { name: filename, is_dir: true },
        ...(hasExtra ? [{ name: 'extra.py', is_dir: false }] : [])
      ],
      writeFile: async (_file: string, content: string) => {
        requirements = content
      }
    }
  } as unknown as PluginApi
  await restoreSnapshot(api, { ...app, pythonPackageIndex: 'https://mirror.example/simple' }, snap)
  expect(rename).toHaveBeenCalledWith(
    '/data/custom_nodes/extra.py',
    expect.stringMatching(/\.kano\/restore-.*\/previous\/extra\.py$/)
  )
  expect(syncFrozen).toHaveBeenCalledWith(
    expect.objectContaining({
      pythonPath: '/app/venv/bin/python',
      index: 'https://mirror.example/simple',
      timeoutMs: 1_800_000
    })
  )
  expect(compareSnapshots(await captureSnapshot(api, app), snap)).toEqual([])
})

it('refuses an old comparison after an interpreter or base directory change and holds restores during an update', async () => {
  const api = {
    apps: { getRuntime: () => ({ status: 'stopped' }), list: () => [app] }
  } as unknown as PluginApi
  await expect(restoreSnapshot(api, { ...app, pythonPath: '/other/python' }, snap)).rejects.toThrow(
    '重新查看差异'
  )
  await expect(
    restoreSnapshot(api, { ...app, params: { baseDirectory: '/changed' } }, snap)
  ).rejects.toThrow('重新查看差异')
  const release = await prepareSnapshotForUpdate(api, app, false)
  try {
    await expect(restoreSnapshot(api, app, snap)).rejects.toThrow('正在更新')
  } finally {
    release()
  }
})
