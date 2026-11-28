import type { CliArgument, LaunchRuleContext } from '@syncshio/kano-plugin-sdk'
import { omniEnvironment } from './omnixpu'
import { sharedModelRoots, managedModelConfig } from './shared-models'

export const DEVICE_ARGS = [
  '--cuda-device',
  '--directml',
  '--oneapi-device-selector',
  '--windows-standalone-build'
]

/** ComfyUI-specific device masks must also be visible to runtime probes. */
export function buildDeviceBindings(ctx: LaunchRuleContext) {
  const args: CliArgument[] = []
  const env = omniEnvironment(ctx)
  if (sharedModelRoots(ctx.params).length) {
    args.push({
      arg: '--extra-model-paths-config',
      values: [{ literal: ctx.resolvePath(managedModelConfig) }]
    })
  }
  if (ctx.getParam('omniXpu')) args.push({ arg: '--windows-standalone-build', format: 'flag' })
  if (ctx.getParam('vramMode') === 'cpu') return { args, env }
  const backend = ctx.selection?.backend
  if (backend === 'cuda' || backend === 'hip' || backend === 'zluda') {
    const devices = ctx.getParam<string>('cudaDevices')
    const defaultDevice = ctx.getParam<number | ''>('defaultDevice')
    if (devices === 'all') args.push({ arg: '--cuda-device', values: [{ literal: 'all' }] })
    else if (devices || defaultDevice === '') {
      const selected = devices || String(ctx.selection?.gpuOrdinal ?? 0)
      args.push({ arg: '--cuda-device', values: [{ literal: selected }] })
      env.CUDA_VISIBLE_DEVICES = env.HIP_VISIBLE_DEVICES = selected
    } else {
      const order = Array.from({ length: 32 }, (_, i) => i).filter(
        (i) => i !== Number(defaultDevice)
      )
      order.unshift(Number(defaultDevice))
      env.CUDA_VISIBLE_DEVICES = env.HIP_VISIBLE_DEVICES = order.join(',')
    }
  } else if (backend === 'directml') {
    args.push({ arg: '--directml', values: [{ literal: ctx.selection?.gpuOrdinal ?? -1 }] })
  } else if (backend === 'level-zero') {
    const selector =
      ctx.getParam<string>('oneapiDeviceSelector') || `level_zero:${ctx.selection?.gpuOrdinal ?? 0}`
    args.push({ arg: '--oneapi-device-selector', values: [{ literal: selector }] })
    env.ONEAPI_DEVICE_SELECTOR = selector
  }
  return { args, env }
}
