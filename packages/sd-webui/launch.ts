/**
 * SD-WebUI 启动逻辑
 */

import type { LaunchProvider } from '@syncshio/kano-plugin-sdk'
import { buildLocalWebviewUrl } from '@syncshio/kano-plugin-sdk/host'

import { OWNED_ARGS } from './launch/preflight/params'
import { PARAM_DEFINITIONS, PARAM_GROUPS } from './params'
import { LAUNCH_PRESETS } from './presets'
import { detectForkFromRemote } from './types'
import { buildLaunchPrelude, compileSdWebuiLaunch } from './launch/compile'
import { runSdWebuiPreflight } from './launch/preflight'

export const launchProvider: LaunchProvider = {
  ownedArgs: OWNED_ARGS,
  extraArgs: { param: 'extraArgs', target: { env: 'COMMANDLINE_ARGS' } },
  entry: {
    type: 'python',
    script: 'launch.py',
    prelude: (ctx) => buildLaunchPrelude(ctx.getParam<boolean>('useAccelerate', false))
  },

  params: PARAM_DEFINITIONS,
  groups: PARAM_GROUPS,
  presets: LAUNCH_PRESETS,
  strategy: {
    requirements: { repo: true, pythonRuntime: true, backendSelection: true },
    preflight: runSdWebuiPreflight,
    compile: (facts, api) => compileSdWebuiLaunch(facts, launchProvider, api)
  },
  detectFork: detectForkFromRemote,

  getWebViewUrl(params: Record<string, unknown>): string {
    return buildLocalWebviewUrl({
      host: params.serverName,
      port: params.port,
      defaultPort: 7860
    })
  }
}
