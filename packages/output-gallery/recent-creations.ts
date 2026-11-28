import type { PluginApi, RegisteredGalleryInstance } from '@syncshio/kano-plugin-sdk'
import { galleryQuery, galleryScan, hasGalleryRpc, type GalleryRpcFileItem } from './gallery-rpc'
import { normalizePathKey } from './output-gallery'

export interface RecentCreation {
  appId: string
  appName: string
  pluginId: string
  rootPath: string
  name: string
  path: string
  thumbUrl: string
  modified?: string
  modifiedTime: number
}

const EXCLUDED_EXTRA_ROOT_LABELS = new Set(['输入目录', '临时目录', '图生图原图'])

function isNestedPath(child: string, parent: string): boolean {
  const c = normalizePathKey(child)
  const p = normalizePathKey(parent)
  if (!c || !p) return false
  if (c === p) return true
  const prefix = p.endsWith('/') ? p : p + '/'
  return c.startsWith(prefix)
}

export function pruneNestedRoots(roots: readonly string[]): string[] {
  const unique: string[] = []
  const seen = new Set<string>()
  for (const raw of roots) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const key = normalizePathKey(trimmed)
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(trimmed)
  }
  unique.sort((a, b) => {
    const ka = normalizePathKey(a)
    const kb = normalizePathKey(b)
    return ka.length - kb.length || ka.localeCompare(kb)
  })
  const kept: string[] = []
  for (const candidate of unique) {
    if (kept.some((parent) => isNestedPath(candidate, parent))) continue
    kept.push(candidate)
  }
  return kept
}

export function parseModifiedTime(modTime?: string, modTimeUnix?: number): number {
  if (modTime) {
    const parsed = Date.parse(modTime)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  if (typeof modTimeUnix === 'number' && Number.isFinite(modTimeUnix) && modTimeUnix > 0) {
    return modTimeUnix * 1000
  }
  return 0
}

export async function resolveInstanceOutputRoots(
  instance: RegisteredGalleryInstance
): Promise<string[]> {
  const candidates: string[] = []
  if (instance.source.root?.trim()) {
    candidates.push(instance.source.root.trim())
  }
  if (instance.pluginId !== 'comfyui' && typeof instance.source.extraRoots === 'function') {
    try {
      const extras = await instance.source.extraRoots()
      for (const extra of extras ?? []) {
        if (!extra?.path?.trim()) continue
        if (EXCLUDED_EXTRA_ROOT_LABELS.has(extra.label)) continue
        candidates.push(extra.path.trim())
      }
    } catch {
      // Keep primary output root if extraRoots inspection fails.
    }
  }
  return pruneNestedRoots(candidates)
}

export function mergeRecentCreations(
  batches: ReadonlyArray<{
    instance: RegisteredGalleryInstance
    defaultRoot: string
    items: readonly GalleryRpcFileItem[]
  }>,
  mediaFileUrl: (path: string, modified?: string, variant?: 'thumbnail') => string,
  limit = 6
): RecentCreation[] {
  const byPath = new Map<string, RecentCreation>()

  for (const { instance, defaultRoot, items } of batches) {
    for (const item of items) {
      if (!item?.path) continue
      const modified = item.mod_time
      const modifiedTime = parseModifiedTime(modified, item.mod_time_unix)
      const entry: RecentCreation = {
        appId: instance.appId,
        appName: instance.appName,
        pluginId: instance.pluginId,
        rootPath: item.root_path || defaultRoot,
        name: item.name,
        path: item.path,
        modified,
        modifiedTime,
        thumbUrl: mediaFileUrl(item.path, modified, 'thumbnail')
      }
      const key = normalizePathKey(item.path)
      const prev = byPath.get(key)
      if (!prev || entry.modifiedTime > prev.modifiedTime) {
        byPath.set(key, entry)
      }
    }
  }

  return [...byPath.values()]
    .sort(
      (a, b) =>
        b.modifiedTime - a.modifiedTime ||
        a.name.localeCompare(b.name) ||
        a.path.localeCompare(b.path)
    )
    .slice(0, limit)
}

export function sameRecentCreations(
  prev: readonly RecentCreation[],
  next: readonly RecentCreation[]
): boolean {
  if (prev.length !== next.length) return false
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i]
    const b = next[i]
    if (
      a.appId !== b.appId ||
      a.appName !== b.appName ||
      a.path !== b.path ||
      a.modified !== b.modified ||
      a.thumbUrl !== b.thumbUrl
    ) {
      return false
    }
  }
  return true
}

export async function loadRecentCreations(options: {
  api: PluginApi
  instances: readonly RegisteredGalleryInstance[]
  limit?: number
  isStale: () => boolean
  onUpdate: (items: RecentCreation[]) => void
}): Promise<void> {
  const { api, instances, isStale, onUpdate } = options
  const limit = options.limit ?? 6
  if (!instances.length || !hasGalleryRpc(api)) {
    onUpdate([])
    return
  }

  const ordered = [...instances].sort((a, b) => a.appId.localeCompare(b.appId))
  const resolved = await Promise.all(
    ordered.map(async (instance) => ({
      instance,
      roots: await resolveInstanceOutputRoots(instance)
    }))
  )
  if (isStale()) return

  const candidates = resolved.filter((entry) => entry.roots.length > 0)
  if (!candidates.length) {
    onUpdate([])
    return
  }

  const queryAll = async () => {
    const batches = await Promise.all(
      candidates.map(async ({ instance, roots }) => {
        try {
          const res = await galleryQuery(api, {
            roots,
            recursive: true,
            kind: 'image',
            sort: 'latest',
            limit
          })
          return {
            instance,
            defaultRoot: roots[0],
            items: res?.items ?? []
          }
        } catch {
          return { instance, defaultRoot: roots[0], items: [] as GalleryRpcFileItem[] }
        }
      })
    )
    return mergeRecentCreations(
      batches,
      (path, modified, variant) => api.fs.mediaFileUrl(path, modified, variant),
      limit
    )
  }

  const initial = await queryAll()
  if (isStale()) return
  onUpdate(initial)

  const allRoots = pruneNestedRoots(candidates.flatMap((entry) => entry.roots))
  if (!allRoots.length) return

  try {
    const scanRes = await galleryScan(api, allRoots, false)
    if (isStale()) return
    const hasChanges =
      (scanRes?.added ?? 0) > 0 ||
      (scanRes?.updated ?? 0) > 0 ||
      (scanRes?.removed ?? 0) > 0 ||
      (initial.length === 0 && (scanRes?.total ?? 0) > 0)
    if (hasChanges) {
      const fresh = await queryAll()
      if (isStale()) return
      onUpdate(fresh)
    }
  } catch {
    // Keep indexed results silently if incremental scan is unavailable.
  }
}
