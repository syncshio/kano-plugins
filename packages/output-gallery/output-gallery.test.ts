import { expect, it, vi } from 'vitest'
import type { PluginFsApi } from '@syncshio/kano-plugin-sdk'
import {
  aspectRatioLabel,
  computeMetadataDiff,
  formatCopyableParameters,
  listOutputs,
  sortOutputs,
  splitPromptTokens,
  stripPromptTokenWeight
} from './output-gallery'

it('lists only supported media and sorts timestamps across offsets before filenames', async () => {
  const listDir = vi
    .fn()
    .mockResolvedValue([
      { name: 'today', is_dir: true },
      { name: 'notes.json' },
      { name: 'A.WEBM', mod_time: '2026-11-01T09:00:00+08:00' },
      { name: 'B.PNG', mod_time: '2026-11-01T02:00:00Z' },
      { name: 'a.JPEG', mod_time: '2026-11-01T02:00:00Z' }
    ])
  const result = await listOutputs({ listDir } as unknown as PluginFsApi, '/srv/data')
  expect(listDir).toHaveBeenCalledWith('/srv/data')
  expect(result.folders).toEqual(['today'])
  expect(sortOutputs(result.files, 'latest').map((f) => [f.path, f.kind])).toEqual([
    ['/srv/data/a.JPEG', 'image'],
    ['/srv/data/B.PNG', 'image'],
    ['/srv/data/A.WEBM', 'video']
  ])
})

it('treats a new output root as empty and keeps errors for inaccessible or removed directories', async () => {
  const fs = {
    listDir: vi.fn().mockRejectedValue(Error('目录读取失败')),
    exists: vi.fn().mockResolvedValue(false)
  }
  const api = fs as unknown as PluginFsApi
  expect(await listOutputs(api, '/root', true)).toEqual({ files: [], folders: [] })
  await expect(listOutputs(api, '/root/removed')).rejects.toThrow('目录读取失败')
  fs.exists.mockResolvedValue(true)
  await expect(listOutputs(api, '/root', true)).rejects.toThrow('目录读取失败')
})

it('splits weighted prompt tokens cleanly and computes structured A/B metadata diffs', () => {
  expect(
    splitPromptTokens('(masterpiece:1.2), 1girl, (red, blue:0.8), <lora:style:0.7>\nforest')
  ).toEqual(['(masterpiece:1.2)', '1girl', '(red, blue:0.8)', '<lora:style:0.7>', 'forest'])
  expect(stripPromptTokenWeight('(masterpiece:1.2)')).toBe('masterpiece')
  expect(stripPromptTokenWeight('<lora:style_v2:0.7>')).toBe('style_v2')
  expect(aspectRatioLabel(1920, 1080)).toBe('16:9')
  expect(aspectRatioLabel(832, 1216)).toBe('2:3')

  const diff = computeMetadataDiff(
    {
      id: 'a',
      name: 'a.png',
      path: '/a.png',
      size: 1,
      modifiedTime: 1,
      kind: 'image',
      width: 512,
      height: 512
    },
    {
      sourceFormat: 'comfyui',
      positive: '1girl, red kite',
      samples: [
        {
          title: 'KSampler',
          values: [
            { label: 'CFG', value: '7' },
            { label: '步数', value: '20' }
          ]
        }
      ],
      models: ['checkpoints/sdxl.safetensors'],
      loras: [{ name: 'detail.safetensors', weight: '0.6' }]
    },
    {
      id: 'b',
      name: 'b.png',
      path: '/b.png',
      size: 1,
      modifiedTime: 2,
      kind: 'image',
      width: 1024,
      height: 1024
    },
    {
      sourceFormat: 'comfyui',
      positive: '1girl, blue sky',
      samples: [
        {
          title: 'KSampler',
          values: [
            { label: 'CFG', value: '4.5' },
            { label: '步数', value: '20' }
          ]
        }
      ],
      models: ['diffusion_models/flux.safetensors'],
      loras: [{ name: 'detail.safetensors', weight: '0.8' }]
    }
  )
  expect(diff.params.filter((p) => p.changed).map((p) => p.label)).toEqual(['分辨率', 'CFG'])
  expect(diff.removedPositive).toEqual(['red kite'])
  expect(diff.addedPositive).toEqual(['blue sky'])
  expect(diff.removedModels).toEqual(['checkpoints/sdxl.safetensors'])
  expect(diff.addedModels).toEqual(['diffusion_models/flux.safetensors'])

  const copyable = formatCopyableParameters(
    {
      positive: 'sunset',
      negative: 'blur',
      samples: [{ title: 'KSampler', values: [{ label: '步数', value: '24' }] }],
      models: ['flux.safetensors']
    },
    1024,
    768
  )
  expect(copyable).toContain('sunset')
  expect(copyable).toContain('Negative prompt: blur')
  expect(copyable).toContain('尺寸: 1024x768')
})
