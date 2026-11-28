/**
 * ComfyUI 预设配置
 */

import type { LaunchPreset } from '@syncshio/kano-plugin-sdk'
import { VramMode, VaePrecision, UnetPrecision } from './types'

export const LAUNCH_PRESETS: LaunchPreset[] = [
  {
    id: 'default',
    name: '默认配置',
    description: '由 ComfyUI 自动选择显存与精度策略，使用 RAM 压力缓存',
    icon: 'i-lucide-check',
    isDefault: true,
    params: {
      port: 8188,
      vramMode: VramMode.Normal,
      vaePrecision: VaePrecision.Auto,
      unetPrecision: UnetPrecision.Auto
    }
  },
  {
    id: 'low-vram',
    name: '低显存',
    description: '关闭动态显存，使用传统低显存模式并减少节点缓存',
    icon: 'i-lucide-gauge',
    params: { omniXpu: false, vramMode: VramMode.Low, dynamicVram: 'disabled', cacheMode: 'none' }
  },
  {
    id: 'troubleshoot',
    name: '节点排查',
    description: '禁用自定义节点并开启调试日志',
    icon: 'i-lucide-wrench',
    params: { omniXpu: false, disableAllCustomNodes: true, verbose: 'DEBUG' }
  },
  {
    id: 'cpu',
    name: 'CPU 模式',
    description: '无 GPU 时使用',
    icon: 'i-lucide-cpu',
    params: {
      port: 8188,
      vramMode: VramMode.CPU,
      vaePrecision: VaePrecision.FP32,
      unetPrecision: UnetPrecision.Auto
    }
  }
]
