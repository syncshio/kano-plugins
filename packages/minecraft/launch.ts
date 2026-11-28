import type { LaunchProvider } from '@syncshio/kano-plugin-sdk'

const version = '26.1'
const versionBase = `versions/${version}/${version}`
export const versionFile = versionBase + '.json'
const clientJar = versionBase + '.jar'
const mainClass = 'net.minecraft.client.main.Main'

interface ClientLibrary {
  downloads: { artifact: { path: string } }
  rules?: { action: 'allow' | 'disallow'; os?: { name: string } }[]
}

interface ClientManifest {
  id: string
  mainClass: string
  assetIndex: { id: string }
  libraries: ClientLibrary[]
}

function isAllowed(library: ClientLibrary, platform: string): boolean {
  if (!library.rules) return true
  const matching = library.rules.filter((rule) => !rule.os || rule.os.name === platform)
  return matching.at(-1)?.action === 'allow'
}

export const launchProvider: LaunchProvider = {
  entry: { type: 'binary', path: { param: 'javaPath' } },
  dependencies: false,
  params: [
    {
      id: 'javaPath',
      label: 'Java 25 可执行文件',
      description: '选择 Java 25 的 bin/java 或 bin/java.exe。',
      type: 'path',
      pathKind: 'file',
      required: true
    }
  ],
  strategy: {
    requirements: {},
    async compile(facts, api) {
      const draft = await api.launch.compileLaunchProvider(facts, launchProvider)
      const resolve = (relative: string) => api.launch.resolvePath(facts.app.path, relative)
      try {
        const manifest: ClientManifest = JSON.parse(
          (await api.fs.readTextFile(resolve(versionFile))).content
        )
        if (
          manifest.id !== version ||
          manifest.mainClass !== mainClass ||
          !manifest.assetIndex?.id ||
          !manifest.libraries?.length
        ) {
          throw new Error('版本清单与原版 Minecraft 26.1 不匹配')
        }
        const os = facts.host.os.name.toLowerCase()
        const windows = os === 'windows' || os === 'win32'
        const mac = ['darwin', 'macos', 'osx'].includes(os)
        const platform = windows ? 'windows' : mac ? 'osx' : 'linux'
        const classpath = manifest.libraries
          .filter((lib) => isAllowed(lib, platform))
          .map((lib) => 'libraries/' + lib.downloads.artifact.path)
        classpath.push(clientJar)
        draft.args = [
          '-Xmx4G',
          ...(mac ? ['-XstartOnFirstThread'] : []),
          '--sun-misc-unsafe-memory-access=allow',
          '--enable-native-access=ALL-UNNAMED',
          '-cp',
          classpath.join(windows ? ';' : ':'),
          mainClass,
          '--demo',
          '--version',
          version,
          '--gameDir',
          resolve('.kano/minecraft-demo'),
          '--assetsDir',
          resolve('assets'),
          '--assetIndex',
          manifest.assetIndex.id,
          '--username',
          'Player',
          '--uuid',
          '00000000-0000-0000-0000-000000000000',
          '--accessToken',
          '0',
          '--versionType',
          'release'
        ]
        const checks = await api.launch.checkPaths([
          {
            id: 'minecraft-client',
            paths: [resolve(clientJar)],
            successMessage: '已找到游戏客户端',
            failureMessage: '缺少 26.1 客户端 JAR，请补全游戏安装。'
          },
          {
            id: 'minecraft-assets',
            paths: [resolve(`assets/indexes/${manifest.assetIndex.id}.json`)],
            successMessage: '已找到游戏资源索引',
            failureMessage: '缺少 26.1 资源索引，请补全游戏安装。'
          },
          {
            id: 'minecraft-libraries',
            paths: [resolve('libraries')],
            successMessage: '已找到依赖库目录',
            failureMessage: '缺少 libraries 目录，请导入完整游戏目录。'
          }
        ])
        draft.checks = [...(draft.checks ?? []), ...checks]
      } catch (error) {
        draft.checks = [
          ...(draft.checks ?? []),
          {
            id: 'minecraft-installation',
            stage: 'compile',
            severity: 'error',
            passed: false,
            message: '无法读取原版 Minecraft 26.1 安装，请检查游戏目录。',
            suggestion: error instanceof Error ? error.message : String(error)
          }
        ]
      }
      return draft
    }
  }
}
