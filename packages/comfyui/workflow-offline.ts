import type { ExtensionInfo, AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import { resolvePath } from '@syncshio/kano-plugin-sdk/host'
import { frontendNodeTypes, record, type Workflow } from './workflow'
import { repoKey } from './workflow-nodes'
import { workflowBasePath, workflowExtensionConfig } from './workflow-service'

export interface OfflineInspection {
  installed: number
  unknown: number
  issues: Array<{ type: string; reason: string }>
}

export function inspectLocalNodes(
  workflow: Workflow,
  installed: ExtensionInfo[],
  index: unknown
): OfflineInspection {
  const sources = new Map<string, Set<string>>()
  if (record(index)) {
    for (const [repo, entry] of Object.entries(index)) {
      if (!Array.isArray(entry) || !Array.isArray(entry[0])) continue
      for (const type of entry[0]) {
        if (typeof type !== 'string') continue
        const urls = sources.get(type) ?? new Set<string>()
        urls.add(repoKey(repo))
        sources.set(type, urls)
      }
    }
  }
  const result: OfflineInspection = { installed: 0, unknown: 0, issues: [] }
  const checked = new Set<string>()
  for (const node of workflow.nodes) {
    if (checked.has(node.type) || frontendNodeTypes.has(node.type)) continue
    checked.add(node.type)
    const { cnr_id: cnr, aux_id: aux } = node.properties
    if (cnr === 'comfy-core') {
      result.unknown++
      continue
    }
    const urls =
      typeof aux === 'string' ? new Set([repoKey('github.com/' + aux)]) : sources.get(node.type)
    const matches = installed.filter(
      (pack) =>
        (typeof cnr === 'string' && pack.id.toLowerCase() === cnr.toLowerCase()) ||
        (pack.gitRemoteUrl && urls?.has(repoKey(pack.gitRemoteUrl))) ||
        (!pack.gitRemoteUrl &&
          urls &&
          [...urls].some((url) => url.split('/').at(-1) === pack.id.toLowerCase()))
    )
    if (matches.some((pack) => pack.enabled)) result.installed++
    else if (matches.length) result.issues.push({ type: node.type, reason: '对应节点包已禁用' })
    else if (urls?.size || cnr)
      result.issues.push({ type: node.type, reason: '未找到对应的节点包目录' })
    else result.unknown++
  }
  return result
}

export async function offlineWorkflowNodes(api: PluginApi, app: AppInstance, workflow: Workflow) {
  const installed = await api.extensions.defaultScan(
    { ...app, path: workflowBasePath(app) },
    workflowExtensionConfig,
    { strict: true }
  )
  const manager = installed.find((pack) =>
    [pack.id, pack.gitRemoteUrl && repoKey(pack.gitRemoteUrl).split('/').at(-1)].some(
      (name) => name?.toLowerCase() === 'comfyui-manager'
    )
  )
  let index: unknown
  if (manager) {
    const path = resolvePath(manager.path, 'extension-node-map.json')
    if (await api.fs.exists(path)) index = JSON.parse(await api.fs.readFile(path))
  }
  return inspectLocalNodes(workflow, installed, index)
}
