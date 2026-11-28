import { describe, expect, it, vi } from 'vitest'
import type { PluginApi, RegisteredGalleryInstance } from '@syncshio/kano-plugin-sdk'
import {
  loadRecentCreations,
  mergeRecentCreations,
  pruneNestedRoots,
  resolveInstanceOutputRoots,
  type RecentCreation
} from './recent-creations'

function mediaFileUrl(path: string, modified?: string, variant?: 'thumbnail'): string {
  const url = new URL('http://127.0.0.1/media/file')
  url.searchParams.set('path', path)
  if (modified) url.searchParams.set('modified', modified)
  if (variant) url.searchParams.set('variant', variant)
  return url.href
}

describe('output-gallery recent creations', () => {
  it('excludes ComfyUI input/temp roots and SD WebUI init images while keeping custom output roots', async () => {
    const comfy: RegisteredGalleryInstance = {
      appId: 'comfy-1',
      appName: 'ComfyUI',
      pluginId: 'comfyui',
      source: {
        root: 'D:\\Apps\\ComfyUI\\output',
        describe: () => ({}),
        extraRoots: async () => [
          { label: '输入目录', path: 'D:\\Apps\\ComfyUI\\input' },
          { label: '临时目录', path: 'D:\\Apps\\ComfyUI\\temp' }
        ]
      }
    }
    expect(await resolveInstanceOutputRoots(comfy)).toEqual(['D:\\Apps\\ComfyUI\\output'])

    const sd: RegisteredGalleryInstance = {
      appId: 'sd-1',
      appName: 'SD WebUI',
      pluginId: 'sd-webui',
      source: {
        root: 'D:\\Apps\\SD\\outputs',
        describe: () => ({}),
        extraRoots: async () => [
          { label: '文生图', path: 'D:\\Apps\\SD\\outputs\\txt2img-images' },
          { label: '图生图', path: 'E:\\ExternalRenders\\img2img' },
          { label: '图生图原图', path: 'E:\\ExternalRenders\\init' }
        ]
      }
    }
    expect(await resolveInstanceOutputRoots(sd)).toEqual([
      'D:\\Apps\\SD\\outputs',
      'E:\\ExternalRenders\\img2img'
    ])
  })

  it('prunes nested roots regardless of Windows casing', () => {
    expect(
      pruneNestedRoots(['D:\\SD\\outputs\\txt2img-images', 'd:\\sd\\outputs', 'D:\\SD\\outputs2'])
    ).toEqual(['d:\\sd\\outputs', 'D:\\SD\\outputs2'])
  })

  it('merges and sorts deterministically by mod_time and mod_time_unix with versioned thumbnail URLs', () => {
    const instA: RegisteredGalleryInstance = {
      appId: 'comfy-1',
      appName: 'ComfyUI',
      pluginId: 'comfyui',
      source: { root: '/comfy/output', describe: () => ({}) }
    }
    const instB: RegisteredGalleryInstance = {
      appId: 'sd-1',
      appName: 'SD WebUI',
      pluginId: 'sd-webui',
      source: { root: '/sd/outputs', describe: () => ({}) }
    }

    const items = mergeRecentCreations(
      [
        {
          instance: instA,
          defaultRoot: '/comfy/output',
          items: [
            {
              path: '/comfy/output/older.png',
              root_path: '/comfy/output',
              dir_path: '/comfy/output',
              rel_dir: '',
              name: 'older.png',
              ext: '.png',
              kind: 'image',
              size: 1024,
              mod_time: '2026-11-27T10:00:00.100Z',
              mod_time_unix: 1795773600,
              width: 512,
              height: 512,
              source_format: 'comfyui',
              has_workflow: true,
              favorite: false
            }
          ]
        },
        {
          instance: instB,
          defaultRoot: '/sd/outputs',
          items: [
            {
              path: '/sd/outputs/txt2img-images/newest.png',
              root_path: '/sd/outputs/txt2img-images',
              dir_path: '/sd/outputs/txt2img-images',
              rel_dir: '',
              name: 'newest.png',
              ext: '.png',
              kind: 'image',
              size: 2048,
              mod_time: '2026-11-28T01:05:00.500Z',
              mod_time_unix: 1795827900,
              width: 768,
              height: 768,
              source_format: 'sd-webui',
              has_workflow: false,
              favorite: false
            },
            {
              path: '/sd/outputs/unix-only.png',
              root_path: '/sd/outputs',
              dir_path: '/sd/outputs',
              rel_dir: '',
              name: 'unix-only.png',
              ext: '.png',
              kind: 'image',
              size: 2048,
              mod_time: '',
              mod_time_unix: 1795820000,
              width: 768,
              height: 768,
              source_format: 'sd-webui',
              has_workflow: false,
              favorite: false
            }
          ]
        }
      ],
      mediaFileUrl
    )

    expect(items.map((item) => item.name)).toEqual(['newest.png', 'unix-only.png', 'older.png'])
    expect(items[0].rootPath).toBe('/sd/outputs/txt2img-images')
    expect(new URL(items[0].thumbUrl).searchParams.get('modified')).toBe('2026-11-28T01:05:00.500Z')
    expect(new URL(items[0].thumbUrl).searchParams.get('variant')).toBe('thumbnail')
  })

  it('stays stable across out-of-order RPC responses and refreshes when incremental scan finds new images', async () => {
    let queryRound = 0
    const updates: RecentCreation[][] = []
    const request = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'gallery.query') {
        const roots = (params?.roots as string[]) ?? []
        if (roots[0]?.includes('app-a')) {
          return {
            items: [
              {
                path: '/app-a/output/a-old.png',
                root_path: '/app-a/output',
                dir_path: '/app-a/output',
                rel_dir: '',
                name: 'a-old.png',
                ext: '.png',
                kind: 'image',
                size: 100,
                mod_time: '2026-11-27T08:00:00Z',
                mod_time_unix: 1795766400,
                width: 512,
                height: 512,
                source_format: 'comfyui',
                has_workflow: true,
                favorite: false
              }
            ],
            total: 1,
            has_more: false,
            folders: []
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 15))
        queryRound++
        const items = [
          {
            path: '/app-b/outputs/b-recent.png',
            root_path: '/app-b/outputs',
            dir_path: '/app-b/outputs',
            rel_dir: '',
            name: 'b-recent.png',
            ext: '.png',
            kind: 'image',
            size: 100,
            mod_time: '2026-11-28T00:30:00Z',
            mod_time_unix: 1795825800,
            width: 512,
            height: 512,
            source_format: 'sd-webui',
            has_workflow: false,
            favorite: false
          }
        ]
        if (queryRound >= 2) {
          items.unshift({
            path: '/app-b/outputs/2026-11-28/b-just-generated.png',
            root_path: '/app-b/outputs',
            dir_path: '/app-b/outputs/2026-11-28',
            rel_dir: '2026-11-28',
            name: 'b-just-generated.png',
            ext: '.png',
            kind: 'image',
            size: 100,
            mod_time: '2026-11-28T01:10:00Z',
            mod_time_unix: 1795828200,
            width: 512,
            height: 512,
            source_format: 'sd-webui',
            has_workflow: false,
            favorite: false
          })
        }
        return { items, total: items.length, has_more: false, folders: [] }
      }
      if (method === 'gallery.scan') {
        return {
          total: 3,
          added: 1,
          updated: 0,
          removed: 0,
          duration_ms: 4,
          indexed_at: '2026-11-28'
        }
      }
      return {}
    })

    const gallery = {
      query: vi.fn((params: Record<string, unknown>) => request('gallery.query', params)),
      scan: vi.fn((roots: string[], force = false) => request('gallery.scan', { roots, force }))
    }

    const api = {
      gallery,
      fs: { mediaFileUrl }
    } as unknown as PluginApi

    await loadRecentCreations({
      api,
      instances: [
        {
          appId: 'a',
          appName: 'Comfy A',
          pluginId: 'comfyui',
          source: { root: '/app-a/output', describe: () => ({}) }
        },
        {
          appId: 'b',
          appName: 'SD B',
          pluginId: 'sd-webui',
          source: { root: '/app-b/outputs', describe: () => ({}) }
        }
      ],
      isStale: () => false,
      onUpdate: (items) => updates.push(items)
    })

    expect(updates).toHaveLength(2)
    expect(updates[0].map((item) => item.name)).toEqual(['b-recent.png', 'a-old.png'])
    expect(updates[1].map((item) => item.name)).toEqual([
      'b-just-generated.png',
      'b-recent.png',
      'a-old.png'
    ])
  })
})
