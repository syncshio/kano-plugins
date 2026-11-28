import type { PluginFsApi } from '@syncshio/kano-plugin-sdk'
import { resolvePath } from '@syncshio/kano-plugin-sdk/host'

export const managedModelConfig = '.kano/extra_model_paths.yaml'
export interface SharedModelRoot {
  path: string
  layout: 'comfyui' | 'sd-webui'
  label: string
}
type App = { path: string; params: Record<string, unknown> }

const comfyDirectories: Record<string, string[]> = {
  checkpoints: ['checkpoints'],
  loras: ['loras'],
  vae: ['vae'],
  embeddings: ['embeddings'],
  controlnet: ['controlnet', 't2i_adapter'],
  text_encoders: ['text_encoders', 'clip'],
  clip_vision: ['clip_vision'],
  upscale_models: ['upscale_models'],
  diffusion_models: ['diffusion_models', 'unet'],
  diffusers: ['diffusers'],
  ipadapter: ['ipadapter'],
  style_models: ['style_models'],
  latent_upscale_models: ['latent_upscale_models'],
  audio_encoders: ['audio_encoders']
}
const sdDirectories: Record<string, string[]> = {
  checkpoints: ['models/Stable-diffusion'],
  loras: ['models/Lora'],
  vae: ['models/VAE'],
  embeddings: ['embeddings'],
  controlnet: ['extensions/sd-webui-controlnet/models', 'models/ControlNet'],
  upscale_models: ['models/ESRGAN', 'models/RealESRGAN', 'models/SwinIR']
}
function layout(root: SharedModelRoot) {
  return root.layout === 'sd-webui' ? sdDirectories : comfyDirectories
}
export function sharedModelRoots(params: Record<string, unknown>): SharedModelRoot[] {
  const value = params.sharedModelRoots
  if (!Array.isArray(value)) return []
  return value.filter(
    (r): r is SharedModelRoot =>
      r &&
      typeof r.path === 'string' &&
      !!r.path &&
      typeof r.label === 'string' &&
      (r.layout === 'comfyui' || r.layout === 'sd-webui')
  )
}
export function sharedModelDirectories(app: App, directory: string): string[] {
  const canonical =
    Object.keys(comfyDirectories).find((key) => comfyDirectories[key].includes(directory)) ??
    directory
  return [
    ...new Set(
      sharedModelRoots(app.params).flatMap((root) =>
        (directory ? (layout(root)[canonical] ?? []) : Object.values(layout(root)).flat()).map(
          (subdir) => resolvePath(root.path, subdir)
        )
      )
    )
  ]
}
export function renderSharedModelYaml(roots: SharedModelRoot[]) {
  // JSON-quoted scalars are valid YAML and preserve backslashes, spaces and punctuation.
  return roots.length
    ? roots
        .map((root, i) =>
          [
            `kano_${i + 1}:`,
            `  base_path: ${JSON.stringify(root.path)}`,
            ...Object.entries(layout(root)).map(
              ([key, paths]) => `  ${key}: ${JSON.stringify(paths.join('\n'))}`
            )
          ].join('\n')
        )
        .join('\n') + '\n'
    : '{}\n'
}
export async function writeSharedModelYaml(
  fs: PluginFsApi,
  appPath: string,
  roots: SharedModelRoot[]
) {
  await fs.mkdir(resolvePath(appPath, '.kano'))
  const file = resolvePath(appPath, managedModelConfig)
  const yaml = renderSharedModelYaml(roots)
  if (await fs.exists(file)) {
    const current = await fs.readTextFile(file)
    if (current.content !== yaml) await fs.saveTextFile(file, yaml, current.version)
  } else {
    await fs.writeFile(file, yaml)
  }
}
