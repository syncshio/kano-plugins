import type { PluginApi } from '@syncshio/kano-plugin-sdk'

export async function readWebUIConfig(
  configPath: string,
  api: PluginApi
): Promise<Record<string, unknown>> {
  const fsApi = api.fs
  if (!(await fsApi.exists(configPath))) {
    return {}
  }

  const raw = await fsApi.readFile(configPath)
  if (!raw.trim()) {
    return {}
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(
      `无法解析 ${configPath.split(/[\\/]/).pop()}: ${error instanceof Error ? error.message : error}`,
      { cause: error }
    )
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${configPath.split(/[\\/]/).pop()} 格式无效: 根节点必须是对象`)
  }

  return parsed as Record<string, unknown>
}
