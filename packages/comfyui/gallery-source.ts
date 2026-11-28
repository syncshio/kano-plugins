import { h } from 'vue'
import type {
  AppInstance,
  GalleryDetails,
  GalleryLora,
  GalleryRoot,
  GallerySource,
  PluginApi
} from '@syncshio/kano-plugin-sdk'
import WorkflowOutputActions from './WorkflowOutputActions.vue'
import { resolvePath } from '@syncshio/kano-plugin-sdk/host'
import { parseWorkflow, record, type Workflow } from './workflow'
import { workflowModels } from './workflow-models'

export function outputRoot(app: AppInstance): string {
  const base = resolvePath(app.path, String(app.params.baseDirectory || app.path))
  return app.params.outputDirectory
    ? resolvePath(app.path, String(app.params.outputDirectory))
    : resolvePath(base, 'output')
}

export function comfyGallerySource(getApp: () => AppInstance, api: PluginApi): GallerySource {
  const app = getApp()
  const root = outputRoot(app)
  const base = resolvePath(app.path, String(app.params.baseDirectory || app.path))
  return {
    root,
    appId: app.id,
    appName: app.name,
    pluginId: 'comfyui',
    async extraRoots() {
      const candidates: GalleryRoot[] = [
        {
          label: '输入目录',
          path: app.params.inputDirectory
            ? resolvePath(app.path, String(app.params.inputDirectory))
            : resolvePath(base, 'input')
        },
        {
          label: '临时目录',
          path: app.params.tempDirectory
            ? resolvePath(app.path, String(app.params.tempDirectory))
            : resolvePath(base, 'temp')
        }
      ]
      const normalize = (p: string) => p.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
      const seen = new Set([normalize(root)])
      const existing: GalleryRoot[] = []
      for (const candidate of candidates) {
        const key = normalize(candidate.path)
        if (seen.has(key)) continue
        try {
          if (await api.fs.exists(candidate.path)) {
            seen.add(key)
            existing.push(candidate)
          }
        } catch {
          /* Ignore inaccessible optional ComfyUI roots. */
        }
      }
      return existing
    },
    openModelMarket(query: string) {
      return api.models?.openMarket(query, getApp().id)
    },
    describe(metadata, name) {
      const { workflow, ...details } = describeOutput(metadata, name)
      return {
        ...details,
        actions: workflow
          ? (controls) => h(WorkflowOutputActions, { ...controls, app: getApp(), api, workflow })
          : undefined
      }
    }
  }
}

interface InputsNode {
  type: string
  inputs: Record<string, unknown>
  widgets?: unknown[]
}

function parseLooseJson(text: string): unknown {
  const sanitized = text
    .trim()
    .replace(/^\uFEFF/, '')
    .replace(/:\s*(?:-?Infinity|NaN)\b/g, ': null')
  return JSON.parse(sanitized)
}

function applyLayoutWidgets(
  type: string,
  widgets: unknown[],
  inputs: Record<string, unknown>
): void {
  const assign = (...keys: string[]) => {
    keys.forEach((key, i) => {
      if (key && i < widgets.length) inputs[key] = widgets[i]
    })
  }
  switch (type) {
    case 'CLIPTextEncode':
    case 'ShowText':
    case 'CR Prompt Text':
    case 'PrimitiveString':
    case 'StringLiteral':
      assign('text')
      break
    case 'CLIPTextEncodeFlux':
      assign('clip_l', 't5xxl', 'guidance')
      break
    case 'FluxGuidance':
      assign('guidance')
      break
    case 'KSampler':
      assign('seed', '', 'steps', 'cfg', 'sampler_name', 'scheduler', 'denoise')
      break
    case 'KSamplerAdvanced':
      assign(
        'add_noise',
        'noise_seed',
        '',
        'steps',
        'cfg',
        'sampler_name',
        'scheduler',
        'start_at_step',
        'end_at_step'
      )
      break
    case 'RandomNoise':
      assign('noise_seed')
      break
    case 'KSamplerSelect':
      assign('sampler_name')
      break
    case 'BasicScheduler':
      assign('scheduler', 'steps', 'denoise')
      break
    case 'CFGGuider':
      assign('cfg')
      break
    case 'LoraLoader':
      assign('lora_name', 'strength_model', 'strength_clip')
      break
    case 'LoraLoaderModelOnly':
      assign('lora_name', 'strength_model')
      break
    case 'CheckpointLoaderSimple':
      assign('ckpt_name')
      break
    case 'UNETLoader':
    case 'DiffusionModelLoader':
      assign('unet_name')
      break
    case 'VAELoader':
      assign('vae_name')
      break
  }
}

// Layout JSON stores edge IDs and widget values separately. The API prompt already has named inputs.
function namedNodes(workflow: Workflow): Map<string, InputsNode> {
  const result = new Map<string, InputsNode>()
  if (workflow.format === 'prompt') {
    for (const node of workflow.nodes)
      result.set(node.id, { type: node.type, inputs: node.inputs ?? {}, widgets: node.widgets })
    return result
  }
  const source = workflow.source
  const links = new Map<unknown, unknown[]>()
  for (const edge of Array.isArray(source.links) ? source.links : []) {
    if (Array.isArray(edge)) links.set(edge[0], [edge[1], edge[2]])
    else if (record(edge)) links.set(edge.id, [edge.origin_id, edge.origin_slot])
  }
  for (const node of Array.isArray(source.nodes) ? source.nodes : []) {
    if (!record(node) || typeof node.type !== 'string') continue
    const inputs: Record<string, unknown> = {}
    const widgets = Array.isArray(node.widgets_values) ? node.widgets_values : []
    applyLayoutWidgets(node.type, widgets, inputs)
    for (const input of Array.isArray(node.inputs) ? node.inputs : []) {
      if (record(input) && typeof input.name === 'string' && links.has(input.link))
        inputs[input.name] = links.get(input.link)
    }
    result.set(String(node.id), { type: node.type, inputs, widgets })
  }
  return result
}

const samplingKeys: Record<string, string> = {
  seed: '种子',
  noise_seed: '噪声种子',
  steps: '步数',
  cfg: 'CFG',
  guidance: '引导强度',
  sampler_name: '采样器',
  scheduler: '调度器',
  denoise: '降噪强度',
  shift: 'Shift',
  start_at_step: '起始步',
  end_at_step: '结束步'
}

function promptText(nodes: Map<string, InputsNode>, input: unknown): string {
  const texts = new Set<string>()
  const visited = new Set<string>()
  const pending: unknown[] = [input]
  while (pending.length) {
    const value = pending.pop()
    if (typeof value === 'string') {
      if (value.trim()) texts.add(value.trim())
      continue
    }
    if (!Array.isArray(value)) continue
    const node = nodes.get(String(value[0]))
    const output = value[0] + ':' + value[1]
    if (!node || visited.has(output)) continue
    visited.add(output)
    // ControlNet and other dual conditioning transforms preserve the polarity of each output.
    if (node.inputs.positive !== undefined && node.inputs.negative !== undefined) {
      if (value[1] === 0 || value[1] === 1)
        pending.push(value[1] === 0 ? node.inputs.positive : node.inputs.negative)
      continue
    }
    const sources = Object.entries(node.inputs).filter(([key]) =>
      /^(?:text(?:_[gl]|_positive|_negative)?|string(?:_[a-z0-9]+)?|value|prompt(?:_[a-z0-9]+)?|clip_l|t5xxl|conditioning(?:_\w+)?|positive|negative|wildcard_text|populated_text)$/i.test(
        key
      )
    )
    pending.push(...sources.map(([, v]) => v).reverse())
  }
  return [...texts].join('\n\n')
}

function extractSamplingValues(
  nodes: Map<string, InputsNode>,
  node: InputsNode
): Array<{ label: string; value: string }> {
  const values: Array<{ label: string; value: string }> = []
  const seen = new Set<string>()
  const add = (label: string, raw: unknown) => {
    if (typeof raw !== 'number' && typeof raw !== 'string') return
    const text = String(raw).trim()
    if (!text || seen.has(label)) return
    seen.add(label)
    values.push({ label, value: text })
  }

  if (node.type === 'SamplerCustomAdvanced') {
    for (const inputKey of ['noise', 'sigmas', 'guider', 'sampler']) {
      const ref = node.inputs[inputKey]
      if (!Array.isArray(ref) || !ref.length) continue
      const sub = nodes.get(String(ref[0]))
      if (!sub) continue
      for (const [key, label] of Object.entries(samplingKeys)) add(label, sub.inputs[key])
      const condRef = sub.inputs.conditioning
      if (Array.isArray(condRef) && condRef.length) {
        const condNode = nodes.get(String(condRef[0]))
        if (condNode) add('引导强度', condNode.inputs.guidance)
      }
    }
    return values
  }

  for (const [key, label] of Object.entries(samplingKeys)) {
    add(label, node.inputs[key])
  }
  return values
}

function extractComfyLoras(nodes: Map<string, InputsNode>): GalleryLora[] {
  const found = new Map<string, GalleryLora>()
  const add = (name: unknown, weight?: unknown) => {
    if (typeof name !== 'string') return
    const cleaned = name.replaceAll('\\', '/').trim()
    if (!cleaned || /^none$/i.test(cleaned)) return
    const key = cleaned.toLowerCase()
    const w =
      typeof weight === 'number' || typeof weight === 'string' ? String(weight).trim() : undefined
    if (!found.has(key)) found.set(key, { name: cleaned, ...(w ? { weight: w } : {}) })
  }

  for (const { type, inputs, widgets } of nodes.values()) {
    const lower = type.toLowerCase()
    if (typeof inputs.lora_name === 'string') {
      add(inputs.lora_name, inputs.strength_model ?? inputs.strength)
    }
    for (let i = 1; i <= 10; i++) {
      const loraKey = `lora_name_${i}`
      if (typeof inputs[loraKey] === 'string') {
        add(inputs[loraKey], inputs[`model_weight_${i}`] ?? inputs[`lora_wt_${i}`])
      }
    }
    if (lower.includes('power lora') || lower.includes('lora')) {
      const inspectObject = (val: unknown) => {
        if (!record(val)) return
        if (val.on === false) return
        const name = typeof val.lora === 'string' ? val.lora : val.name
        add(name, val.strength ?? val.strength_model)
      }
      for (const value of Object.values(inputs)) inspectObject(value)
      for (const widget of widgets ?? []) inspectObject(widget)
    }
  }
  return [...found.values()]
}

export function describeOutput(
  metadata: Record<string, string>,
  name: string
): GalleryDetails & {
  workflow?: Workflow
  samples: Array<{ title: string; values: Array<{ label: string; value: string }> }>
  models: string[]
  loras: GalleryLora[]
} {
  function read(key: string) {
    if (!metadata[key]) return
    try {
      return parseWorkflow(parseLooseJson(metadata[key]), name)
    } catch {
      return undefined
    }
  }
  const graph = read('workflow')
  const prompt = read('prompt')
  let workflow: Workflow | undefined
  if (graph) {
    workflow = prompt ? { ...graph, apiPrompt: prompt.source } : graph
  } else {
    workflow = prompt
  }
  if (!workflow && (metadata.workflow || metadata.prompt))
    throw new Error('无法解析 PNG 中的 ComfyUI 工作流')

  if (!workflow) {
    return {
      sourceFormat: 'none',
      positive: '',
      negative: '',
      samples: [],
      models: [],
      loras: [],
      rawMetadata: Object.keys(metadata).length ? metadata : undefined
    }
  }

  const nodes = namedNodes(prompt ?? workflow)
  const positive = new Set<string>()
  const negative = new Set<string>()
  const samples: Array<{
    title: string
    values: Array<{ label: string; value: string }>
  }> = []

  for (const [id, node] of nodes) {
    const { type, inputs } = node
    if (inputs.positive !== undefined) positive.add(promptText(nodes, inputs.positive))
    else if (type === 'BasicGuider' || type === 'FluxGuidance')
      positive.add(promptText(nodes, inputs.conditioning))
    if (inputs.negative !== undefined) negative.add(promptText(nodes, inputs.negative))
    if (type === 'SamplerCustomAdvanced' && Array.isArray(inputs.guider)) {
      const guider = nodes.get(String(inputs.guider[0]))
      if (guider) {
        if (guider.inputs.positive !== undefined)
          positive.add(promptText(nodes, guider.inputs.positive))
        if (guider.inputs.negative !== undefined)
          negative.add(promptText(nodes, guider.inputs.negative))
        if (guider.inputs.conditioning !== undefined)
          positive.add(promptText(nodes, guider.inputs.conditioning))
      }
    }
    const values = extractSamplingValues(nodes, node)
    if (values.length) samples.push({ title: type + ' · ' + id, values })
  }

  if (!positive.size && !negative.size) {
    for (const node of nodes.values()) {
      if (!node.type.toLowerCase().includes('cliptextencode')) continue
      for (const key of ['text', 'clip_l', 't5xxl', 'text_g', 'text_l']) {
        const val = node.inputs[key]
        if (typeof val === 'string' && val.trim()) positive.add(val.trim())
      }
    }
  }

  const loras = extractComfyLoras(nodes)
  const loraNames = new Set(loras.map((item) => item.name.toLowerCase()))
  const models = new Set<string>()
  for (const source of [graph, prompt]) {
    if (!source) continue
    for (const model of workflowModels(source)) {
      if (model.directory === 'loras') {
        if (!loraNames.has(model.name.toLowerCase())) {
          loraNames.add(model.name.toLowerCase())
          loras.push({ name: model.name })
        }
        continue
      }
      models.add([model.directory, model.name].filter(Boolean).join('/'))
    }
  }

  const nodeTypes = [...new Set(workflow.nodes.map((node) => node.type))].sort()

  return {
    workflow,
    sourceFormat: 'comfyui',
    hasWorkflow: true,
    nodeCount: workflow.nodes.length,
    nodeTypes,
    positive: [...positive].filter(Boolean).join('\n\n'),
    negative: [...negative].filter(Boolean).join('\n\n'),
    samples,
    models: [...models],
    loras,
    rawMetadata: metadata
  }
}
