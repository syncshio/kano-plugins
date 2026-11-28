/**
 * SD-WebUI 参数定义
 *
 * 定义所有启动参数
 */

import type { ParamGroup, ParamDefinition } from '@syncshio/kano-plugin-sdk'
import {
  VramOptimization,
  XAttnOptimization,
  ThemeType,
  CudaAllocatorBackend,
  recommendVramOptimization
} from './types'

// ============================================
// 参数分组
// ============================================

export const PARAM_GROUPS: ParamGroup[] = [
  {
    id: 'performance',
    label: '性能优化',
    icon: 'i-lucide-zap',
    order: 1
  },
  {
    id: 'network',
    label: '网络设置',
    icon: 'i-lucide-globe',
    order: 2
  },
  {
    id: 'ui',
    label: '界面设置',
    icon: 'i-lucide-palette',
    order: 3
  },
  {
    id: 'security',
    label: '安全设置',
    icon: 'i-lucide-shield',
    order: 4,
    collapsed: true
  },
  {
    id: 'advanced',
    label: '高级选项',
    icon: 'i-lucide-settings-2',
    order: 5,
    collapsed: true
  },
  {
    id: 'debug',
    label: '调试选项',
    icon: 'i-lucide-bug',
    order: 6,
    collapsed: true
  }
]

// ============================================
// 参数定义
// ============================================

export const PARAM_DEFINITIONS: ParamDefinition[] = [
  // === 性能优化 ===

  {
    id: 'vramOptimization',
    label: 'VRAM 优化',
    type: 'select',
    group: 'performance',
    order: 1,
    audience: 'basic',
    options: [
      {
        value: VramOptimization.None,
        label: '无优化 (12GB+)',
        description: '适用于 12GB 以上显存'
      },
      {
        value: VramOptimization.MediumSdxl,
        label: 'SDXL 中等优化 (8GB+)',
        description: '适用于 8GB 显存生成 SDXL',
        available: { minCommit: '016554e43740e0b7ded75e89255de81270de9d6c' }
      },
      {
        value: VramOptimization.Medium,
        label: '中等优化 (4GB+)',
        description: '适用于 4-8GB 显存'
      },
      {
        value: VramOptimization.Low,
        label: '低显存优化',
        description: '适用于 4GB 以下显存，性能较慢'
      },
      {
        value: VramOptimization.Full,
        label: '完全卸载到内存',
        description: '将所有模型卸载到内存，极端低显存模式',
        audience: 'expert'
      }
    ],
    default: VramOptimization.None,
    defaultFn: (ctx) => recommendVramOptimization(ctx.vramMB)
  },

  {
    id: 'xattnOptimization',
    label: '注意力优化',
    type: 'select',
    group: 'performance',
    order: 2,
    audience: 'basic',
    available: { not: { forks: ['vladmandic'] } },
    options: [
      {
        value: XAttnOptimization.AutoXformers,
        label: '自动 (xformers)',
        available: { minCommit: 'dc1117233ef8f9b25ff1ac40b158f20b70ba2fcb' }
      },
      {
        value: XAttnOptimization.ForceXformers,
        label: '强制 xformers',
        audience: 'advanced',
        available: { minCommit: '3061cdb7b610d4ba7f1ea695d9d6364b591e5bc7' }
      },
      {
        value: XAttnOptimization.XformersFlashAttention,
        label: 'xformers + Flash Attention',
        available: { minCommit: '3262e825cc542ff634e6ba2e3a162eafdc6c1bba' }
      },
      {
        value: XAttnOptimization.ScaledDotProduct,
        label: 'Scaled Dot Product',
        available: { minCommit: 'fec0a895119a124a295e3dad5205de5766031dc7' }
      },
      {
        value: XAttnOptimization.ScaledDotProductNoMem,
        label: 'SDP (无内存优化)',
        available: { minCommit: '37acba263389e22bc46cfffc80b2ca8b76a85287' }
      },
      {
        value: XAttnOptimization.SubQuad,
        label: 'Sub-Quadratic',
        available: { minCommit: 'd782a95967c9eea753df3333cd1954b6ec73eba0' }
      },
      { value: XAttnOptimization.Auto, label: '自动 (PyTorch 默认)' },
      { value: XAttnOptimization.ForceDoggettx, label: 'Doggettx 分割注意力' },
      { value: XAttnOptimization.ForceInvokeAI, label: 'InvokeAI 分割注意力' },
      { value: XAttnOptimization.ForceV1, label: 'V1 旧版分割', audience: 'expert' },
      { value: XAttnOptimization.Disable, label: '禁用优化', audience: 'expert' }
    ],
    default: XAttnOptimization.AutoXformers
  },

  {
    id: 'noHalf',
    label: '禁用半精度',
    description: '使用全精度浮点数，增加显存使用但可能提高兼容性',
    type: 'boolean',
    group: 'performance',
    order: 3,
    audience: 'advanced',
    default: false,
    defaultFn: (ctx) => ctx.useCPU || !ctx.supportsHalfPrecision,
    cli: '--no-half',
    warning: '启用后会显著增加显存使用'
  },

  {
    id: 'noHalfVae',
    label: '禁用 VAE 半精度',
    description: 'VAE 使用全精度，可解决某些图像问题',
    type: 'boolean',
    group: 'performance',
    order: 4,
    audience: 'advanced',
    default: false,
    defaultFn: (ctx) => !ctx.supportsHalfPrecision,
    cli: '--no-half-vae'
  },

  {
    id: 'upcastSampling',
    label: 'Upcast Sampling',
    description: '采样时使用高精度，可改善某些情况下的图像质量',
    type: 'boolean',
    group: 'performance',
    order: 5,
    audience: 'advanced',
    available: { minCommit: '84d9ce30cb427759547bc7876ed80ab91787d175' },
    default: false,
    defaultFn: (ctx) => ctx.selection?.backend === 'directml',
    cli: '--upcast-sampling'
  },

  {
    id: 'optChannelsLast',
    label: 'Channels Last 内存格式',
    description: '使用 Channels Last 内存格式优化性能（仅 CUDA）',
    type: 'boolean',
    group: 'performance',
    order: 6,
    audience: 'advanced',
    available: { backend: ['cuda'] },
    default: false,
    cli: '--opt-channelslast'
  },

  {
    id: 'disableNanCheck',
    label: '禁用 NaN 检查',
    type: 'boolean',
    group: 'performance',
    order: 7,
    audience: 'expert',
    available: { minCommit: 'c361b89026442f3412162657f330d500b803e052' },
    default: false,
    cli: '--disable-nan-check'
  },

  {
    id: 'alwaysBatchCondUncond',
    label: '总是批处理条件',
    description: '低显存模式下批处理条件和非条件去噪',
    type: 'boolean',
    group: 'performance',
    order: 8,
    audience: 'expert',
    showWhen: {
      or: [
        { param: 'vramOptimization', equals: VramOptimization.Low },
        { param: 'vramOptimization', equals: VramOptimization.Medium }
      ]
    },
    available: {
      and: [
        { not: { forks: ['vladmandic'] } },
        { maxCommit: 'd02c4da483a656331f641224fe5da5f694580066' }
      ]
    },
    default: false,
    cli: '--always-batch-cond-uncond'
  },

  {
    id: 'cudaAllocatorBackend',
    label: 'CUDA 内存分配器',
    type: 'select',
    group: 'performance',
    order: 9,
    audience: 'expert',
    available: { backend: ['cuda'] },
    options: [
      { value: CudaAllocatorBackend.Native, label: '原生分配器' },
      {
        value: CudaAllocatorBackend.CudaMallocAsync,
        label: 'cudaMallocAsync (推荐)',
        available: { backendFeature: 'memoryPools' }
      }
    ],
    default: CudaAllocatorBackend.Native,
    defaultFn: (ctx) =>
      ctx.selection?.features.memoryPools
        ? CudaAllocatorBackend.CudaMallocAsync
        : CudaAllocatorBackend.Native
  },

  {
    id: 'useAccelerate',
    label: '使用 Accelerate',
    description: '通过 Accelerate 库启动，支持分布式训练',
    type: 'boolean',
    group: 'performance',
    order: 10,
    audience: 'expert',
    default: false
  },

  // === 网络设置 ===

  {
    id: 'port',
    label: '端口',
    type: 'port',
    group: 'network',
    order: 1,
    audience: 'basic',
    min: 1,
    max: 65535,
    default: 7860,
    cli: { arg: '--port', format: 'value', when: 'changed' }
  },

  {
    id: 'listen',
    label: '监听所有地址',
    description: '允许从其他设备访问 WebUI',
    type: 'boolean',
    group: 'network',
    order: 2,
    audience: 'basic',
    default: false,
    cli: '--listen',
    warning: '启用后任何能访问你网络的人都可以使用 WebUI'
  },

  {
    id: 'serverName',
    label: '服务器地址',
    description: '指定服务器绑定地址（留空使用 127.0.0.1）',
    type: 'string',
    group: 'network',
    order: 3,
    audience: 'advanced',
    placeholder: '127.0.0.1',
    default: '',
    cli: { arg: '--server-name', format: 'value', when: 'truthy' }
  },

  {
    id: 'share',
    label: 'Gradio Share',
    description: '创建公共 Gradio 链接',
    type: 'boolean',
    group: 'network',
    order: 4,
    audience: 'advanced',
    default: false,
    cli: '--share',
    warning: '会创建一个可从互联网访问的公共链接'
  },

  {
    id: 'gradioAuth',
    label: 'Gradio 认证',
    description: '设置 WebUI 访问密码（格式：用户名:密码）',
    type: 'string',
    group: 'network',
    order: 5,
    audience: 'advanced',
    placeholder: 'admin:password',
    default: '',
    cli: { arg: '--gradio-auth', format: 'value', when: 'truthy' }
  },

  {
    id: 'apiAuth',
    label: 'API 认证',
    description: '设置 API 访问密码（格式：用户名:密码）',
    type: 'string',
    group: 'network',
    order: 6,
    audience: 'advanced',
    placeholder: 'admin:password',
    default: '',
    cli: { arg: '--api-auth', format: 'value', when: 'truthy' }
  },

  {
    id: 'corsDomains',
    label: 'CORS 允许域名',
    description: '允许跨域请求的域名列表（逗号分隔）',
    type: 'string',
    group: 'network',
    order: 7,
    audience: 'expert',
    placeholder: 'http://localhost:3000',
    default: ''
  },

  // === 界面设置 ===

  {
    id: 'theme',
    label: '主题',
    type: 'select',
    group: 'ui',
    order: 1,
    audience: 'basic',
    available: { not: { forks: ['vladmandic'] } },
    options: [
      { value: ThemeType.FollowLauncher, label: '跟随启动器' },
      { value: ThemeType.Auto, label: '跟随系统' },
      { value: ThemeType.Light, label: '浅色' },
      { value: ThemeType.Dark, label: '深色' }
    ],
    default: ThemeType.FollowLauncher
  },

  {
    id: 'autoLaunch',
    label: '自动打开浏览器',
    type: 'boolean',
    group: 'ui',
    order: 2,
    audience: 'basic',
    default: false,
    cli: '--autolaunch'
  },

  {
    id: 'freezeSettings',
    label: '冻结设置',
    description: '禁止通过 WebUI 修改设置',
    type: 'boolean',
    group: 'ui',
    order: 3,
    audience: 'advanced',
    default: false,
    cli: '--freeze-settings'
  },

  // === 安全设置 ===

  {
    id: 'api',
    label: '启用 API',
    type: 'boolean',
    group: 'security',
    order: 1,
    audience: 'basic',
    available: { not: { forks: ['vladmandic'] } },
    default: true,
    cli: '--api'
  },

  {
    id: 'noWebUi',
    label: '仅 API 模式',
    description: '禁用 Web 界面，只运行 API',
    type: 'boolean',
    group: 'security',
    order: 2,
    audience: 'advanced',
    available: { not: { forks: ['vladmandic'] } },
    default: false,
    cli: '--nowebui'
  },

  {
    id: 'enableInsecureExtensionAccess',
    label: '允许不安全扩展访问',
    description: '允许扩展访问系统资源',
    type: 'boolean',
    group: 'security',
    order: 3,
    audience: 'advanced',
    default: false,
    warning: '可能存在安全风险'
  },

  {
    id: 'disableSafeUnpickle',
    label: '禁用安全反序列化',
    description: '禁用 pickle 安全检查',
    type: 'boolean',
    group: 'security',
    order: 4,
    audience: 'expert',
    default: false,
    cli: '--disable-safe-unpickle',
    warning: '可能加载恶意模型，请确保模型来源可信'
  },

  {
    id: 'allowCode',
    label: '允许代码执行',
    description: '允许通过 API 执行代码',
    type: 'boolean',
    group: 'security',
    order: 5,
    audience: 'expert',
    default: false,
    cli: '--allow-code',
    warning: '严重安全风险，不建议启用'
  },

  // === 高级选项 ===

  {
    id: 'skipInstall',
    label: '跳过依赖安装',
    description: '跳过启动时的依赖检查和安装',
    type: 'boolean',
    group: 'advanced',
    order: 1,
    audience: 'expert',
    default: false,
    env: (value) => (value ? { PIP_NO_DEPS: 'true' } : {})
  },

  {
    id: 'noHashing',
    label: '禁用模型哈希',
    type: 'boolean',
    group: 'advanced',
    order: 2,
    audience: 'advanced',
    available: { minCommit: '81823407d9b3c3daf2f9de59e0d75ef9a257f902' },
    default: false,
    cli: '--no-hashing'
  },

  {
    id: 'gradioQueue',
    label: '启用 Gradio 队列',
    type: 'boolean',
    group: 'advanced',
    order: 3,
    audience: 'expert',
    available: {
      and: [
        { minCommit: '63b824376c49013880ff44c260ea426e2899511e' },
        { maxCommit: '43a0912a07376fd045095de0fea54de098b113ef' }
      ]
    },
    default: false,
    cli: '--gradio-queue'
  },

  {
    id: 'noGradioQueue',
    label: '禁用 Gradio 队列',
    type: 'boolean',
    group: 'advanced',
    order: 4,
    audience: 'expert',
    available: { minCommit: 'af2db25c84c9a226ab34959e868fc18740418b4b' },
    default: false
  },

  {
    id: 'huggingfaceOfflineMode',
    label: 'Huggingface 离线模式',
    description: '禁用 Huggingface 在线下载',
    type: 'boolean',
    group: 'advanced',
    order: 5,
    audience: 'advanced',
    default: false,
    env: (value) => (value ? { TRANSFORMERS_OFFLINE: '1', HF_HUB_OFFLINE: '1' } : {})
  },

  {
    id: 'launchLiveOutput',
    label: '启动实时输出',
    type: 'boolean',
    group: 'advanced',
    order: 6,
    audience: 'advanced',
    default: false,
    env: { name: 'WEBUI_LAUNCH_LIVE_OUTPUT', format: 'boolean' }
  },

  {
    id: 'extraArgs',
    label: '额外启动参数',
    type: 'text',
    group: 'advanced',
    order: 100,
    audience: 'expert',
    placeholder: '--custom-arg value',
    default: ''
  },

  // === 调试选项 ===

  {
    id: 'uiDebugMode',
    label: 'UI 调试模式',
    type: 'boolean',
    group: 'debug',
    order: 1,
    audience: 'expert',
    available: { not: { forks: ['vladmandic'] } },
    default: false,
    cli: '--ui-debug-mode'
  }
]
