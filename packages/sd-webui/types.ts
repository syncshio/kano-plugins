/**
 * SD-WebUI 插件特定类型
 *
 * 包含 SD-WebUI 特有的枚举和类型定义
 */

/** VRAM 优化级别 */
export enum VramOptimization {
  /** 无优化（12GB+） */
  None = 'none',
  /** SDXL 中等优化（8GB+） */
  MediumSdxl = 'medvram-sdxl',
  /** 中等优化（4GB+） */
  Medium = 'medvram',
  /** 低显存优化（4GB-） */
  Low = 'lowvram',
  /** 完全卸载到内存 */
  Full = 'lowram'
}

/** 交叉注意力优化类型 */
export enum XAttnOptimization {
  /** 自动检测 xformers */
  AutoXformers = 'auto-xformers',
  /** 强制启用 xformers */
  ForceXformers = 'force-xformers',
  /** xformers + Flash Attention */
  XformersFlashAttention = 'xformers-flash-attn',
  /** Scaled Dot Product */
  ScaledDotProduct = 'sdp',
  /** SDP (无内存优化) */
  ScaledDotProductNoMem = 'sdp-no-mem',
  /** Sub-Quadratic */
  SubQuad = 'sub-quad',
  /** 自动（PyTorch 默认） */
  Auto = 'auto',
  /** Doggettx 分割注意力 */
  ForceDoggettx = 'doggettx',
  /** InvokeAI 分割注意力 */
  ForceInvokeAI = 'invokeai',
  /** V1 旧版分割 */
  ForceV1 = 'v1',
  /** 禁用优化 */
  Disable = 'disable'
}

/** 主题类型 */
export enum ThemeType {
  /** 跟随启动器 */
  FollowLauncher = 'follow-launcher',
  /** 跟随系统 */
  Auto = 'auto',
  /** 浅色 */
  Light = 'light',
  /** 深色 */
  Dark = 'dark'
}

/** CUDA 内存分配器 */
export enum CudaAllocatorBackend {
  /** 原生分配器 */
  Native = 'native',
  /** cudaMallocAsync (推荐) */
  CudaMallocAsync = 'cudaMallocAsync'
}

import type { GitInfo } from '@syncshio/kano-plugin-sdk'

/** 支持的 Fork 类型 */
export type SupportedFork = 'automatic1111' | 'vladmandic' | 'forge' | 'unknown'

/**
 * 从仓库上下文检测 fork 类型
 *
 * 当前优先使用 repo 上下文，remote URL 仍作为兜底信号。
 */
export function detectForkFromRemote(
  repo: Pick<GitInfo, 'remoteUrl' | 'branch' | 'tags' | 'commit'>
): SupportedFork {
  const url = repo.remoteUrl.toLowerCase()
  const branch = repo.branch.toLowerCase()
  const tags = repo.tags.map((tag) => tag.toLowerCase())

  if (url.includes('vladmandic')) return 'vladmandic'
  if (url.includes('automatic1111')) return 'automatic1111'
  if (url.includes('lllyasviel') || url.includes('forge')) return 'forge'

  if (branch.includes('sdnext') || tags.some((tag) => tag.includes('sdnext'))) {
    return 'vladmandic'
  }

  if (branch.includes('forge') || tags.some((tag) => tag.includes('forge'))) {
    return 'forge'
  }

  if (repo.commit) {
    return 'automatic1111'
  }

  return 'unknown'
}

/**
 * 根据显存大小推荐 VRAM 优化级别
 */
export function recommendVramOptimization(vramMB: number): VramOptimization {
  if (vramMB < 4000) return VramOptimization.Low
  if (vramMB < 8000) return VramOptimization.Medium
  if (vramMB < 12000) return VramOptimization.MediumSdxl
  return VramOptimization.None
}
