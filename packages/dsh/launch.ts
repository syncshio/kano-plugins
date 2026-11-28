import type { LaunchProvider } from '@syncshio/kano-plugin-sdk'
import { LAUNCH_CHECK_ACTION_IDS, satisfiesVersionRange } from '@syncshio/kano-plugin-sdk'
import { buildLocalWebviewUrl, resolvePath } from '@syncshio/kano-plugin-sdk/host'

import { groups, params } from './params'

export const dshPackageManifest = 'node_modules/@deepseek-ai/dsh/package.json'

export function serverUrl(params: Record<string, unknown>): string {
  return buildLocalWebviewUrl({ host: params.host, port: params.port, defaultPort: 3080 })
}

export function readyUrlFromLog(content: string, params: Record<string, unknown>): string | null {
  const match = /^dsh web:\s+(https?:\/\/\S+)/.exec(content.trim())
  if (!match) return null
  try {
    const url = new URL(match[1])
    const target = new URL(serverUrl(params))
    // Older dsh releases print the IPv4 loopback URL even for an explicit bind host.
    const canonical = new URL(serverUrl({ port: params.port }))
    if (
      ![target.origin, canonical.origin].includes(url.origin) ||
      url.pathname !== '/' ||
      !url.searchParams.get('token')
    )
      return null
    target.search = url.search
    return target.href
  } catch {
    return null
  }
}

export const launchProvider: LaunchProvider = {
  entry: {
    type: 'node',
    script: 'node_modules/@deepseek-ai/dsh/lib/bin.js'
  },
  dependencies: false,
  groups,
  params,
  extraArgs: { param: 'extraArgs', target: 'argv' },
  ownedArgs: [
    '--help',
    '-h',
    '--version',
    '-V',
    '--dump-config',
    '--dump-default-config',
    '--from-default-profile',
    '--open'
  ],
  getWebViewUrl: serverUrl,
  strategy: {
    requirements: {},
    async preflight(facts, api) {
      const checks = await api.launch.checkPaths([
        ...String(facts.params.patches ?? '')
          .split(/\r?\n/)
          .map((path) => path.trim())
          .filter(Boolean)
          .map((path, index) => ({
            id: `dsh-patch-${index}`,
            paths: [resolvePath(facts.app.path, path)],
            successMessage: `配置补丁已找到：${path}`,
            failureMessage: `配置补丁不存在：${path}`,
            actions: [{ id: LAUNCH_CHECK_ACTION_IDS.OpenLaunchSettings, label: '启动参数' }]
          }))
      ])
      const version = facts.runtime.node?.version
      if (version) {
        const manifest = await api.fs.readTextFile(resolvePath(facts.app.path, dshPackageManifest))
        const required = JSON.parse(manifest.content).engines?.node ?? '^22.19.0 || >=24.0.0'
        const supported = satisfiesVersionRange(version, required)
        checks.push({
          id: 'dsh-node-version',
          stage: 'runtime',
          passed: supported,
          severity: supported ? 'info' : 'error',
          message: supported
            ? `Node ${version}`
            : `当前 dsh 需要 Node ${required}，已选择 ${version}`,
          actions: supported
            ? undefined
            : [{ id: LAUNCH_CHECK_ACTION_IDS.OpenLaunchSettings, label: '启动参数' }]
        })
      }
      const url = new URL(serverUrl(facts.params))
      checks.push(
        ...(await api.launch.checkHttpPort(
          Number(url.port),
          'dsh-port',
          url.hostname.replace(/^\[|\]$/g, '')
        ))
      )
      return checks
    }
  }
}
