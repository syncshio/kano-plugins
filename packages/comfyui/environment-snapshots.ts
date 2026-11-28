import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import { resolvePath } from '@syncshio/kano-plugin-sdk/host'

export interface SnapshotNode {
  name: string
  enabled: boolean
  url: string
  commit: string
}
export interface EnvironmentSnapshot {
  version: 1
  created: string
  note?: string
  commit: string
  nodes: SnapshotNode[]
  packages: string[]
}
const hash = /^(?:[a-f\d]{40}|[a-f\d]{64})$/i
const validName = (name: unknown): name is string =>
  typeof name === 'string' &&
  !!name &&
  !/[<>:"/\\|?*]/u.test(name) &&
  ![...name].some((c) => c.charCodeAt(0) < 32) &&
  !/[. ]$/.test(name) &&
  !name.startsWith('.')
const snapshotDir = (app: AppInstance) => resolvePath(app.path, '.kano/snapshots')
const baseDir = (app: AppInstance) =>
  resolvePath(app.path, String(app.params.baseDirectory || app.path))
const nodeDir = (app: AppInstance) => resolvePath(baseDir(app), 'custom_nodes')
const entryName = (node: SnapshotNode) => node.name + (node.enabled ? '' : '.disabled')
const longOperation = { timeoutMs: 30 * 60 * 1000 }

export function snapshotInterpreter(app: AppInstance) {
  const path = app.pythonPath || app.params.pythonPath
  if (typeof path !== 'string' || !path.trim()) throw new Error('请先为当前应用选择 Python 解释器')
  return resolvePath(app.path, path)
}

export const snapshotTargetKey = (app: AppInstance) =>
  JSON.stringify([
    app.id,
    app.path,
    baseDir(app),
    app.pythonPath || app.params.pythonPath || '',
    app.pythonPackageIndex || ''
  ])

const restoring = new Set<string>()
const updating = new Map<string, number>()

export function assertSnapshotIdle(path: string) {
  if (restoring.has(path)) throw new Error('当前环境正在恢复，请稍后重试')
}

export async function prepareSnapshotForUpdate(
  api: PluginApi,
  app: AppInstance,
  automatic: boolean
) {
  const current = api.apps.list().find((item) => item.id === app.id)
  if (!current || current.path !== app.path) throw new Error('应用目录已变更，请重新打开管理页')
  assertSnapshotIdle(app.path)
  updating.set(app.path, (updating.get(app.path) ?? 0) + 1)
  const release = () => {
    const count = (updating.get(app.path) ?? 1) - 1
    if (count) updating.set(app.path, count)
    else updating.delete(app.path)
  }
  try {
    if (automatic && current.params.snapshotBeforeUpdate === true) await saveSnapshot(api, current)
    return release
  } catch (cause) {
    release()
    throw cause
  }
}

export function parseSnapshot(text: string): EnvironmentSnapshot {
  const s = JSON.parse(text)
  if (
    s?.version !== 1 ||
    typeof s.created !== 'string' ||
    !Number.isFinite(Date.parse(s.created)) ||
    (s.note !== undefined && typeof s.note !== 'string') ||
    !hash.test(s.commit) ||
    !Array.isArray(s.nodes) ||
    !Array.isArray(s.packages) ||
    s.nodes.some(
      (n: SnapshotNode) =>
        !n ||
        !validName(n.name) ||
        typeof n.enabled !== 'boolean' ||
        typeof n.url !== 'string' ||
        (n.commit !== '' && !hash.test(n.commit))
    ) ||
    s.packages.some(
      (line: unknown) =>
        typeof line !== 'string' ||
        !line.trim() ||
        /[\r\n]/.test(line) ||
        line.includes('\0') ||
        (line.startsWith('-') && !line.startsWith('-e '))
    ) ||
    new Set(s.nodes.map((n: SnapshotNode) => n.name)).size !== s.nodes.length
  )
    throw new Error('快照格式无效，或含重名节点')
  return s
}
export function serializeSnapshot(s: EnvironmentSnapshot): string {
  return (
    JSON.stringify(
      {
        ...s,
        nodes: [...s.nodes].sort((a, b) => a.name.localeCompare(b.name)),
        packages: [...s.packages].sort()
      },
      null,
      2
    ) + '\n'
  )
}

export function frozenRequirements(installed: string[], target: string[]): string {
  const existing = new Set(installed)
  const wheelPages = target.flatMap((requirement) => {
    if (existing.has(requirement)) return []
    const wheel = /^(torch|torchvision|torchaudio)==[\w.]+\+(cpu|cu\d+)$/i.exec(requirement)
    return wheel
      ? [
          `--find-links https://download.pytorch.org/whl/${wheel[2].toLowerCase()}/${wheel[1].toLowerCase()}/`
        ]
      : []
  })
  return [...wheelPages, ...target].join('\n') + '\n'
}
export interface SnapshotChange {
  group: 'core' | 'nodes' | 'packages'
  kind: 'add' | 'remove' | 'change'
  text: string
}
export function compareSnapshots(
  current: EnvironmentSnapshot,
  target: EnvironmentSnapshot
): SnapshotChange[] {
  const changes: SnapshotChange[] = []
  if (current.commit !== target.commit)
    changes.push({
      group: 'core',
      kind: 'change',
      text: `${current.commit.slice(0, 9)} → ${target.commit.slice(0, 9)}`
    })
  const describe = (n: SnapshotNode) =>
    [n.enabled ? '启用' : '禁用', n.commit.slice(0, 9) || '本地节点', n.url]
      .filter(Boolean)
      .join(' · ')
  const old = new Map(current.nodes.map((n) => [n.name, n]))
  for (const node of target.nodes) {
    const existing = old.get(node.name)
    if (!existing)
      changes.push({ group: 'nodes', kind: 'add', text: `${node.name} · ${describe(node)}` })
    else if (
      existing.commit !== node.commit ||
      existing.enabled !== node.enabled ||
      existing.url !== node.url
    )
      changes.push({
        group: 'nodes',
        kind: 'change',
        text: `${node.name} · ${describe(existing)} → ${describe(node)}`
      })
    old.delete(node.name)
  }
  for (const name of old.keys()) changes.push({ group: 'nodes', kind: 'remove', text: name })
  const from = new Set(current.packages),
    to = new Set(target.packages)
  for (const line of to) {
    if (from.delete(line)) to.delete(line)
  }
  // Pair version pins and direct references by their normalized Python distribution name.
  const packageName = (line: string) =>
    /^([\w.-]+)(?:==|\s+@\s+)/
      .exec(line)?.[1]
      .toLowerCase()
      .replace(/[-_.]+/g, '-')
  const targets = new Map([...to].map((line) => [packageName(line), line]))
  for (const line of from) {
    const name = packageName(line)
    const replacement = name && targets.get(name)
    if (replacement && to.delete(replacement)) {
      changes.push({ group: 'packages', kind: 'change', text: `${line} → ${replacement}` })
    } else {
      changes.push({ group: 'packages', kind: 'remove', text: line })
    }
  }
  for (const line of to) changes.push({ group: 'packages', kind: 'add', text: line })
  return changes
}

export async function captureSnapshot(
  api: PluginApi,
  app: AppInstance
): Promise<EnvironmentSnapshot> {
  const pythonPath = snapshotInterpreter(app)
  const fs = api.fs,
    root = nodeDir(app)
  const entries = (await fs.exists(root)) ? await fs.listDir(root) : []
  const nodes = await Promise.all(
    entries
      .filter(
        (e) =>
          !e.name.startsWith('.') &&
          e.name !== '__pycache__' &&
          (e.is_dir || /\.py(?:\.disabled)?$/i.test(e.name))
      )
      .map(async (e) => ({
        name: e.name.replace(/\.disabled$/, ''),
        enabled: !e.name.endsWith('.disabled'),
        path: resolvePath(root, e.name),
        git: e.is_dir && (await fs.exists(resolvePath(resolvePath(root, e.name), '.git')))
      }))
  )
  const [repos, freeze] = await Promise.all([
    api.git.batchGetRepoBasicInfo(
      [app.path, ...nodes.filter((n) => n.git).map((n) => n.path)],
      true
    ),
    api.python.freeze(pythonPath)
  ])
  const info = new Map(repos.map((r) => [r.path.replaceAll('\\', '/'), r]))
  const repo = (path: string) => {
    const result = info.get(path.replaceAll('\\', '/'))
    if (!result?.info?.current_commit?.hash)
      throw new Error(`读取 Git 提交失败：${path} ${result?.error ?? ''}`)
    return { commit: result.info.current_commit.hash, url: result.info.remote_url || '' }
  }
  const snapshot: EnvironmentSnapshot = {
    version: 1,
    created: new Date().toISOString(),
    commit: repo(app.path).commit,
    nodes: nodes.map(({ name, enabled, path, git }) => ({
      name,
      enabled,
      ...(git ? repo(path) : { commit: '', url: '' })
    })),
    packages: freeze
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
  }
  return parseSnapshot(serializeSnapshot(snapshot))
}
export async function saveSnapshot(api: PluginApi, app: AppInstance, note?: string) {
  const s = await captureSnapshot(api, app)
  if (note?.trim()) s.note = note.trim()
  const dir = snapshotDir(app)
  await api.fs.mkdir(dir)
  const file = s.created.replaceAll(':', '-') + '-' + crypto.randomUUID().slice(0, 8) + '.json'
  const path = resolvePath(dir, file)
  await api.fs.writeFile(path + '.tmp', serializeSnapshot(s))
  await api.fs.rename(path + '.tmp', path)
  return file
}
export interface SnapshotListEntry {
  file: string
  created?: string
  note?: string
  error?: string
}
export async function listSnapshots(
  api: PluginApi,
  app: AppInstance
): Promise<SnapshotListEntry[]> {
  const fs = api.fs,
    dir = snapshotDir(app)
  if (!(await fs.exists(dir))) return []
  const entries = (await fs.listDir(dir)).filter(
    (entry) => !entry.is_dir && validName(entry.name) && entry.name.endsWith('.json')
  )
  const list = await Promise.all(
    entries.map(async (entry): Promise<SnapshotListEntry> => {
      try {
        const { created, note } = await readSnapshot(api, app, entry.name)
        return { file: entry.name, created, note }
      } catch (cause) {
        return { file: entry.name, created: entry.mod_time, error: String(cause) }
      }
    })
  )
  return list.sort(
    (a, b) =>
      (Date.parse(b.created ?? '') || 0) - (Date.parse(a.created ?? '') || 0) ||
      b.file.localeCompare(a.file)
  )
}
function snapshotPath(app: AppInstance, file: string) {
  if (!validName(file) || !file.endsWith('.json')) throw new Error('请选择有效快照')
  return resolvePath(snapshotDir(app), file)
}
export async function readSnapshot(api: PluginApi, app: AppInstance, file: string) {
  return parseSnapshot(await api.fs.readFile(snapshotPath(app, file)))
}
export async function trashSnapshot(api: PluginApi, app: AppInstance, file: string) {
  await api.fs.trash(snapshotPath(app, file))
}

export async function restoreSnapshot(
  api: PluginApi,
  app: AppInstance,
  target: EnvironmentSnapshot
) {
  assertSnapshotIdle(app.path)
  if (updating.has(app.path)) throw new Error('版本或节点正在更新，请稍后恢复快照')
  if (!['stopped', 'error'].includes(api.apps.getRuntime(app.id).status))
    throw new Error('请先停止 ComfyUI 再恢复环境')
  const currentApp = api.apps.list().find((item) => item.id === app.id)
  if (!currentApp || snapshotTargetKey(app) !== snapshotTargetKey(currentApp))
    throw new Error('环境目录或解释器已变更，请重新查看差异')
  restoring.add(app.path)
  try {
    const checkout = (path: string, ref: string) => api.git.checkout(path, ref, longOperation)
    let current = await captureSnapshot(api, app)
    if (current.commit !== target.commit) {
      await checkout(app.path, target.commit)
      // Core commits can add or remove tracked files in custom_nodes.
      current = await captureSnapshot(api, app)
    }
    const fs = api.fs
    const root = nodeDir(app)
    const existing = new Map(current.nodes.map((n) => [n.name, n]))
    // Resolve every missing source before changing the environment.
    for (const node of target.nodes) {
      const old = existing.get(node.name)
      if (
        (!old || node.url !== old.url || !!node.commit !== !!old.commit) &&
        (!node.url || !node.commit)
      )
        throw new Error(`节点 ${node.name} 缺少可还原的仓库来源，请先放回本地节点`)
    }
    const work = resolvePath(baseDir(app), '.kano/restore-' + crypto.randomUUID())
    // Stage replacement repositories outside custom_nodes before touching any existing node.
    await fs.mkdir(work)
    const replacements = new Map<string, string>()
    for (const node of target.nodes) {
      const old = existing.get(node.name)
      if (old && old.url === node.url && !!old.commit === !!node.commit) continue
      const stage = resolvePath(work, 'incoming/' + node.name)
      await fs.mkdir(resolvePath(work, 'incoming'))
      await api.git.clone(node.url, stage, longOperation)
      await checkout(stage, node.commit)
      replacements.set(node.name, stage)
    }
    await fs.mkdir(root)
    const targetNames = new Set(target.nodes.map((n) => n.name))
    for (const node of current.nodes) {
      if (targetNames.has(node.name) && !replacements.has(node.name)) continue
      await fs.mkdir(resolvePath(work, 'previous'))
      await fs.rename(
        resolvePath(root, entryName(node)),
        resolvePath(work, 'previous/' + entryName(node))
      )
    }
    for (const node of target.nodes) {
      const dest = resolvePath(root, entryName(node))
      const stage = replacements.get(node.name)
      if (stage) {
        await fs.rename(stage, dest)
        continue
      }
      const old = existing.get(node.name)!
      const path = resolvePath(root, entryName(old))
      if (node.commit && old.commit !== node.commit) await checkout(path, node.commit)
      if (old.enabled !== node.enabled) await fs.rename(path, dest)
    }
    if (current.packages.join('\n') !== target.packages.slice().sort().join('\n')) {
      const requirements = resolvePath(work, 'requirements.txt')
      await fs.writeFile(requirements, frozenRequirements(current.packages, target.packages))
      await api.python.syncFrozen({
        pythonPath: snapshotInterpreter(app),
        requirementsPath: requirements,
        index: app.pythonPackageIndex,
        ...longOperation
      })
    }
    const remaining = compareSnapshots(await captureSnapshot(api, app), target)
    if (remaining.length)
      throw new Error('尚有差异：' + remaining.map((change) => change.text).join('\n'))
  } catch (cause) {
    throw new Error(
      `环境恢复未完成，请重新查看差异。\n${cause instanceof Error ? cause.message : String(cause)}`,
      { cause }
    )
  } finally {
    restoring.delete(app.path)
  }
}
