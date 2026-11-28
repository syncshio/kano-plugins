import { describe, expect, it, vi } from 'vitest'
import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import { parseWorkflow } from './workflow'
import {
  buildPromptSubmission,
  compileWorkflowToPrompt,
  extractFormFields,
  readPromptOutputs,
  submitWorkflowPrompt,
  uploadComfyImage,
  type ComfyObjectInfoMap
} from './workflow-runner'

const objectInfo: ComfyObjectInfoMap = {
  CheckpointLoaderSimple: {
    input: { required: { ckpt_name: [['sdxl.safetensors', 'flux.safetensors']] } }
  },
  CLIPTextEncode: {
    input: {
      required: {
        text: ['STRING', { multiline: true }],
        clip: ['CLIP']
      }
    }
  },
  EmptyLatentImage: {
    input: {
      required: {
        width: ['INT', { default: 512, min: 64, max: 4096, step: 8 }],
        height: ['INT', { default: 512, min: 64, max: 4096, step: 8 }],
        batch_size: ['INT', { default: 1, min: 1, max: 64 }]
      }
    }
  },
  KSampler: {
    input: {
      required: {
        model: ['MODEL'],
        seed: ['INT', { default: 0, min: 0, max: 999999, control_after_generate: true }],
        steps: ['INT', { default: 20, min: 1, max: 100 }],
        cfg: ['FLOAT', { default: 7.5, min: 0, max: 30, step: 0.5 }],
        sampler_name: [['euler', 'dpmpp_2m']],
        scheduler: [['normal', 'karras']],
        positive: ['CONDITIONING'],
        negative: ['CONDITIONING'],
        latent_image: ['LATENT'],
        denoise: ['FLOAT', { default: 1, min: 0, max: 1, step: 0.01 }]
      }
    }
  },
  LoadImage: {
    input: {
      required: {
        image: [['input_a.png', 'input_b.png'], { image_upload: true }]
      }
    }
  }
}

describe('ComfyUI workflow-to-prompt compilation and runner', () => {
  it('compiles UI workflow JSON with control_after_generate widgets, Reroute, and PrimitiveNode', () => {
    const uiWorkflow = parseWorkflow({
      nodes: [
        {
          id: 1,
          type: 'CheckpointLoaderSimple',
          widgets_values: ['sdxl.safetensors']
        },
        {
          id: 2,
          type: 'PrimitiveNode',
          widgets_values: ['masterpiece cat']
        },
        {
          id: 3,
          type: 'CLIPTextEncode',
          title: 'Positive Prompt',
          inputs: [
            { name: 'clip', link: 10 },
            { name: 'text', widget: { name: 'text' }, link: 11 }
          ],
          widgets_values: ['ignored because linked']
        },
        {
          id: 4,
          type: 'Reroute',
          inputs: [{ name: '', link: 12 }]
        },
        {
          id: 5,
          type: 'KSampler',
          inputs: [
            { name: 'model', link: 13 },
            { name: 'positive', link: 14 },
            { name: 'negative', link: 14 },
            { name: 'latent_image', link: 15 }
          ],
          // Note the synthetic "randomize" control_after_generate widget right after seed 42!
          widgets_values: [42, 'randomize', 25, 6.5, 'dpmpp_2m', 'karras', 0.85]
        },
        {
          id: 6,
          type: 'EmptyLatentImage',
          widgets_values: [1024, 768, 2]
        },
        {
          id: 7,
          type: 'Note',
          widgets_values: ['annotation only']
        }
      ],
      links: [
        [10, 1, 1, 3, 0, 'CLIP'],
        [11, 2, 0, 3, 1, 'STRING'],
        [12, 1, 0, 4, 0, 'MODEL'],
        [13, 4, 0, 5, 0, 'MODEL'],
        [14, 3, 0, 5, 1, 'CONDITIONING'],
        [15, 6, 0, 5, 3, 'LATENT']
      ]
    })

    const compiled = compileWorkflowToPrompt(uiWorkflow, objectInfo)
    expect(compiled.source).toBe('compiled-workflow')
    expect(compiled.unsupportedNodes).toEqual([])
    expect(compiled.warnings).toEqual([])
    expect(compiled.prompt).toEqual({
      '1': {
        class_type: 'CheckpointLoaderSimple',
        inputs: { ckpt_name: 'sdxl.safetensors' }
      },
      '3': {
        class_type: 'CLIPTextEncode',
        _meta: { title: 'Positive Prompt' },
        inputs: { clip: ['1', 1], text: 'masterpiece cat' }
      },
      '5': {
        class_type: 'KSampler',
        inputs: {
          model: ['1', 0],
          positive: ['3', 0],
          negative: ['3', 0],
          latent_image: ['6', 0],
          seed: 42,
          steps: 25,
          cfg: 6.5,
          sampler_name: 'dpmpp_2m',
          scheduler: 'karras',
          denoise: 0.85
        }
      },
      '6': {
        class_type: 'EmptyLatentImage',
        inputs: { width: 1024, height: 768, batch_size: 2 }
      }
    })
  })

  it('prefers lossless paired apiPrompt when present on a UI workflow', () => {
    const wrapped = parseWorkflow({
      workflow: { nodes: [{ id: 1, type: 'UnknownCustomNode' }] },
      prompt: { '1': { class_type: 'CLIPTextEncode', inputs: { text: 'hello' } } }
    })
    const compiled = compileWorkflowToPrompt(wrapped, {})
    expect(compiled.source).toBe('native-prompt')
    expect(compiled.prompt).toEqual({
      '1': { class_type: 'CLIPTextEncode', inputs: { text: 'hello' } }
    })
  })

  it('extracts grouped editable fields and applies overrides + seed increment/randomize', () => {
    const prompt = {
      '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'sdxl.safetensors' } },
      '2': { class_type: 'CLIPTextEncode', inputs: { text: 'old prompt', clip: ['1', 1] } },
      '3': {
        class_type: 'KSampler',
        inputs: {
          model: ['1', 0],
          seed: 100,
          steps: 20,
          cfg: 7,
          sampler_name: 'euler',
          scheduler: 'normal',
          denoise: 1
        }
      },
      '4': { class_type: 'LoadImage', inputs: { image: 'input_a.png' } }
    }
    const fields = extractFormFields(prompt, objectInfo)
    expect(fields.map((f) => [f.key, f.group, f.kind, f.defaultPinned])).toEqual([
      ['2:text', 'prompt', 'textarea', true],
      ['4:image', 'image', 'image', true],
      ['1:ckpt_name', 'model', 'select', true],
      ['3:cfg', 'sampler', 'float', true],
      ['3:denoise', 'sampler', 'float', true],
      ['3:sampler_name', 'sampler', 'select', true],
      ['3:scheduler', 'sampler', 'select', true],
      ['3:seed', 'sampler', 'seed', true],
      ['3:steps', 'sampler', 'int', true]
    ])

    const incremented = buildPromptSubmission(
      prompt,
      fields,
      { '2:text': 'new prompt', '3:steps': 30 },
      2,
      'increment'
    )
    expect(incremented['2'].inputs.text).toBe('new prompt')
    expect(incremented['3'].inputs.steps).toBe(30)
    expect(incremented['3'].inputs.seed).toBe(102)

    const randomized = buildPromptSubmission(prompt, fields, {}, 0, 'randomize', () => 777777)
    expect(randomized['3'].inputs.seed).toBe(777777)
  })

  it('submits prompts, uploads reference images, and resolves history output paths', async () => {
    const postJson = vi.fn().mockResolvedValue({
      status_code: 200,
      body: JSON.stringify({ prompt_id: 'pid-1', number: 5 })
    })
    const postForm = vi.fn().mockResolvedValue({
      status_code: 200,
      body: JSON.stringify({ name: 'ref.png', subfolder: 'kano' })
    })
    const getJson = vi.fn().mockResolvedValue({
      'pid-1': {
        outputs: {
          '9': {
            images: [{ filename: 'out_0001.png', subfolder: 'batch', type: 'output' }]
          }
        }
      }
    })
    const http = { postJson, postForm, getJson } as unknown as PluginApi['http']
    const app = {
      id: 'c1',
      name: 'ComfyUI',
      pluginId: 'comfyui',
      path: '/apps/comfy',
      params: { outputDirectory: '/outputs' },
      status: 'running'
    } as unknown as AppInstance

    await expect(
      submitWorkflowPrompt(http, 'http://127.0.0.1:8188', {}, 'kano-client')
    ).resolves.toEqual({ promptId: 'pid-1', number: 5 })

    const file = new File([new Uint8Array([1, 2, 3])], 'ref.png', { type: 'image/png' })
    await expect(uploadComfyImage(http, 'http://127.0.0.1:8188', file)).resolves.toBe(
      'kano/ref.png'
    )
    expect(postForm).toHaveBeenCalledWith(
      'http://127.0.0.1:8188/upload/image',
      expect.objectContaining({
        fields: { type: 'input', overwrite: 'false' },
        files: [expect.objectContaining({ field: 'image', filename: 'ref.png' })]
      })
    )

    const outputs = await readPromptOutputs(http, 'http://127.0.0.1:8188', 'pid-1', app)
    expect(outputs).toEqual([
      {
        nodeId: '9',
        filename: 'out_0001.png',
        subfolder: 'batch',
        type: 'output',
        kind: 'image',
        fullPath: '/outputs/batch/out_0001.png'
      }
    ])
  })
})
