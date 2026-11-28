import type {
  LaunchFacts,
  LaunchRuleContext,
  ParamDefinition,
  ParamRule
} from '@syncshio/kano-plugin-sdk'
import { selectLaunchCapability } from '@syncshio/kano-plugin-sdk/host'

function isOmniXpuAvailable({
  os,
  selection,
  params
}: Pick<LaunchRuleContext, 'selection' | 'params'> & { os: string }): boolean {
  return (
    os === 'windows' &&
    selection?.backend === 'level-zero' &&
    selection.vendor === 'intel' &&
    selection.selectable &&
    /\bArc\b/i.test(selection.name) &&
    params.vramMode !== 'cpu'
  )
}

export function isOmniXpuEnabled(facts: LaunchFacts): boolean {
  return (
    isOmniXpuAvailable({
      os: facts.host.os.name,
      selection: selectLaunchCapability(facts),
      params: facts.params
    }) && (facts.params.omniXpu ?? true) === true
  )
}

export const OMNIXPU_PARAMS: ParamDefinition[] = [
  {
    id: 'omniXpu',
    label: 'Omni XPU 整合包',
    description: 'Intel Arc 默认优先使用；需要已准备好的 Windows Omni 环境，关闭后使用普通 XPU',
    type: 'boolean',
    defaultFn: isOmniXpuAvailable,
    group: 'performance',
    audience: 'basic',
    showWhen: { param: 'omniXpuAvailable', equals: true }
  },
  {
    id: 'omniSolAttention',
    label: 'Sol-Attn',
    description: '允许工作流中的 Patch Sol-Attn 节点使用内核提供的稀疏注意力',
    type: 'boolean',
    default: true,
    group: 'precision',
    audience: 'advanced',
    showWhen: { param: 'omniXpu', equals: true }
  }
]

export const OMNIXPU_RULES: ParamRule[] = [
  {
    id: 'omnixpu-dynamic-vram',
    params: ['omniXpu', 'dynamicVram', 'vramMode'],
    message: 'Omni XPU 的 AIMDO provider 需要动态显存，请使用自动显存模式并开启动态显存',
    when: {
      and: [
        { param: 'omniXpu', equals: true },
        {
          or: [
            { param: 'dynamicVram', equals: 'disabled' },
            { not: { param: 'vramMode', equals: 'normal' } }
          ]
        }
      ]
    }
  },
  {
    id: 'omnixpu-attention',
    params: ['omniXpu', 'attention'],
    message: '启用 Omni XPU 时请将通用注意力设为自动，由 Omni 使用 CUTE 路由',
    when: {
      and: [{ param: 'omniXpu', equals: true }, { not: { param: 'attention', equals: 'auto' } }]
    }
  }
]

export function resolveComfyuiParams(ctx: LaunchRuleContext): Record<string, unknown> {
  const available = isOmniXpuAvailable(ctx)
  const overrides: Record<string, unknown> = { omniXpuAvailable: available }
  if (ctx.selection?.backend === 'cpu') overrides.vramMode = 'cpu'
  // Recompute visibility without replacing the saved switch when changing devices.
  if (!available) return { ...overrides, omniXpu: false }
  if (ctx.getParam('omniXpu')) {
    if (ctx.getParam('dynamicVram') === 'auto') overrides.dynamicVram = 'enabled'
    if (ctx.getParam('reserveVram') === '') overrides.reserveVram = 4
  }
  return overrides
}

export function omniEnvironment(ctx: LaunchRuleContext): Record<string, string> {
  if (!ctx.getParam('omniXpu')) return {}
  const python = ctx.runtime.python?.path || ctx.app.configuredPythonPath || ''
  const directory = ctx
    .resolvePath(python)
    .replace(/\\/g, '/')
    .replace(/\/[^/]+$/, '')
  const root = directory.replace(/\/Scripts$/i, '')
  const configuredPath = Object.entries(ctx.app.configuredEnv ?? {}).find(
    ([key]) => key.toUpperCase() === 'PATH'
  )?.[1]
  const inheritedPath = String(ctx.runtime.metadata?.path_env ?? '')
  return {
    PYTHONHOME: '',
    PYTHONPATH: '',
    PATH: [
      directory,
      `${root}/Scripts`,
      `${root}/Library/bin`,
      `${root}/Lib/site-packages/torch/lib`,
      configuredPath ?? inheritedPath
    ]
      .filter(Boolean)
      .join(';'),
    OMNIXPU_ENABLE: '1',
    OMNIXPU_PROVIDER_BOOTSTRAP: 'required',
    OMNI_IMAGE_XPU_TARGET: 'bmg',
    OMNI_ATTN_BACKEND: 'cute',
    SOL_ATTN_XPU_EXPERIMENTAL: ctx.getParam('omniSolAttention') ? '1' : '0',
    OMNIXPU_INTERPOLATE_FIX: '0',
    KANO_COMFYUI_OMNIXPU_NODE: ctx.resolvePath(
      `${ctx.getParam('baseDirectory') || ctx.app.path}/custom_nodes/ComfyUI-OmniXPU`
    )
  }
}
