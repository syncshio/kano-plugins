/**
 * ComfyUI 扩展提供者（Custom Nodes）
 */

import type {
  ExtensionProvider,
  ExtensionMarketProvider,
  ExtensionMarketItem,
  ExtensionConfig
} from '@syncshio/kano-plugin-sdk'
import { resolvePath } from '@syncshio/kano-plugin-sdk/host'
import { parseNodeImports } from './node-imports'

const COMFYUI_EXTENSION_CONFIG: ExtensionConfig = {
  directory: 'custom_nodes',
  supportsToggle: true
}

interface ComfyUICustomNodeRaw {
  author?: string
  title?: string
  id?: string
  reference?: string
  files?: unknown[]
  install_type?: string
  description?: string
  stars?: number
  tags?: unknown[]
}

interface ComfyUICustomNodeIndex {
  custom_nodes?: ComfyUICustomNodeRaw[]
}

function getRepoName(url: string): string | null {
  const normalized = url
    .trim()
    .replace(/[?#].*$/, '')
    .replace(/\/$/, '')
    .replace(/\.git$/, '')
  return normalized.match(/\/([^/]+)$/)?.[1] ?? null
}

function getFallbackId(title: string): string {
  return title.trim().replace(/\s+/g, '-')
}

function transformComfyUICustomNode(node: ComfyUICustomNodeRaw): ExtensionMarketItem | null {
  if (node.install_type !== 'git-clone') {
    return null
  }

  const gitUrl = node.files?.length === 1 && typeof node.files[0] === 'string' ? node.files[0] : ''
  if (!gitUrl) {
    return null
  }

  const name = node.title?.trim() || getRepoName(gitUrl) || gitUrl
  const homepage = (node.reference?.trim() || gitUrl).replace(/\.git$/, '')
  const tags = node.tags?.filter((tag): tag is string => typeof tag === 'string')

  return {
    id: node.id?.trim() || getRepoName(gitUrl) || getFallbackId(name),
    name,
    description: node.description || '',
    gitUrl,
    author: node.author,
    stars: typeof node.stars === 'number' ? node.stars : undefined,
    tags: tags && tags.length > 0 ? tags : undefined,
    homepage
  }
}

export const extensionProvider: ExtensionProvider = {
  resolveBasePath(app) {
    return resolvePath(app.path, String(app.params.baseDirectory || app.path))
  },
  parseLoadReport: parseNodeImports,
  getConfig() {
    return COMFYUI_EXTENSION_CONFIG
  }
}

export const extensionMarketProvider: ExtensionMarketProvider = {
  sources: [
    {
      id: 'comfy-registry',
      name: 'ComfyUI Manager',
      url: 'https://raw.githubusercontent.com/ltdrdata/ComfyUI-Manager/main/custom-node-list.json',
      description: 'ComfyUI Manager 节点列表',
      type: 'json',
      transform: (data: unknown): ExtensionMarketItem[] => {
        const index = data as ComfyUICustomNodeIndex
        return (index.custom_nodes ?? [])
          .map(transformComfyUICustomNode)
          .filter((item): item is ExtensionMarketItem => item !== null)
      }
    }
  ]
}
