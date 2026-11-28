import type { AppInstance, ExtensionInfo, PluginApi } from '@syncshio/kano-plugin-sdk'
import { resolvePath } from '@syncshio/kano-plugin-sdk/host'
import { MAX_WORKFLOW_SIZE, parseWorkflowText, type Workflow } from './workflow'
import { workflowModels, type WorkflowModel } from './workflow-models'
import { workflowBasePath } from './workflow-service'

export interface WorkflowMetaEntry {
  favorite?: boolean
  tags?: string[]
  coverPath?: string
  note?: string
  nodeCount?: number
  modelSummary?: string
}

export type WorkflowMetaMap = Record<string, WorkflowMetaEntry>

export interface WorkflowDependencyBundle {
  format: 'kano-comfyui-workflow-bundle'
  version: 1
  exportedAt: string
  name: string
  nodeTypes: string[]
  models: WorkflowModel[]
  customNodes: Array<{
    name: string
    gitRemoteUrl?: string
    commit?: string
    enabled: boolean
  }>
  workflow: Record<string, unknown>
}

const WORKFLOW_META_STORAGE_KEY = 'workflow-library-meta'
const INVALID_ENTRY_NAME = /[<>:"/\\|?*]/u

export function validateWorkflowEntryName(rawName: string): string {
  const name = rawName.trim()
  if (
    !name ||
    name === '.' ||
    name === '..' ||
    name.startsWith('.') ||
    /[. ]$/.test(name) ||
    INVALID_ENTRY_NAME.test(name) ||
    [...name].some((ch) => ch.charCodeAt(0) < 32)
  ) {
    throw new Error('名称包含非法字符或格式无效')
  }
  return name
}

export function workflowDirectory(app: AppInstance) {
  const user = app.params.userDirectory
    ? resolvePath(app.path, String(app.params.userDirectory))
    : resolvePath(workflowBasePath(app), 'user')
  return resolvePath(user, 'default/workflows')
}

export function workflowRelativeKey(folders: readonly string[], name: string): string {
  return [...folders, name].join('/')
}

export async function listWorkflowDirectory(api: PluginApi, root: string, folders: string[]) {
  const dir = folders.reduce((path, name) => resolvePath(path, name), root)
  const fs = api.fs
  if (!folders.length && !(await fs.exists(dir))) return []
  return (await fs.listDir(dir))
    .filter((item) => item.is_dir || /\.json$/i.test(item.name))
    .sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name))
    .map((item) => ({ ...item, path: resolvePath(dir, item.name) }))
}

export async function readSavedWorkflow(api: PluginApi, path: string, name: string) {
  const fs = api.fs
  if ((await fs.stat(path)).size > MAX_WORKFLOW_SIZE) throw new Error('工作流文件不能超过 32 MiB')
  return parseWorkflowText(await fs.readFile(path), name)
}

export async function importWorkflow(api: PluginApi, directory: string, workflow: Workflow) {
  const stem =
    (workflow.name.split(/[\\/]/).pop() || '工作流')
      .replace(/\.(json|png)$/i, '')
      .replace(/[^\p{L}\p{N} _.()-]/gu, '_')
      .slice(0, 100) || '工作流'
  const id = crypto.randomUUID()
  await api.fs.mkdir(directory)
  const filename = stem + '.json'
  const path = resolvePath(directory, filename)
  const destination = (await api.fs.exists(path))
    ? resolvePath(directory, stem + '-' + id + '.json')
    : path
  const staging = resolvePath(directory, '.kano-import-' + id + '.tmp')
  await api.fs.writeFile(staging, JSON.stringify(workflow.source))
  try {
    // Renaming on the execution server refuses to replace existing files.
    await api.fs.rename(staging, destination)
  } catch (error) {
    await api.fs.trash(staging).catch(() => {})
    throw error
  }
  return destination
}

export async function createWorkflowFolder(
  api: PluginApi,
  directory: string,
  folderName: string
): Promise<string> {
  const cleaned = validateWorkflowEntryName(folderName)
  const target = resolvePath(directory, cleaned)
  if (await api.fs.exists(target)) throw new Error(`文件夹「${cleaned}」已存在`)
  await api.fs.mkdir(target)
  return target
}

export async function renameWorkflowEntry(
  api: PluginApi,
  directory: string,
  oldName: string,
  newName: string,
  isDir: boolean
): Promise<{ name: string; path: string }> {
  const cleaned = validateWorkflowEntryName(newName)
  const finalName = isDir ? cleaned : /\.json$/i.test(cleaned) ? cleaned : `${cleaned}.json`
  const oldPath = resolvePath(directory, oldName)
  const newPath = resolvePath(directory, finalName)
  if (oldName === finalName) return { name: finalName, path: newPath }
  if (await api.fs.exists(newPath)) throw new Error(`「${finalName}」已存在`)
  await api.fs.rename(oldPath, newPath)
  return { name: finalName, path: newPath }
}

export async function duplicateWorkflowFile(
  api: PluginApi,
  directory: string,
  sourcePath: string,
  sourceName: string
): Promise<string> {
  if ((await api.fs.stat(sourcePath)).size > MAX_WORKFLOW_SIZE) {
    throw new Error('工作流文件不能超过 32 MiB')
  }
  const content = await api.fs.readFile(sourcePath)
  const stem = sourceName.replace(/\.json$/i, '') || '工作流'
  const id = crypto.randomUUID().slice(0, 8)
  const firstCandidate = resolvePath(directory, `${stem}-副本.json`)
  const destination = (await api.fs.exists(firstCandidate))
    ? resolvePath(directory, `${stem}-副本-${id}.json`)
    : firstCandidate
  const staging = resolvePath(directory, `.kano-dup-${id}.tmp`)
  await api.fs.writeFile(staging, content)
  try {
    await api.fs.rename(staging, destination)
  } catch (error) {
    await api.fs.trash(staging).catch(() => {})
    throw error
  }
  return destination
}

export async function loadWorkflowMeta(api: PluginApi, appId: string): Promise<WorkflowMetaMap> {
  if (!api.storage) return {}
  try {
    const raw = await api.storage.namespace(appId).get<WorkflowMetaMap>(WORKFLOW_META_STORAGE_KEY)
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  } catch {
    return {}
  }
}

export async function saveWorkflowMeta(
  api: PluginApi,
  appId: string,
  meta: WorkflowMetaMap
): Promise<void> {
  if (!api.storage) return
  await api.storage.namespace(appId).set(WORKFLOW_META_STORAGE_KEY, meta)
}

export function moveWorkflowMetaKey(
  meta: WorkflowMetaMap,
  oldKey: string,
  newKey: string,
  isDir: boolean
): WorkflowMetaMap {
  if (oldKey === newKey) return meta
  const next: WorkflowMetaMap = { ...meta }
  if (!isDir) {
    if (Object.hasOwn(next, oldKey)) {
      next[newKey] = next[oldKey]
      delete next[oldKey]
    }
    return next
  }
  const prefix = oldKey + '/'
  for (const key of Object.keys(next)) {
    if (key.startsWith(prefix)) {
      next[newKey + '/' + key.slice(prefix.length)] = next[key]
      delete next[key]
    }
  }
  return next
}

export function normalizeTagsInput(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[,，\n]+/)
        .map((part) => part.trim())
        .filter(Boolean)
        .slice(0, 12)
    )
  ]
}

export function buildWorkflowDependencyBundle(
  workflow: Workflow,
  installedExtensions: readonly ExtensionInfo[]
): WorkflowDependencyBundle {
  const nodeTypes = [...new Set(workflow.nodes.map((node) => node.type))].sort()
  const models = workflowModels(workflow)
  const customNodes = installedExtensions
    .filter((ext) => ext.enabled !== false)
    .map((ext) => ({
      name: ext.name,
      ...(ext.gitRemoteUrl ? { gitRemoteUrl: ext.gitRemoteUrl } : {}),
      ...(ext.gitCommit ? { commit: ext.gitCommit } : {}),
      enabled: ext.enabled !== false
    }))
    .sort((a, b) => a.name.localeCompare(b.name))

  return {
    format: 'kano-comfyui-workflow-bundle',
    version: 1,
    exportedAt: new Date().toISOString(),
    name: workflow.name,
    nodeTypes,
    models,
    customNodes,
    workflow: workflow.source
  }
}
