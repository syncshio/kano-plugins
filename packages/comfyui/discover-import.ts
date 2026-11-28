import type { AppImportDiscovery, PluginApi } from '@syncshio/kano-plugin-sdk'

export async function discoverImport(
  path: string,
  api: PluginApi
): Promise<AppImportDiscovery | null> {
  const config = 'extra_model_paths.yaml'
  const pythonPath = api.launch.resolvePath(
    path,
    api.launch.isWindowsPlatform() ? '../python_embeded/python.exe' : '../python_embeded/python'
  )
  const [hasConfig, hasPython] = await Promise.all([
    api.fs.exists(api.launch.resolvePath(path, config)),
    api.fs.exists(pythonPath)
  ])
  if (!hasConfig && !hasPython) return null
  return {
    ...(hasConfig && { initialParams: { extraModelPathsConfig: config } }),
    ...(hasPython && { pythonPath })
  }
}
