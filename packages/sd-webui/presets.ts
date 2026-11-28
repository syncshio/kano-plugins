/**
 * SD-WebUI 预设配置
 */

import type { LaunchPreset } from '@syncshio/kano-plugin-sdk'
import { VramOptimization, XAttnOptimization } from './types'

export const LAUNCH_PRESETS: LaunchPreset[] = [
  {
    id: 'default',
    name: '默认',
    description: '使用默认配置启动',
    icon: 'i-lucide-rocket',
    params: {},
    isDefault: true
  },
  {
    id: 'low-vram',
    name: '低显存',
    description: '适用于 4GB 以下显存',
    icon: 'i-lucide-gauge',
    params: {
      vramOptimization: VramOptimization.Low,
      xattnOptimization: XAttnOptimization.ScaledDotProduct,
      noHalfVae: true
    }
  },
  {
    id: 'sdxl-optimized',
    name: 'SDXL 优化',
    description: '适用于 SDXL 模型生成',
    icon: 'i-lucide-image',
    params: {
      vramOptimization: VramOptimization.MediumSdxl,
      xattnOptimization: XAttnOptimization.ScaledDotProduct
    },
    available: { minCommit: '016554e43740e0b7ded75e89255de81270de9d6c' }
  },
  {
    id: 'api-only',
    name: '仅 API',
    description: '无 Web 界面，仅运行 API',
    icon: 'i-lucide-terminal',
    params: {
      api: true,
      noWebUi: true
    }
  },
  {
    id: 'share',
    name: '公开分享',
    description: '创建公共访问链接',
    icon: 'i-lucide-share-2',
    params: {
      share: true,
      listen: true
    }
  }
]
