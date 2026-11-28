import type { PluginApi, AppInstance } from '@syncshio/kano-plugin-sdk'
import { resolvePath } from '@syncshio/kano-plugin-sdk/host'

import { getWebViewUrl } from './configuration'
import { extensionMarketProvider } from './extensions'
import type { Workflow } from './workflow'
import { findMissingNodes, resolveMissingNodes, type MissingNode } from './workflow-nodes'

const NODE_MAP_URL =
  'https://raw.githubusercontent.com/Comfy-Org/ComfyUI-Manager/main/extension-node-map.json'
export const workflowExtensionConfig = { directory: 'custom_nodes', supportsToggle: true }

export function workflowBasePath(app: AppInstance): string {
  return resolvePath(app.path, String(app.params.baseDirectory || app.path))
}

export async function enableWorkflowExtension(
  api: PluginApi,
  app: AppInstance,
  installed: NonNullable<MissingNode['installed']>
) {
  if (!installed.enabled) await api.extensions.toggle(app.id, installed.id, true)
}

export async function saveWorkflow(
  api: PluginApi,
  app: AppInstance,
  workflow: Workflow
): Promise<string> {
  if (app.status !== 'running') throw new Error('请先启动 ComfyUI 再保存工作流')
  const name = (workflow.name.split(/[\\/]/).pop() || 'workflow')
    .replace(/\.(json|png)$/i, '')
    .replace(/[^\p{L}\p{N} _.-]/gu, '_')
    .slice(0, 64)
  const filename = `${name || 'workflow'}-${crypto.randomUUID().slice(0, 8)}.json`
  const endpoint = app.webUrl || getWebViewUrl(app.params)
  const path = 'workflows/' + filename
  const response = await api.http.postJson(
    `${endpoint.replace(/\/$/, '')}/userdata/${encodeURIComponent(path)}?overwrite=false`,
    workflow.source
  )
  if (response.status_code < 200 || response.status_code >= 300)
    throw new Error(`保存工作流失败（HTTP ${response.status_code}）${response.body.slice(0, 256)}`)
  return path
}

export async function fetchComfyObjectInfo(
  api: PluginApi,
  app: AppInstance
): Promise<Record<string, unknown>> {
  if (app.status !== 'running') throw new Error('请先启动目标 ComfyUI，再读取节点定义')
  // api.http runs on the execution server. Do not pass a client-side SSH tunnel URL here.
  const endpoint = app.webUrl || getWebViewUrl(app.params)
  const info = await api.http.getJson(`${endpoint.replace(/\/$/, '')}/object_info`)
  if (!info || typeof info !== 'object' || Array.isArray(info)) {
    throw new Error('ComfyUI 返回的节点定义格式无效')
  }
  return info as Record<string, unknown>
}

export async function checkWorkflowNodes(
  api: PluginApi,
  app: AppInstance,
  workflow: Workflow,
  preloadedInfo?: Record<string, unknown>
): Promise<MissingNode[]> {
  const info = preloadedInfo ?? (await fetchComfyObjectInfo(api, app))
  return findMissingNodes(workflow, info).map((node) => ({ ...node, candidates: [], core: false }))
}

export async function resolveWorkflowNodes(
  api: PluginApi,
  app: AppInstance,
  workflow: Workflow,
  missing: MissingNode[]
): Promise<MissingNode[]> {
  if (!missing.length) return []
  const source = extensionMarketProvider.sources[0]
  const [map, catalog, installed] = await Promise.all([
    api.http.getJson(NODE_MAP_URL),
    api.http.getJson(source.url),
    api.extensions.defaultScan({ ...app, path: workflowBasePath(app) }, workflowExtensionConfig, {
      strict: true
    })
  ])
  const items = source.transform!(catalog)
  if (!items.length) throw new Error('节点市场没有返回可安装的节点包')
  return resolveMissingNodes(
    workflow,
    missing,
    map,
    items as import('@syncshio/kano-plugin-sdk').ExtensionMarketItem[],
    installed
  )
}
