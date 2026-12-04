import { PythonAccelerators, type LaunchProvider } from '@syncshio/kano-plugin-sdk'
import { PARAM_GROUPS, PARAM_DEFINITIONS, PARAM_RULES } from './params'
import { LAUNCH_PRESETS } from './presets'
import { buildDeviceBindings, DEVICE_ARGS } from './bindings'
import { getDependencies, getWebViewUrl } from './configuration'
import { OPEN_ACCELERATOR_ACTION_ID, runComfyuiPreflight } from './preflight'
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
    preflight: runComfyuiPreflight,
    async executeCheckAction(facts, _check, action, api) {
      if (action.id !== OPEN_ACCELERATOR_ACTION_ID) return
      const payload = 'payload' in action ? action.payload : undefined
      const acceleratorId =
        typeof payload?.acceleratorId === 'string' ? payload.acceleratorId : undefined
      const service = api.services?.consume(PythonAccelerators)
      if (service) {
        const opened = await service.open({
          appId: facts.app.id,
          appName: facts.app.name,
          appPath: facts.app.path,
          pythonPath: facts.app.configuredPythonPath,
          focusId: acceleratorId
        })
        if (opened) return
      }
      await api.apps.openTab(facts.app.id, 'settings')
    }
  },
  getWebViewUrl
}
