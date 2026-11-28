import { expect, it } from 'vitest'
import type { AppInstance } from '@syncshio/kano-plugin-sdk'
import { describeOutput, outputRoot } from './gallery-source'

it('resolves explicit output under the application cwd and default output under baseDirectory', () => {
  const app: AppInstance = {
    id: 'app',
    name: 'ComfyUI',
    pluginId: 'comfyui',
    status: 'stopped',
    path: '/srv/comfy',
    params: { baseDirectory: '/models' }
  }
  expect(outputRoot(app)).toBe('/models/output')
  expect(outputRoot({ ...app, params: { ...app.params, outputDirectory: 'exports' } })).toBe(
    '/srv/comfy/exports'
  )
  expect(outputRoot({ ...app, params: { outputDirectory: 'D:\\保存' } })).toBe('D:\\保存')
})

it('keeps the editable graph and follows conditioning links in the prompt independently', () => {
  const workflow = { nodes: [{ id: 1, type: 'Note' }] }
  const prompt = {
    1: {
      class_type: 'KSampler',
      inputs: { positive: ['2', 0], negative: ['4', 0], seed: 0, cfg: 5.5, steps: 8 }
    },
    2: {
      class_type: 'ConditioningCombine',
      inputs: { conditioning_1: ['3', 0], conditioning_2: ['2', 0] }
    },
    3: { class_type: 'CLIPTextEncode', inputs: { text: 'a red kite', clip: ['5', 1] } },
    4: { class_type: 'CLIPTextEncode', inputs: { text: 'blur', clip: ['5', 1] } },
    5: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'sd15.safetensors' } }
  }
  const data = describeOutput(
    { workflow: JSON.stringify(workflow), prompt: JSON.stringify(prompt) },
    'kite.png'
  )
  expect(data.workflow?.source).toEqual(workflow)
  expect([data.positive, data.negative]).toEqual(['a red kite', 'blur'])
  expect(data.samples[0].values).toContainEqual({ label: '种子', value: '0' })
  expect(data.models).toEqual(['checkpoints/sd15.safetensors'])
})

it('keeps the two outputs of a ControlNet conditioning transform separate', () => {
  const prompt = {
    pos: { class_type: 'CLIPTextEncode', inputs: { text: 'trees' } },
    neg: { class_type: 'CLIPTextEncode', inputs: { text: 'haze' } },
    ctrl: {
      class_type: 'ControlNetApplyAdvanced',
      inputs: { positive: ['pos', 0], negative: ['neg', 0] }
    },
    sampler: { class_type: 'KSampler', inputs: { positive: ['ctrl', 0], negative: ['ctrl', 1] } }
  }
  const result = describeOutput({ prompt: JSON.stringify(prompt) }, 'control.png')
  expect([result.positive, result.negative]).toEqual(['trees', 'haze'])
})

it('reads linked text from layout-only PNGs and skips absent metadata', () => {
  const graph = {
    nodes: [
      { id: 10, type: 'CLIPTextEncode', widgets_values: ['rain'] },
      {
        id: 11,
        type: 'KSampler',
        inputs: [{ name: 'positive', link: 42 }],
        widgets_values: [0, 'fixed', 12, 4, 'euler', 'normal', 1]
      }
    ],
    links: [[42, 10, 0, 11, 0]]
  }
  const data = describeOutput({ workflow: JSON.stringify(graph) }, 'out.png')
  expect(data.positive).toBe('rain')
  expect(data.samples[0].values).toContainEqual({ label: '采样器', value: 'euler' })
  expect(describeOutput({}, 'plain.png').workflow).toBeUndefined()
  expect(() => describeOutput({ workflow: '?' }, 'bad.png')).toThrow('无法解析')
})

it('preserves paired apiPrompt, parses Flux SamplerCustomAdvanced and rgthree Power LoRA, and discovers existing extra roots', async () => {
  const workflow = {
    nodes: [{ id: 1, type: 'UNETLoader', widgets_values: ['flux1-dev.safetensors'] }],
    links: []
  }
  const prompt = {
    1: { class_type: 'UNETLoader', inputs: { unet_name: 'flux1-dev.safetensors' } },
    2: {
      class_type: 'Power Lora Loader (rgthree)',
      inputs: {
        lora_1: { on: true, lora: 'cyber_v2.safetensors', strength: 0.8 },
        lora_2: { on: false, lora: 'disabled.safetensors', strength: 1.0 }
      }
    },
    3: {
      class_type: 'CLIPTextEncodeFlux',
      inputs: { clip_l: 'neon street', t5xxl: 'cyberpunk night rain', guidance: 3.5 }
    },
    4: { class_type: 'BasicGuider', inputs: { conditioning: ['3', 0] } },
    5: { class_type: 'RandomNoise', inputs: { noise_seed: 12345 } },
    6: { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    7: { class_type: 'BasicScheduler', inputs: { scheduler: 'simple', steps: 20, denoise: 1 } },
    8: {
      class_type: 'SamplerCustomAdvanced',
      inputs: { noise: ['5', 0], guider: ['4', 0], sampler: ['6', 0], sigmas: ['7', 0] }
    }
  }
  const data = describeOutput(
    { workflow: JSON.stringify(workflow), prompt: JSON.stringify(prompt) },
    'flux.webp'
  )
  expect(data.workflow?.source).toEqual(workflow)
  expect(data.workflow?.apiPrompt).toEqual(prompt)
  expect(data.sourceFormat).toBe('comfyui')
  expect(data.positive).toContain('neon street')
  expect(data.positive).toContain('cyberpunk night rain')
  expect(data.loras).toEqual([{ name: 'cyber_v2.safetensors', weight: '0.8' }])
  expect(data.models).toEqual(['diffusion_models/flux1-dev.safetensors'])
  expect(
    data.samples?.some((s) => s.values.some((v) => v.label === '引导强度' && v.value === '3.5'))
  ).toBe(true)

  const { comfyGallerySource } = await import('./gallery-source')
  const app: AppInstance = {
    id: 'comfy-1',
    name: 'ComfyUI',
    pluginId: 'comfyui',
    status: 'stopped',
    path: '/srv/comfy',
    params: {}
  }
  const source = comfyGallerySource(() => app, {
    fs: { exists: async (p: string) => p.endsWith('/input') }
  } as never)
  expect(await source.extraRoots?.()).toEqual([{ label: '输入目录', path: '/srv/comfy/input' }])
})
