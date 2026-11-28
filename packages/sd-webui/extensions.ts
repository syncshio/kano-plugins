/**
 * SD-WebUI 扩展提供者
 */

import type {
  AppContext,
  PluginApi,
  ExtensionProvider,
  ExtensionMarketProvider,
  ExtensionMarketItem,
  ExtensionConfig,
  ExtensionInfo,
  ExtensionToggleResult
} from '@syncshio/kano-plugin-sdk'
import { readWebUIConfig } from './config'

const SD_WEBUI_EXTENSION_CONFIG: ExtensionConfig = {
  directory: 'extensions',
  supportsToggle: true
}

const SD_WEBUI_SCAN_CONFIG: ExtensionConfig = {
  ...SD_WEBUI_EXTENSION_CONFIG,
  supportsToggle: false
}

const CONFIG_FILE_NAME = 'config.json'
const DISABLED_EXTENSIONS_KEY = 'disabled_extensions'

// SD-WebUI 官方扩展列表的原始格式
interface SDWebUIExtensionRaw {
  name: string
  url: string
  description: string
  added?: string
  tags?: string[]
  full_name?: string
  github_description?: string
  stars?: number
  default_branch?: string
  created_at?: string
  default_branch_commit_sha?: string
  commit_time?: string
}

interface SDWebUIExtensionIndex {
  tags?: Record<string, string>
  extensions?: SDWebUIExtensionRaw[]
}

function getConfigPath(ctx: AppContext): string {
  return `${ctx.path}/${CONFIG_FILE_NAME}`
}

function getDisabledExtensionIds(config: Record<string, unknown>): Set<string> {
  const value = config[DISABLED_EXTENSIONS_KEY]
  if (!Array.isArray(value)) {
    return new Set()
  }

  return new Set(value.filter((item): item is string => typeof item === 'string'))
}

async function scanSDWebUIExtensions(ctx: AppContext, api: PluginApi): Promise<ExtensionInfo[]> {
  const [extensions, config] = await Promise.all([
    api.extensions.defaultScan(ctx, SD_WEBUI_SCAN_CONFIG),
    readWebUIConfig(getConfigPath(ctx), api)
  ])
  const disabledExtensionIds = getDisabledExtensionIds(config)

  return extensions.map((extension) => ({
    ...extension,
    enabled: !disabledExtensionIds.has(extension.id)
  }))
}

async function toggleSDWebUIExtension(
  ctx: AppContext,
  extensionId: string,
  enabled: boolean,
  api: PluginApi
): Promise<ExtensionToggleResult> {
  const config = await readWebUIConfig(getConfigPath(ctx), api)
  const currentValue = config[DISABLED_EXTENSIONS_KEY]
  const disabledExtensions = Array.isArray(currentValue)
    ? currentValue.filter((item): item is string => typeof item === 'string')
    : []
  const nextDisabledExtensions = enabled
    ? disabledExtensions.filter((id) => id !== extensionId)
    : disabledExtensions.includes(extensionId)
      ? disabledExtensions
      : [...disabledExtensions, extensionId]

  if (
    nextDisabledExtensions.length === disabledExtensions.length &&
    nextDisabledExtensions.every((id, index) => id === disabledExtensions[index])
  ) {
    return { enabled }
  }

  config[DISABLED_EXTENSIONS_KEY] = nextDisabledExtensions
  await api.fs.writeFile(getConfigPath(ctx), `${JSON.stringify(config, null, 4)}\n`)
  return { enabled }
}

export const extensionProvider: ExtensionProvider = {
  getConfig() {
    return SD_WEBUI_EXTENSION_CONFIG
  },
  scanExtensions: scanSDWebUIExtensions,
  toggleExtension: toggleSDWebUIExtension
}

/**
 * 将 SD-WebUI 扩展格式转换为 ExtensionMarketItem
 */
function transformSDWebUIExtension(ext: SDWebUIExtensionRaw): ExtensionMarketItem {
  // 从 URL 或 full_name 提取作者
  let author = ''
  if (ext.full_name) {
    author = ext.full_name.split('/')[0]
  } else {
    const match = ext.url.match(/github\.com[/:]([^/]+)\//)
    if (match) {
      author = match[1]
    }
  }

  // 从 URL 提取仓库名作为 ID
  const repoMatch = ext.url.match(/\/([^/]+?)(\.git)?$/)
  const id = repoMatch ? repoMatch[1] : ext.name

  // 构建 homepage
  const homepage = ext.full_name
    ? `https://github.com/${ext.full_name}`
    : ext.url.replace('.git', '')

  return {
    id,
    name: ext.name,
    description: ext.github_description || ext.description,
    gitUrl: ext.url,
    author,
    stars: ext.stars,
    tags: ext.tags,
    homepage,
    branch: ext.default_branch
  }
}

export const extensionMarketProvider: ExtensionMarketProvider = {
  sources: [
    {
      id: 'official',
      name: 'Automatic1111 官方',
      url: 'https://raw.githubusercontent.com/AUTOMATIC1111/stable-diffusion-webui-extensions/master/index.json',
      type: 'json',
      transform: (data: unknown): ExtensionMarketItem[] => {
        const d = data as SDWebUIExtensionIndex
        if (!d.extensions) return []
        return d.extensions.map(transformSDWebUIExtension)
      }
    }
  ]
}
