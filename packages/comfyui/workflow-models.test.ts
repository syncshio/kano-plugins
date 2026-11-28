import { expect, it } from 'vitest'
import { parseWorkflow } from './workflow'
import {
  workflowModels,
  modelDestinations,
  matchWorkflowModels,
  similarModelName
} from './workflow-models'
import type { ModelInfoFromBackend } from '@syncshio/kano-plugin-sdk'

it('merges declared downloads with loader widgets and discards unsafe paths', () => {
  const flow = parseWorkflow({
    nodes: [
      {
        id: 1,
        type: 'LoraLoader',
        widgets_values: ['sub\\cat.safetensors', 0.5],
        properties: {
          models: [
            { name: 'sub/cat.safetensors', directory: 'loras', url: 'https://host/file' },
            { name: '../escape.pt', directory: 'loras', url: 'https://host/escape' },
            { name: 'danger.pt', directory: '../custom_nodes', url: 'https://host/escape' },
            { name: 'bad-url.pt', directory: 'vae', url: 'file:///tmp/x' }
          ]
        }
      },
      { id: 2, type: 'LoraLoaderModelOnly', widgets_values: ['sub/cat.safetensors'] },
      { id: 3, type: 'CLIPTextEncode', widgets_values: ['a cat wearing a hat.pt'] }
    ]
  })
  expect(workflowModels(flow)).toEqual([
    { name: 'sub/cat.safetensors', directory: 'loras', url: 'https://host/file' },
    { name: 'bad-url.pt', directory: 'vae', url: undefined }
  ])
})
it('matches exact relative names and categories including Comfy directory aliases', () => {
  const models = workflowModels(
    parseWorkflow({
      prompt: {
        a: {
          class_type: 'DualCLIPLoader',
          inputs: { clip_name1: 'a.gguf', clip_name2: 'sub/b.safetensors' }
        },
        b: { class_type: 'VAELoader', inputs: { vae_name: 'a.gguf' } }
      }
    })
  )
  expect(models.map((model) => model.directory)).toEqual(['text_encoders', 'text_encoders', 'vae'])
  const library = ['/data/clip/a.gguf', '/data/text_encoders/other/b.safetensors'].map(
    (full_path) => ({ full_path }) as ModelInfoFromBackend
  )
  expect(matchWorkflowModels(models, library, '/data')).toEqual([true, false, false])
  expect(modelDestinations('/data/', models[1])).toEqual([
    '/data/text_encoders/sub/b.safetensors',
    '/data/clip/sub/b.safetensors'
  ])
})
it('checks shared model paths and suggests close basenames only within relevant directories', () => {
  const files = [
    '/shared/models/Lora/set/portrait-v10.pt',
    '/shared/models/VAE/portrait-v11.pt'
  ].map((full_path) => ({ full_path }) as ModelInfoFromBackend)
  const shared = () => ['/shared/models/Lora']
  const model = { name: 'set/portrait-v10.pt', directory: 'loras' }
  expect(
    matchWorkflowModels([model, { ...model, name: 'portrait-v10.pt' }], files, '/data', shared)
  ).toEqual([true, false])
  expect(similarModelName({ ...model, name: 'portrait_v10.pt' }, files, shared())).toBe(
    'portrait-v10.pt'
  )
  expect(similarModelName({ ...model, name: 'unrelated.pt' }, files, shared())).toBeUndefined()
})
