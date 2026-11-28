import type { LaunchCheckAction } from '@syncshio/kano-plugin-sdk'
import { LAUNCH_CHECK_ACTION_IDS } from '@syncshio/kano-plugin-sdk'

export function openPythonSettingsAction(): LaunchCheckAction {
  return {
    id: LAUNCH_CHECK_ACTION_IDS.OpenPythonSettings,
    label: 'Python 管理',
    description: '打开 Python 管理页检查当前解释器和依赖'
  }
}

export function openVersionManagementAction(): LaunchCheckAction {
  return {
    id: LAUNCH_CHECK_ACTION_IDS.OpenVersionManagement,
    label: '版本管理',
    description: '打开版本管理页检查应用安装目录'
  }
}

export function refreshHostCapabilitiesAction(): LaunchCheckAction {
  return {
    id: LAUNCH_CHECK_ACTION_IDS.RefreshHostCapabilities,
    label: '重新探测',
    description: '重新探测当前宿主 GPU 和后端能力'
  }
}

export function switchToCpuBackendAction(): LaunchCheckAction {
  return {
    id: LAUNCH_CHECK_ACTION_IDS.ApplyBackendSelection,
    label: '切到 CPU',
    description: '将启动后端切换到 CPU 兜底',
    payload: { backend: 'cpu' },
    confirm: false
  }
}

export function applyLaunchParamAction(
  paramId: string,
  value: unknown,
  label: string
): LaunchCheckAction {
  return {
    id: LAUNCH_CHECK_ACTION_IDS.ApplyLaunchParam,
    label,
    description: '写回推荐启动参数',
    payload: {
      paramId,
      value
    },
    confirm: false
  }
}
