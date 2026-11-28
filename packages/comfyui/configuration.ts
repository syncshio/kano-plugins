import type {
  LaunchCheckResult,
  LaunchFacts,
  PythonDependencySpec
} from '@syncshio/kano-plugin-sdk'
import { LAUNCH_CHECK_ACTION_IDS } from '@syncshio/kano-plugin-sdk'
import { createLaunchCheck, resolvePath } from '@syncshio/kano-plugin-sdk/host'

import { lines } from './params'
import { isOmniXpuEnabled } from './omnixpu'

export function settingsCheck(
  id: string,
  message: string,
  severity: 'error' | 'warning' = 'error'
): LaunchCheckResult {
  return createLaunchCheck(
    `comfyui-${id}`,
    'compile',
    false,
    severity,
    message,
    '请在启动参数页调整对应设置',
    [{ id: LAUNCH_CHECK_ACTION_IDS.OpenLaunchSettings, label: '启动参数' }]
  )
}

export function getDependencies(facts: LaunchFacts): PythonDependencySpec | false {
  const params = facts.params
  // The portable stack must never be re-resolved by the generic requirements repair.
  if (isOmniXpuEnabled(facts)) return false
  const base = resolvePath(facts.app.path, String(params.baseDirectory || facts.app.path))
  const files: NonNullable<PythonDependencySpec['files']> = [{ path: 'requirements.txt' }]
  if (params.enableManager || params.managerUi === 'legacy')
    files.push({ path: 'manager_requirements.txt' })
  if (params.disableAllCustomNodes) {
    for (const name of lines(params.whitelistCustomNodes)) {
      files.push({
        path: resolvePath(base, `custom_nodes/${name}/requirements.txt`),
        optional: true
      })
    }
    return { files }
  }
  return {
    files,
    directories: [
      {
        path: resolvePath(base, 'custom_nodes'),
        disabled_suffix: '.disabled',
        exclude: ['example_node', '__pycache__']
      }
    ]
  }
}

export function getWebViewUrl(params: Record<string, unknown>): string {
  const firstHost = String(params.listen || '127.0.0.1')
    .split(',')[0]
    .trim()
  const host =
    firstHost === '0.0.0.0' ? '127.0.0.1' : ['::', '[::]'].includes(firstHost) ? '::1' : firstHost
  const formatted = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
  const port = Number(params.port ?? 8188)
  return `${params.tlsKeyfile && params.tlsCertfile ? 'https' : 'http'}://${formatted}:${Number.isInteger(port) && port > 0 && port <= 65535 ? port : 8188}`
}
