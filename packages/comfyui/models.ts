/**
 * ComfyUI 模型提供者
 */

import type { ModelProvider } from '@syncshio/kano-plugin-sdk'
import { resolvePath } from '@syncshio/kano-plugin-sdk/host'
import { sharedModelDirectories } from './shared-models'

export function comfyModelRoot(app: { path: string; params: Record<string, unknown> }): string {
  return app.params.modelsDirectory
    ? resolvePath(app.path, String(app.params.modelsDirectory))
    : resolvePath(resolvePath(app.path, String(app.params.baseDirectory || app.path)), 'models')
}

export function workflowModelCategory(directory: string): string | undefined {
  return modelProvider.categories?.find((category) =>
    category.paths.includes('models/' + directory)
  )?.id
}

export const modelProvider: ModelProvider = {
  resolveCategoryLocation(app, category) {
    const sharedPaths = sharedModelDirectories(app, category.paths[0].replace(/^models\//, ''))
    if (!app.params.modelsDirectory && !app.params.baseDirectory)
      return { paths: category.paths, sharedPaths }
    return {
      sharedPaths,
      basePath: comfyModelRoot(app),
      paths: category.paths.map((path) => path.replace(/^models\//, ''))
    }
  },
  categories: [
    {
      id: 'checkpoint',
      marketTypes: ['checkpoint'],
      label: 'Checkpoints',
      icon: 'i-lucide-cpu',
      paths: ['models/checkpoints'],
      extensions: ['.safetensors', '.ckpt', '.pt', '.pth']
    },
    {
      id: 'lora',
      marketTypes: ['lora', 'lycoris'],
      label: 'LoRA',
      icon: 'i-lucide-sparkles',
      paths: ['models/loras'],
      extensions: ['.safetensors', '.pt']
    },
    {
      id: 'vae',
      marketTypes: ['vae'],
      label: 'VAE',
      icon: 'i-lucide-palette',
      paths: ['models/vae'],
      extensions: ['.safetensors', '.pt', '.ckpt']
    },
    {
      id: 'embedding',
      marketTypes: ['embedding'],
      label: 'Embeddings',
      icon: 'i-lucide-text',
      paths: ['models/embeddings'],
      extensions: ['.safetensors', '.pt', '.bin']
    },
    {
      id: 'controlnet',
      marketTypes: ['controlnet'],
      label: 'ControlNet',
      icon: 'i-lucide-scan',
      paths: ['models/controlnet'],
      extensions: ['.safetensors', '.pth', '.pt']
    },
    {
      id: 'clip',
      label: '文本编码器',
      icon: 'i-lucide-type',
      paths: ['models/text_encoders', 'models/clip'],
      extensions: ['.safetensors', '.pt', '.bin', '.gguf']
    },
    {
      id: 'clip_vision',
      label: 'CLIP Vision',
      icon: 'i-lucide-eye',
      paths: ['models/clip_vision'],
      extensions: ['.safetensors', '.pt', '.bin']
    },
    {
      id: 'upscale',
      marketTypes: ['upscaler'],
      label: 'Upscale Models',
      icon: 'i-lucide-maximize',
      paths: ['models/upscale_models'],
      extensions: ['.pth', '.pt', '.safetensors']
    },
    {
      id: 'unet',
      label: '扩散模型',
      icon: 'i-lucide-layers',
      marketTypes: ['checkpoint'],
      paths: ['models/diffusion_models', 'models/unet'],
      extensions: ['.safetensors', '.pt', '.gguf']
    },
    {
      id: 'ipadapter',
      label: 'IP-Adapter',
      icon: 'i-lucide-scan-face',
      paths: ['models/ipadapter'],
      extensions: ['.safetensors', '.bin', '.pt']
    },
    {
      id: 'style_models',
      label: '风格模型',
      icon: 'i-lucide-paintbrush',
      paths: ['models/style_models'],
      extensions: ['.safetensors', '.bin', '.pth']
    },
    {
      id: 'latent_upscale_models',
      label: '潜空间放大模型',
      icon: 'i-lucide-maximize',
      paths: ['models/latent_upscale_models'],
      extensions: ['.safetensors', '.pt', '.pth']
    },
    {
      id: 'audio_encoders',
      label: '音频编码器',
      icon: 'i-lucide-audio-lines',
      paths: ['models/audio_encoders'],
      extensions: ['.safetensors', '.bin', '.pt', '.pth']
    },
    {
      id: 'diffusers',
      label: 'Diffusers',
      icon: 'i-lucide-folder-tree',
      paths: ['models/diffusers'],
      extensions: []
    }
  ]
}
