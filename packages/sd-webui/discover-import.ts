import type { AppImportDiscovery, PluginApi } from '@syncshio/kano-plugin-sdk'

function commandLineArgs(source: string, batch: boolean): string | undefined {
  // Only read literal assignments. Importing an application never runs its startup script.
  for (const line of source.split(/\r?\n/).reverse()) {
    if (batch) {
      const match = /^\s*@?set\s+(?:"COMMANDLINE_ARGS=(.*)"|COMMANDLINE_ARGS=(.*))\s*$/i.exec(line)
      if (match) return (match[1] ?? match[2]).trim()
    } else {
      const match =
        /^\s*(?:export\s+)?COMMANDLINE_ARGS=(?:"((?:\\.|[^"\\])*)"|'([^']*)'|([^#]*?))\s*(?:#.*)?$/.exec(
          line
        )
      if (match) return (match[1]?.replace(/\\(["\\$\x60])/g, '$1') ?? match[2] ?? match[3]).trim()
    }
  }
  return undefined
}

export async function discoverImport(
  path: string,
  api: PluginApi
): Promise<AppImportDiscovery | null> {
  const scripts = api.launch.isWindowsPlatform()
    ? ['webui-user.bat', 'webui-user.sh']
    : ['webui-user.sh', 'webui-user.bat']
  for (const name of scripts) {
    const script = api.launch.resolvePath(path, name)
    if (!(await api.fs.exists(script))) continue
    const args = commandLineArgs(await api.fs.readFile(script), name.endsWith('.bat'))
    if (args !== undefined) return args ? { initialParams: { extraArgs: args } } : null
  }
  return null
}
