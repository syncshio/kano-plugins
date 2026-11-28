import type { PluginApi } from '@syncshio/kano-plugin-sdk'
import type { LaunchFacts, LaunchProvider, LaunchRuleContext } from '@syncshio/kano-plugin-sdk'

import { CudaAllocatorBackend, ThemeType, VramOptimization, XAttnOptimization } from '../types'

const DEFAULT_CUDA_ALLOC_CONF = 'garbage_collection_threshold:0.9,max_split_size_mb:512'

function removeFlag(args: string[], flag: string, consumeValue: boolean = false): string[] {
  const next: string[] = []

  for (let index = 0; index < args.length; index += 1) {
    if (args[index] !== flag) {
      next.push(args[index])
      continue
    }

    if (consumeValue && index + 1 < args.length) {
      index += 1
    }
  }

  return next
}

function applyPrecisionArgs(ctx: LaunchRuleContext, args: string[], warnings: string[]): string[] {
  if (ctx.repo?.forkId === 'vladmandic') {
    return args
  }

  let nextArgs = [...args]
  nextArgs = removeFlag(nextArgs, '--no-half')
  nextArgs = removeFlag(nextArgs, '--no-half-vae')
  nextArgs = removeFlag(nextArgs, '--upcast-sampling')
  nextArgs = removeFlag(nextArgs, '--precision', true)

  const backend = ctx.selection?.backend
  const explicitNoHalf = ctx.getParam<boolean>('noHalf', false)
  const explicitNoHalfVae = ctx.getParam<boolean>('noHalfVae', false)
  const requestedUpcastSampling = ctx.getParam<boolean>('upcastSampling', false)
  const shouldUsePrecisionFull = backend === 'cpu' || backend === 'directml'
  let shouldUseNoHalf = backend === 'cpu' || explicitNoHalf

  if (requestedUpcastSampling) {
    if (ctx.isCommitAfter('84d9ce30cb427759547bc7876ed80ab91787d175') && !shouldUseNoHalf) {
      nextArgs.push('--upcast-sampling')
    } else {
      shouldUseNoHalf = true
      warnings.push('当前源码版本不支持 upcast-sampling，已回退到 no-half')
    }
  }

  if (shouldUsePrecisionFull) {
    nextArgs.push('--precision', 'full')
  }

  if (shouldUseNoHalf) {
    nextArgs.push('--no-half')
  }

  if (explicitNoHalfVae && !shouldUseNoHalf) {
    nextArgs.push('--no-half-vae')
  } else if (explicitNoHalfVae && shouldUseNoHalf) {
    warnings.push('no-half 已覆盖 VAE 精度设置，no-half-vae 已省略')
  }

  return nextArgs
}

export function buildLaunchPrelude(useAccelerate: boolean): string[] {
  if (!useAccelerate) {
    return []
  }

  return ['-m', 'accelerate.commands.launch', '--num_cpu_threads_per_process=6']
}

function buildVramArgs(ctx: LaunchRuleContext): string[] {
  const args: string[] = []
  const vram = ctx.getParam<VramOptimization>('vramOptimization', VramOptimization.None)

  switch (vram) {
    case VramOptimization.Low:
      args.push('--lowvram')
      break
    case VramOptimization.Medium:
      args.push('--medvram')
      break
    case VramOptimization.MediumSdxl:
      if (ctx.isCommitAfter('016554e43740e0b7ded75e89255de81270de9d6c')) {
        args.push('--medvram-sdxl')
      } else {
        args.push('--medvram')
      }
      break
    case VramOptimization.Full:
      args.push('--lowram')
      break
  }

  return args
}

function buildXAttnArgs(ctx: LaunchRuleContext): string[] {
  const args: string[] = []
  const fork = ctx.repo?.forkId

  if (fork === 'vladmandic') {
    return args
  }

  const xattn = ctx.getParam<XAttnOptimization>('xattnOptimization', XAttnOptimization.AutoXformers)

  switch (xattn) {
    case XAttnOptimization.AutoXformers:
      if (
        ctx.selection?.backend === 'directml' &&
        ctx.isCommitAfter('d782a95967c9eea753df3333cd1954b6ec73eba0')
      ) {
        args.push('--opt-sub-quad-attention')
      } else if (ctx.isCommitAfter('dc1117233ef8f9b25ff1ac40b158f20b70ba2fcb')) {
        args.push('--xformers')
      }
      break
    case XAttnOptimization.ForceXformers:
      if (ctx.isCommitAfter('3061cdb7b610d4ba7f1ea695d9d6364b591e5bc7')) {
        args.push('--force-enable-xformers')
      }
      break
    case XAttnOptimization.XformersFlashAttention:
      if (ctx.isCommitAfter('3262e825cc542ff634e6ba2e3a162eafdc6c1bba')) {
        args.push('--xformers')
        args.push('--xformers-flash-attention')
      }
      break
    case XAttnOptimization.ScaledDotProduct:
      if (ctx.isCommitAfter('fec0a895119a124a295e3dad5205de5766031dc7')) {
        args.push('--opt-sdp-attention')
      }
      break
    case XAttnOptimization.ScaledDotProductNoMem:
      if (ctx.isCommitAfter('37acba263389e22bc46cfffc80b2ca8b76a85287')) {
        args.push('--opt-sdp-no-mem-attention')
      }
      break
    case XAttnOptimization.SubQuad:
      if (ctx.isCommitAfter('d782a95967c9eea753df3333cd1954b6ec73eba0')) {
        args.push('--opt-sub-quad-attention')
      }
      break
    case XAttnOptimization.ForceDoggettx:
      args.push('--opt-split-attention')
      break
    case XAttnOptimization.ForceInvokeAI:
      args.push('--opt-split-attention-invokeai')
      break
    case XAttnOptimization.ForceV1:
      args.push('--opt-split-attention-v1')
      break
    case XAttnOptimization.Disable:
      args.push('--disable-opt-split-attention')
      break
  }

  return args
}

function buildThemeArgs(ctx: LaunchRuleContext): string[] {
  const args: string[] = []
  const fork = ctx.repo?.forkId

  if (fork === 'vladmandic') {
    return args
  }

  const theme = ctx.getParam<ThemeType>('theme', ThemeType.FollowLauncher)

  switch (theme) {
    case ThemeType.Light:
      args.push('--theme', 'light')
      break
    case ThemeType.Dark:
      args.push('--theme', 'dark')
      break
  }

  return args
}

function buildCorsArgs(ctx: LaunchRuleContext): string[] {
  const args: string[] = []
  const cors = ctx.getParam<string>('corsDomains', '')

  if (!cors) return args

  const domains = cors
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  const needsWildcard = domains.some((value) => value.includes('*'))

  for (const domain of domains) {
    if (needsWildcard) {
      args.push('--cors-allow-origins-regex', domain.replace(/\*/g, '.*'))
    } else {
      args.push('--cors-allow-origins', domain)
    }
  }

  return args
}

function shouldSkipTorchCudaTest(
  ctx: LaunchRuleContext,
  backend: NonNullable<LaunchRuleContext['selection']>['backend']
): boolean {
  return ctx.repo?.forkId !== 'vladmandic' && !['cuda', 'hip', 'zluda'].includes(backend)
}

function shouldSetDeviceId(
  ctx: LaunchRuleContext,
  backend: NonNullable<LaunchRuleContext['selection']>['backend']
): boolean {
  const ordinal = ctx.selection?.gpuOrdinal
  if (ordinal === undefined) {
    return false
  }

  if (ctx.getParam<boolean>('useAccelerate', false)) {
    return true
  }

  return ordinal !== 0 && !['cuda', 'cpu', 'hip', 'zluda', 'level-zero'].includes(backend)
}

function applyDeviceBindingEnv(
  ctx: LaunchRuleContext,
  backend: NonNullable<LaunchRuleContext['selection']>['backend'],
  env: Record<string, string>
): void {
  if (backend === 'cuda' && ctx.selection?.gpuOrdinal !== undefined) {
    env.CUDA_VISIBLE_DEVICES = String(ctx.selection.gpuOrdinal)
  } else {
    env.CUDA_VISIBLE_DEVICES = '-1'
  }

  if (['hip', 'zluda'].includes(backend) && ctx.selection?.gpuOrdinal !== undefined) {
    env.HIP_VISIBLE_DEVICES = String(ctx.selection.gpuOrdinal)
  } else {
    env.HIP_VISIBLE_DEVICES = '-1'
  }

  if (backend === 'level-zero' && ctx.selection?.gpuOrdinal !== undefined) {
    env.ONEAPI_DEVICE_SELECTOR = `level_zero:${ctx.selection.gpuOrdinal}`
  } else {
    env.ONEAPI_DEVICE_SELECTOR = '!*'
  }
}

async function appendSourceTreeBackendArgs(
  ctx: LaunchRuleContext,
  backend: 'cuda' | 'directml',
  args: string[]
): Promise<void> {
  const cmdArgsPath = 'modules/cmd_args.py'
  const hasBackendFlag = await ctx.hasFeature({
    fileContains: { path: cmdArgsPath, pattern: '--backend' }
  })
  const hasDeviceNameFlag = await ctx.hasFeature({
    fileContains: { path: cmdArgsPath, pattern: '--device-name' }
  })

  if (hasBackendFlag) {
    args.push('--backend', backend)
  }

  if (hasDeviceNameFlag) {
    args.push('--device-name', backend)
  }
}

function assertNeverBackend(value: never): never {
  throw new Error(`Unsupported backend: ${value}`)
}

async function buildBackendArgs(
  ctx: LaunchRuleContext
): Promise<{ args: string[]; env: Record<string, string> }> {
  const args: string[] = []
  const env: Record<string, string> = {}
  const backend = ctx.selection?.backend

  if (!backend) return { args, env }

  applyDeviceBindingEnv(ctx, backend, env)

  switch (backend) {
    case 'cuda': {
      const allocator = ctx.getParam<CudaAllocatorBackend>(
        'cudaAllocatorBackend',
        CudaAllocatorBackend.Native
      )

      env.PYTORCH_CUDA_ALLOC_CONF =
        allocator === CudaAllocatorBackend.CudaMallocAsync
          ? 'backend:cudaMallocAsync'
          : DEFAULT_CUDA_ALLOC_CONF

      if (ctx.selection?.features.bf16) {
        env.TORCH_CUDNN_V8_API_ENABLED = '1'
        env.CUDA_MODULE_LOADING = 'LAZY'
      }

      await appendSourceTreeBackendArgs(ctx, 'cuda', args)
      break
    }
    case 'hip':
      env.PYTORCH_HIP_ALLOC_CONF = DEFAULT_CUDA_ALLOC_CONF
      break
    case 'zluda':
      env.PYTORCH_HIP_ALLOC_CONF = DEFAULT_CUDA_ALLOC_CONF
      args.push('--use-cpu', 'interrogate')
      break
    case 'directml':
      args.push('--use-directml')
      await appendSourceTreeBackendArgs(ctx, 'directml', args)
      break
    case 'level-zero':
      args.push('--use-ipex')
      break
    case 'mps':
      break
    case 'cpu':
      args.push('--use-cpu', 'all')
      break
    default:
      assertNeverBackend(backend)
  }

  if (shouldSetDeviceId(ctx, backend)) {
    args.push('--device-id', String(ctx.selection?.gpuOrdinal))
  }

  if (shouldSkipTorchCudaTest(ctx, backend)) {
    args.push('--skip-torch-cuda-test')
  }

  return { args, env }
}

export async function compileSdWebuiLaunch(
  facts: LaunchFacts,
  provider: LaunchProvider,
  api: PluginApi
) {
  return api.launch.compileLaunchProvider(facts, provider, async ({ ctx, build }) => {
    const warnings: string[] = []
    let finalArgs = [...build.args]
    const finalEnv = { ...build.env }

    finalArgs.push(...buildVramArgs(ctx))
    finalArgs.push(...buildXAttnArgs(ctx))
    finalArgs.push(...buildThemeArgs(ctx))
    finalArgs.push(...buildCorsArgs(ctx))

    const backendResult = await buildBackendArgs(ctx)
    finalArgs.push(...backendResult.args)
    Object.assign(finalEnv, backendResult.env)

    const listen = ctx.getParam<boolean>('listen', false)
    const share = ctx.getParam<boolean>('share', false)
    const enableInsecure = ctx.getParam<boolean>('enableInsecureExtensionAccess', false)

    if ((listen || share) && enableInsecure) {
      if (ctx.isCommitAfter('dc1117233ef8f9b25ff1ac40b158f20b70ba2fcb')) {
        finalArgs.push('--enable-insecure-extension-access')
      }
    }

    const skipInstall = ctx.getParam<boolean>('skipInstall', false)
    if (skipInstall) {
      if (ctx.repo?.forkId === 'vladmandic') {
        finalArgs.push('--skip-requirements', '--skip-extensions', '--skip-git', '--skip-torch')
      } else if (ctx.isCommitAfter('e79a0e09f5a5e50aeb8b13b0a1b6d12f4c18a5ea')) {
        finalArgs.push('--skip-install')
      }
    }

    if (ctx.repo?.forkId === 'vladmandic') {
      finalEnv.TORCH_COMMAND = 'skip'
      finalEnv.XFORMERS_PACKAGE = 'skip'

      const noWebUi = ctx.getParam<boolean>('noWebUi', false)
      if (noWebUi) {
        const idx = finalArgs.indexOf('--nowebui')
        if (idx !== -1) {
          finalArgs[idx] = '--api-only'
        }
      }
    }

    finalArgs = applyPrecisionArgs(ctx, finalArgs, warnings)

    if (finalArgs.includes('--lowvram') && finalArgs.includes('--medvram')) {
      warnings.push('lowvram 和 medvram 同时启用，将使用 lowvram')
      finalArgs = removeFlag(finalArgs, '--medvram')
    }

    if (finalArgs.includes('--no-half')) {
      const hadNoHalfVae = finalArgs.includes('--no-half-vae')
      finalArgs = removeFlag(finalArgs, '--no-half-vae')

      if (hadNoHalfVae) {
        warnings.push('no-half 已包含 VAE，no-half-vae 是多余的')
      }
    }

    return {
      args: finalArgs,
      env: finalEnv,
      warnings: [...build.warnings, ...warnings]
    }
  })
}
