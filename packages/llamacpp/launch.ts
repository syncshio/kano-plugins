import type { LaunchProvider } from '@syncshio/kano-plugin-sdk'
import { LAUNCH_CHECK_ACTION_IDS } from '@syncshio/kano-plugin-sdk'
import { buildLocalWebviewUrl, resolvePath } from '@syncshio/kano-plugin-sdk/host'

import { groups, params } from './params'

export function serverUrl(params: Record<string, unknown>): string {
  return buildLocalWebviewUrl({ host: params.host, port: params.port, defaultPort: 8080 })
}

export const launchProvider: LaunchProvider = {
  entry: { type: 'binary', path: { param: 'executable' } },
  dependencies: false,
  groups,
  params,
  extraArgs: { param: 'extraArgs', target: 'argv' },
  // Upstream aliases must not bypass ownership of the declarative settings.
  ownedArgs: [
    '-m',
    '-mm',
    '-lm',
    '-hf',
    '-hfr',
    '-hff',
    '-ngl',
    '--n-gpu-layers',
    '-c',
    '-t',
    '-tb',
    '-b',
    '-ub',
    '-fa',
    '-ctk',
    '-ctv',
    '-sm',
    '-dev',
    '-ts',
    '-mg',
    '-np',
    '-cb',
    '-nocb',
    '-s',
    '-n',
    '--n-predict',
    '--temperature',
    '--api-key',
    '--api-key-file',
    '--model-url',
    '-mu',
    '--models-dir',
    '--models-preset'
  ],
  presets: [
    {
      id: 'balanced',
      label: '自动分配',
      params: { gpuLayers: 'auto', devices: '', ctxSize: 4096, flashAttention: 'auto' }
    },
    { id: 'cpu', label: 'CPU', params: { gpuLayers: '0', devices: 'none', ctxSize: 4096 } },
    {
      id: 'gpu',
      label: 'GPU 全卸载',
      params: { gpuLayers: 'all', devices: '', flashAttention: 'on' }
    }
  ],
  getWebViewUrl: serverUrl,
  strategy: {
    requirements: {},
    async preflight(facts, api) {
      const files: Array<{ id: string; path: string; label: string }> = []
      if ((facts.params.modelSource ?? 'local') === 'local' && facts.params.model)
        files.push({ id: 'model', path: String(facts.params.model), label: 'GGUF 模型' })
      if (facts.params.mmproj)
        files.push({ id: 'mmproj', path: String(facts.params.mmproj), label: '多模态投影文件' })
      const checks = await api.launch.checkPaths(
        files.map((file) => ({
          id: `llamacpp-${file.id}`,
          paths: [resolvePath(facts.app.path, file.path)],
          successMessage: `${file.label}已找到`,
          failureMessage: `${file.label}不存在：${file.path}`,
          actions: [{ id: LAUNCH_CHECK_ACTION_IDS.OpenLaunchSettings, label: '启动参数' }]
        }))
      )
      const url = new URL(serverUrl(facts.params))
      checks.push(
        ...(await api.launch.checkHttpPort(
          Number(url.port),
          'llamacpp-port',
          url.hostname.replace(/^\[|\]$/g, '')
        ))
      )
      return checks
    }
  }
}
