import type { ModelInfoFromBackend } from '@syncshio/kano-plugin-sdk'
import { record, type Workflow } from './workflow'

export interface WorkflowModel {
  name: string
  directory: string
  url?: string
}

const modelFile = /\.(?:safetensors|gguf|ckpt|pt|pth|bin|onnx|sft|pt2)$/i
const loaderDirectories = new Map(
  Object.entries({
    checkpointloadersimple: 'checkpoints',
    checkpointloader: 'checkpoints',
    loraloader: 'loras',
    loraloaderonly: 'loras',
    loraloadermodelonly: 'loras',
    vaeloader: 'vae',
    unetloader: 'diffusion_models',
    unetloadergguf: 'diffusion_models',
    cliploader: 'text_encoders',
    dualcliploader: 'text_encoders',
    triplecliploader: 'text_encoders',
    quadruplecliploader: 'text_encoders',
    cliploadergguf: 'text_encoders',
    dualcliploadergguf: 'text_encoders',
    controlnetloader: 'controlnet',
    clipvisionloader: 'clip_vision',
    upscalemodelloader: 'upscale_models',
    ipadaptermodelloader: 'ipadapter',
    stylemodelloader: 'style_models',
    latentupscalemodelloader: 'latent_upscale_models',
    audioencoderloader: 'audio_encoders'
  })
)
const inputDirectories = new Map(
  Object.entries({
    ckpt_name: 'checkpoints',
    lora_name: 'loras',
    vae_name: 'vae',
    unet_name: 'diffusion_models',
    control_net_name: 'controlnet',
    clip_name: 'text_encoders',
    clip_vision_name: 'clip_vision'
  })
)
const aliases = new Map(
  Object.entries({
    diffusion_models: ['diffusion_models', 'unet'],
    unet: ['unet', 'diffusion_models'],
    clip: ['clip', 'text_encoders'],
    text_encoders: ['text_encoders', 'clip'],
    controlnet: ['controlnet', 't2i_adapter']
  })
)
function relative(value: unknown): string | undefined {
  if (
    typeof value !== 'string' ||
    !value ||
    /[<>:"|?*]/.test(value) ||
    [...value].some((ch) => ch.charCodeAt(0) < 32)
  )
    return
  const parts = value.replaceAll('\\', '/').split('/')
  if (parts.some((part) => !part || /^\.+$/.test(part) || /[. ]$/.test(part))) return
  return parts.join('/')
}
function address(value: unknown): string | undefined {
  if (typeof value === 'string') {
    try {
      const url = new URL(value)
      if (['http:', 'https:'].includes(url.protocol)) return url.href
    } catch {
      /* No usable download link. */
    }
  }
  return undefined
}
export function workflowModels(workflow: Workflow): WorkflowModel[] {
  const found = new Map<string, WorkflowModel>()
  function include(value: unknown, directory: string, url?: string) {
    const name = relative(value)
    if (!name || !modelFile.test(name)) return
    const key = directory + '/' + name
    if (!found.has(key) || (url && !found.get(key)?.url)) found.set(key, { name, directory, url })
  }
  for (const node of workflow.nodes) {
    const directory = loaderDirectories.get(node.type.toLowerCase()) || ''
    const declared = new Set<string>()
    for (const model of Array.isArray(node.properties.models) ? node.properties.models : []) {
      if (!record(model)) continue
      const name = relative(model.name)
      const target = model.directory === undefined ? directory : relative(model.directory)
      if (name && target !== undefined) {
        include(name, target.replace(/^models\//, ''), address(model.url))
        declared.add(name)
      }
    }
    if (node.inputs) {
      for (const [key, value] of Object.entries(node.inputs)) {
        const target = inputDirectories.get(key.replace(/^(clip_name)\d+$/, '$1')) || directory
        if ((target || /loader/i.test(node.type)) && !declared.has(relative(value) || ''))
          include(value, target)
      }
    } else {
      for (const value of node.widgets) {
        if (!declared.has(relative(value) || '') && (directory || /loader/i.test(node.type)))
          include(value, directory)
      }
    }
  }
  return [...found.values()]
}

export function modelDestinations(
  root: string,
  model: WorkflowModel,
  shared: string[] = []
): string[] {
  const directory = aliases.get(model.directory) || [model.directory]
  return [
    ...directory.map(
      (dir) => root.replace(/[\\/]+$/, '') + '/' + [dir, model.name].filter(Boolean).join('/')
    ),
    ...shared.map((dir) => dir.replace(/[\\/]+$/, '') + '/' + model.name)
  ]
}

export function matchWorkflowModels(
  models: WorkflowModel[],
  library: ModelInfoFromBackend[],
  root: string,
  shared: (directory: string) => string[] = () => []
): boolean[] {
  const windows = /^[a-z]:[\\/]/i.test(root) || /^[\\/]{2}/.test(root)
  const normalize = (path: string) => {
    const normalized = path.replaceAll('\\', '/')
    return windows ? normalized.toLowerCase() : normalized
  }
  const paths = new Set(library.map((file) => normalize(file.full_path)))
  return models.map((model) =>
    model.directory
      ? modelDestinations(root, model, shared(model.directory)).some((path) =>
          paths.has(normalize(path))
        )
      : library.some(
          (file) =>
            normalize(file.full_path).endsWith('/' + normalize(model.name)) &&
            [root, ...shared('')].some((base) =>
              normalize(file.full_path).startsWith(normalize(base).replace(/\/$/, '') + '/')
            )
        )
  )
}

function nameParts(path: string) {
  const name = path.replaceAll('\\', '/').split('/').at(-1)!.toLowerCase()
  const dot = name.lastIndexOf('.')
  return { stem: name.slice(0, dot).replace(/[^\p{L}\p{N}]/gu, ''), ext: name.slice(dot) }
}

// Compare adjacent letter pairs so punctuation changes and short version suffixes remain discoverable.
function pairs(value: string) {
  return new Set(
    Array.from({ length: Math.max(0, value.length - 1) }, (_, i) => value.slice(i, i + 2))
  )
}

export function similarModelName(
  model: WorkflowModel,
  library: ModelInfoFromBackend[],
  directories: string[]
): string | undefined {
  const wanted = nameParts(model.name)
  const grams = pairs(wanted.stem)
  let best = 0.82
  let hint: string | undefined
  for (const file of library) {
    const path = file.full_path.replaceAll('\\', '/')
    if (
      !directories.some((dir) =>
        path.startsWith(dir.replaceAll('\\', '/').replace(/\/$/, '') + '/')
      )
    )
      continue
    const candidate = nameParts(path)
    if (candidate.ext !== wanted.ext) continue
    const name = path.split('/').at(-1)!
    if (candidate.stem === wanted.stem) return name
    if (
      wanted.stem.length < 5 ||
      Math.min(candidate.stem.length, wanted.stem.length) /
        Math.max(candidate.stem.length, wanted.stem.length) <
        0.7
    )
      continue
    const other = pairs(candidate.stem)
    let common = 0
    for (const part of grams) if (other.has(part)) common++
    const score = (2 * common) / (grams.size + other.size)
    if (score > best) {
      best = score
      hint = name
    }
  }
  return hint
}
