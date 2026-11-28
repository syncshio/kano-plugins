import { expect, it } from 'vitest'
import { parse } from 'yaml'
import {
  renderSharedModelYaml,
  sharedModelDirectories,
  type SharedModelRoot
} from './shared-models'
import { modelProvider } from './models'

const roots: SharedModelRoot[] = [
  { label: 'SD WebUI', layout: 'sd-webui', path: 'D:\\AI #1\\Stable Diffusion' },
  { label: '其他 ComfyUI', layout: 'comfyui', path: '/mnt/weights: stable' }
]
const app = { path: '/comfy', params: { sharedModelRoots: roots } }
it('escapes YAML scalars and uses ComfyUI multiline aliases for both layouts', () => {
  const config = parse(renderSharedModelYaml(roots))
  expect(config.kano_1.base_path).toBe(roots[0].path)
  expect(config.kano_1.upscale_models.split('\n')).toEqual([
    'models/ESRGAN',
    'models/RealESRGAN',
    'models/SwinIR'
  ])
  expect(config.kano_2.text_encoders.split('\n')).toEqual(['text_encoders', 'clip'])
  expect(config.kano_2.ipadapter).toBe('ipadapter')
  expect(parse(renderSharedModelYaml([]))).toEqual({})
})
it('shares category locations with workflow lookups and keeps a local download destination', () => {
  expect(sharedModelDirectories(app, 'unet')).toEqual([
    '/mnt/weights: stable/diffusion_models',
    '/mnt/weights: stable/unet'
  ])
  const checkpoint = modelProvider.categories!.find((category) => category.id === 'checkpoint')!
  const loc = modelProvider.resolveCategoryLocation!(app, checkpoint)
  expect(loc.paths).toEqual(['models/checkpoints'])
  expect(loc.sharedPaths).toEqual(sharedModelDirectories(app, 'checkpoints'))
  expect(loc.sharedPaths).toHaveLength(2)
})
