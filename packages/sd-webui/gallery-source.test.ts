import { expect, it, vi } from 'vitest'
import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import { describeParameters, sdGallerySource } from './gallery-source'

it('uses each instance cwd, data directory and settings file independently', async () => {
  const readFile = vi.fn().mockResolvedValue(
    JSON.stringify({
      outdir_samples: 'art',
      outdir_grids: 'art',
      outdir_txt2img_samples: 'overridden',
      outdir_save: 'E:\\Saved'
    })
  )
  const api = { fs: { exists: async () => true, readFile } } as unknown as PluginApi
  const app: AppInstance = {
    id: 'one',
    name: 'SD',
    path: '/apps/one',
    pluginId: 'sd-webui',
    params: {},
    status: 'stopped'
  }
  const first = sdGallerySource(() => app, api)
  const second = sdGallerySource(
    () => ({
      ...app,
      id: 'two',
      path: '/apps/two',
      params: { extraArgs: '--data-dir="my data" --ui-settings-file profile.json' }
    }),
    api
  )
  expect(first.root).toBe('/apps/one/outputs')
  expect(second.root).toBe('/apps/two/my data/outputs')
  expect(await second.extraRoots!()).toEqual([
    { label: '生成图片', path: '/apps/two/art' },
    { label: '手动保存', path: 'E:\\Saved' }
  ])
  expect(await first.extraRoots!()).toContainEqual({ label: '生成图片', path: '/apps/one/art' })
  expect(readFile.mock.calls).toEqual([['/apps/two/profile.json'], ['/apps/one/config.json']])
})

it('reads multiline prompts, quoted fields and a zero seed without exposing workflow actions', () => {
  const settings =
    'Steps: 12, Sampler: Euler a, CFG scale: 5.5, Seed: 0, Size: 768x512, Model: "A, B", Version: v1.10.1'
  const info = describeParameters(
    'red kite\r\nabove sea\r\nNegative prompt: blurry\r\ntext\r\n' + settings
  )
  expect(info).toMatchObject({
    positive: 'red kite\nabove sea',
    negative: 'blurry\ntext',
    models: ['A, B'],
    raw: settings
  })
  expect(info.samples?.[0].values).toContainEqual({ label: '种子', value: '0' })
  expect(info.actions).toBeUndefined()
  expect(describeParameters('a simple prompt').positive).toBe('a simple prompt')
  expect(describeParameters('').samples).toEqual([])
})

it('extracts LoRA weights, Lora hashes, VAE, and Hires parameters', () => {
  const raw =
    '1girl, <lora:add_detail:0.75>, <lyco:flat2:-0.4>\nNegative prompt: lowres\nSteps: 28, Sampler: DPM++ 2M, Schedule type: Karras, CFG scale: 7, Seed: 42, Model: anime_v2, VAE: vae840000.safetensors, Hires upscale: 1.5, Lora hashes: "add_detail: abc123, extra_lora: def456"'
  const info = describeParameters(raw)
  expect(info.sourceFormat).toBe('sd-webui')
  expect(info.models).toEqual(['anime_v2', 'vae/vae840000.safetensors'])
  expect(info.loras).toEqual([
    { name: 'add_detail', weight: '0.75' },
    { name: 'flat2', weight: '-0.4' },
    { name: 'extra_lora' }
  ])
  expect(info.samples?.[0].values).toContainEqual({ label: '高清放大', value: '1.5' })
})
