import { expect, it } from 'vitest'
import { modelProvider, comfyModelRoot, workflowModelCategory } from './models'
it.each([
  [{}, '/app/models', undefined, ['models/diffusion_models', 'models/unet']],
  [
    { baseDirectory: 'bundle' },
    '/app/bundle/models',
    '/app/bundle/models',
    ['diffusion_models', 'unet']
  ],
  [
    { baseDirectory: 'bundle', modelsDirectory: '/srv/weights' },
    '/srv/weights',
    '/srv/weights',
    ['diffusion_models', 'unet']
  ],
  [{ modelsDirectory: 'custom' }, '/app/custom', '/app/custom', ['diffusion_models', 'unet']]
])(
  'keeps workflows, scanners and download targets on the same model directories',
  (params, root, basePath, paths) => {
    const app = { path: '/app', params: params as Record<string, unknown> }
    const category = modelProvider.categories!.find(
      (item) => item.id === workflowModelCategory('unet')
    )!
    expect(comfyModelRoot(app)).toBe(root)
    const location = modelProvider.resolveCategoryLocation!(app, category)
    expect(location.basePath).toBe(basePath)
    expect(location.paths).toEqual(paths)
  }
)
