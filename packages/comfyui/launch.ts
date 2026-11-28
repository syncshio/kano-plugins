import type { LaunchProvider } from '@syncshio/kano-plugin-sdk'
import { PARAM_GROUPS, PARAM_DEFINITIONS, PARAM_RULES } from './params'
import { LAUNCH_PRESETS } from './presets'
import { buildDeviceBindings, DEVICE_ARGS } from './bindings'
import { getDependencies, getWebViewUrl } from './configuration'
import { runComfyuiPreflight } from './preflight'
import { resolveComfyuiParams } from './omnixpu'

export const launchProvider: LaunchProvider = {
  persistentParams: ['sharedModelRoots', 'snapshotBeforeUpdate'],
  entry: {
    type: 'python',
    script: 'main.py',
    prelude: (ctx) => (ctx.getParam('omniXpu') ? ['-s'] : [])
  },
  dependencies: getDependencies,
  ownedArgs: DEVICE_ARGS,
  extraArgs: { param: 'extraArgs', target: 'argv' },
  rules: PARAM_RULES,
  resolveParams: resolveComfyuiParams,
  bindings: buildDeviceBindings,
  groups: PARAM_GROUPS,
  params: PARAM_DEFINITIONS,
  presets: LAUNCH_PRESETS,
  startOptions: [
    {
      id: 'safe-mode',
      label: '以安全模式启动（本次禁用全部自定义节点）',
      params: { disableAllCustomNodes: true, whitelistCustomNodes: '', omniXpu: false }
    }
  ],
  strategy: {
    requirements: { pythonRuntime: true, backendSelection: true },
    preflight: runComfyuiPreflight
  },
  getWebViewUrl
}
