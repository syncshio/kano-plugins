import type { LaunchFacts } from '@syncshio/kano-plugin-sdk'

export function parseMajorVersion(version?: string): number | undefined {
  if (!version) {
    return undefined
  }

  const match = version.match(/^(\d+)/)
  if (!match) {
    return undefined
  }

  const parsed = Number.parseInt(match[1], 10)
  return Number.isNaN(parsed) ? undefined : parsed
}

export function readProbeString(
  details: Record<string, unknown> | undefined,
  key: string
): string | undefined {
  const value = details?.[key]
  return typeof value === 'string' ? value : undefined
}

export function readProbeBoolean(
  details: Record<string, unknown> | undefined,
  key: string
): boolean | undefined {
  const value = details?.[key]
  return typeof value === 'boolean' ? value : undefined
}

export function getRuntimeFactsWarning(status: LaunchFacts['runtime']['status']): {
  message: string
  suggestion: string
} {
  if (status === 'failed') {
    return {
      message: '读取 Python runtime 事实失败，无法提前验证 torch/onnxruntime 兼容性',
      suggestion: '请检查已配置的 Python 路径是否可执行，并确认运行时探测 RPC 可正常返回'
    }
  }

  return {
    message: '尚未读取 Python runtime 事实，无法提前验证 torch/onnxruntime 兼容性',
    suggestion: '建议为该实例配置 Python 环境，以便在启动前完成后端兼容性检查'
  }
}
