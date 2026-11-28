import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import { resolvePath } from '@syncshio/kano-plugin-sdk/host'
import { record, type Workflow } from './workflow'
import { workflowBasePath } from './workflow-service'

export interface ComfyPromptNode {
  class_type: string
  inputs: Record<string, unknown>
  _meta?: { title?: string }
}

export type ComfyPromptGraph = Record<string, ComfyPromptNode>

export interface ComfyObjectInfoEntry {
  input?: {
    required?: Record<string, unknown>
    optional?: Record<string, unknown>
  }
  input_order?: {
    required?: string[]
    optional?: string[]
  }
  output?: unknown[]
  output_node?: boolean
}

export type ComfyObjectInfoMap = Record<string, ComfyObjectInfoEntry>

export interface CompileWorkflowResult {
  prompt?: ComfyPromptGraph
  source: 'native-prompt' | 'compiled-workflow'
  warnings: string[]
  unsupportedNodes: Array<{ id: string; type: string; reason: string }>
}

export type WorkflowFieldKind =
  'textarea' | 'text' | 'int' | 'float' | 'boolean' | 'select' | 'image' | 'seed'

export type WorkflowFieldGroup = 'prompt' | 'image' | 'model' | 'sampler' | 'size' | 'other'

export interface WorkflowFormField {
  key: string
  nodeId: string
  nodeTitle: string
  nodeType: string
  inputName: string
  label: string
  group: WorkflowFieldGroup
  kind: WorkflowFieldKind
  value: unknown
  options?: string[]
  min?: number
  max?: number
  step?: number
  defaultPinned: boolean
}

export type SeedBehavior = 'fixed' | 'increment' | 'randomize'

export interface PromptOutputMedia {
  nodeId: string
  filename: string
  subfolder: string
  type: 'output' | 'temp' | 'input'
  kind: 'image' | 'video'
  fullPath: string
}

const CONTROL_AFTER_GENERATE_VALUES = new Set(['fixed', 'increment', 'decrement', 'randomize'])
const SEED_INPUT_NAMES = new Set(['seed', 'noise_seed'])
const MODEL_INPUT_PATTERNS =
  /^(ckpt_name|unet_name|lora_name|vae_name|control_net_name|clip_name\d*|clip_vision_name|model_name|style_model_name)$/i
const SAMPLER_INPUT_NAMES = new Set([
  'seed',
  'noise_seed',
  'steps',
  'cfg',
  'sampler_name',
  'scheduler',
  'denoise',
  'guidance'
])
const SIZE_INPUT_NAMES = new Set(['width', 'height', 'batch_size', 'length'])
const PROMPT_INPUT_NAMES = new Set(['text', 'prompt', 'positive', 'negative', 'clip_l', 't5xxl'])
const DISPLAY_ONLY_TYPES = new Set(['Note', 'MarkdownNote'])

interface ParsedInputSpec {
  isWidget: boolean
  kind: WorkflowFieldKind
  options?: string[]
  min?: number
  max?: number
  step?: number
  hasControlAfterGenerate: boolean
  isImageUpload: boolean
}

function parseInputSpec(
  nodeType: string,
  inputName: string,
  rawSpec: unknown
): ParsedInputSpec | null {
  if (!Array.isArray(rawSpec) || rawSpec.length === 0) return null
  const first = rawSpec[0]
  const meta = record(rawSpec[1]) ? rawSpec[1] : {}
  if (meta.forceInput === true) {
    return { isWidget: false, kind: 'text', hasControlAfterGenerate: false, isImageUpload: false }
  }
  const isImageUpload =
    meta.image_upload === true ||
    (nodeType === 'LoadImage' && inputName === 'image') ||
    (nodeType === 'LoadImageMask' && inputName === 'image')

  if (Array.isArray(first)) {
    const options = first.map((v) => String(v))
    return {
      isWidget: true,
      kind: isImageUpload ? 'image' : 'select',
      options,
      hasControlAfterGenerate: false,
      isImageUpload
    }
  }
  if (typeof first !== 'string') return null
  const upper = first.toUpperCase()
  if (upper === 'COMBO') {
    const options = Array.isArray(meta.options) ? meta.options.map((v) => String(v)) : []
    return {
      isWidget: true,
      kind: isImageUpload ? 'image' : 'select',
      options,
      hasControlAfterGenerate: false,
      isImageUpload
    }
  }
  if (upper === 'INT') {
    const isSeed = SEED_INPUT_NAMES.has(inputName) || meta.control_after_generate === true
    return {
      isWidget: true,
      kind: isSeed ? 'seed' : 'int',
      min: typeof meta.min === 'number' ? meta.min : undefined,
      max: typeof meta.max === 'number' ? meta.max : undefined,
      step: typeof meta.step === 'number' ? meta.step : 1,
      hasControlAfterGenerate:
        meta.control_after_generate === true ||
        (meta.control_after_generate !== false && SEED_INPUT_NAMES.has(inputName)),
      isImageUpload: false
    }
  }
  if (upper === 'FLOAT') {
    return {
      isWidget: true,
      kind: 'float',
      min: typeof meta.min === 'number' ? meta.min : undefined,
      max: typeof meta.max === 'number' ? meta.max : undefined,
      step: typeof meta.step === 'number' ? meta.step : 0.1,
      hasControlAfterGenerate: false,
      isImageUpload: false
    }
  }
  if (upper === 'BOOLEAN') {
    return {
      isWidget: true,
      kind: 'boolean',
      hasControlAfterGenerate: false,
      isImageUpload: false
    }
  }
  if (upper === 'STRING') {
    const multiline = meta.multiline === true || PROMPT_INPUT_NAMES.has(inputName)
    return {
      isWidget: true,
      kind: isImageUpload ? 'image' : multiline ? 'textarea' : 'text',
      hasControlAfterGenerate: false,
      isImageUpload
    }
  }
  // Connection-only socket type (MODEL, CLIP, CONDITIONING, LATENT, IMAGE, etc.)
  return { isWidget: false, kind: 'text', hasControlAfterGenerate: false, isImageUpload: false }
}

function orderedInputEntries(
  info: ComfyObjectInfoEntry
): Array<{ name: string; spec: unknown; required: boolean }> {
  const entries: Array<{ name: string; spec: unknown; required: boolean }> = []
  const sections = ['required', 'optional'] as const
  for (const section of sections) {
    const map = info.input?.[section]
    if (!record(map)) continue
    const explicitOrder = info.input_order?.[section]
    const keys = Array.isArray(explicitOrder)
      ? [
          ...explicitOrder.filter((k) => Object.hasOwn(map, k)),
          ...Object.keys(map).filter((k) => !explicitOrder.includes(k))
        ]
      : Object.keys(map)
    for (const name of keys) {
      entries.push({ name, spec: map[name], required: section === 'required' })
    }
  }
  return entries
}

function clonePromptGraph(raw: Record<string, unknown>): ComfyPromptGraph {
  const out: ComfyPromptGraph = {}
  for (const [id, node] of Object.entries(raw)) {
    if (!record(node) || typeof node.class_type !== 'string') continue
    const inputs = record(node.inputs)
      ? (JSON.parse(JSON.stringify(node.inputs)) as Record<string, unknown>)
      : {}
    const meta =
      record(node._meta) && typeof node._meta.title === 'string'
        ? { title: node._meta.title }
        : undefined
    out[id] = { class_type: node.class_type, inputs, ...(meta ? { _meta: meta } : {}) }
  }
  return out
}

interface RawUiLink {
  id: number
  originId: string
  originSlot: number
  targetId: string
  targetSlot: number
}

function parseUiLinks(rawLinks: unknown): Map<number, RawUiLink> {
  const map = new Map<number, RawUiLink>()
  if (!Array.isArray(rawLinks)) return map
  for (const item of rawLinks) {
    if (Array.isArray(item) && item.length >= 5) {
      const id = Number(item[0])
      if (!Number.isFinite(id)) continue
      map.set(id, {
        id,
        originId: String(item[1]),
        originSlot: Number(item[2]),
        targetId: String(item[3]),
        targetSlot: Number(item[4])
      })
    } else if (record(item) && item.id !== undefined && item.origin_id !== undefined) {
      const id = Number(item.id)
      if (!Number.isFinite(id)) continue
      map.set(id, {
        id,
        originId: String(item.origin_id),
        originSlot: Number(item.origin_slot ?? 0),
        targetId: String(item.target_id ?? ''),
        targetSlot: Number(item.target_slot ?? 0)
      })
    }
  }
  return map
}

/**
 * Compiles a ComfyUI Workflow (either native API prompt, PNG with paired prompt, or UI workflow JSON)
 * into an executable ComfyUI API prompt graph using live /object_info definitions.
 */
export function compileWorkflowToPrompt(
  workflow: Workflow,
  objectInfo: ComfyObjectInfoMap
): CompileWorkflowResult {
  if (workflow.format === 'prompt') {
    return {
      prompt: clonePromptGraph(workflow.source),
      source: 'native-prompt',
      warnings: [],
      unsupportedNodes: []
    }
  }
  if (workflow.apiPrompt) {
    return {
      prompt: clonePromptGraph(workflow.apiPrompt),
      source: 'native-prompt',
      warnings: [],
      unsupportedNodes: []
    }
  }

  const warnings: string[] = []
  const unsupportedNodes: CompileWorkflowResult['unsupportedNodes'] = []
  const rawNodes = Array.isArray(workflow.source.nodes) ? workflow.source.nodes.filter(record) : []
  const subgraphs =
    record(workflow.source.definitions) && Array.isArray(workflow.source.definitions.subgraphs)
      ? new Set(
          workflow.source.definitions.subgraphs
            .filter(record)
            .map((sg) => String(sg.id ?? ''))
            .filter(Boolean)
        )
      : new Set<string>()

  const nodeById = new Map<string, Record<string, unknown>>()
  for (const node of rawNodes) {
    if (node.id === undefined || typeof node.type !== 'string') continue
    const id = String(node.id)
    nodeById.set(id, node)
    if (subgraphs.has(node.type)) {
      unsupportedNodes.push({
        id,
        type: node.type,
        reason: '包含未展开子图节点，请保存并在 WebUI 中运行'
      })
    }
  }
  if (unsupportedNodes.length) {
    return { source: 'compiled-workflow', warnings, unsupportedNodes }
  }

  const linksById = parseUiLinks(workflow.source.links)

  const resolveLinkSource = (
    linkId: number,
    visited = new Set<string>()
  ): { kind: 'link'; nodeId: string; slot: number } | { kind: 'value'; value: unknown } | null => {
    const link = linksById.get(linkId)
    if (!link) return null
    const origin = nodeById.get(link.originId)
    if (!origin || typeof origin.type !== 'string') return null
    const mode = Number(origin.mode ?? 0)
    if (mode === 2) return null // Muted node produces nothing
    if (origin.type === 'PrimitiveNode') {
      const vals = Array.isArray(origin.widgets_values) ? origin.widgets_values : []
      return { kind: 'value', value: vals[0] }
    }
    if (origin.type === 'Reroute' || mode === 4) {
      if (visited.has(link.originId)) return null
      visited.add(link.originId)
      const originInputs = Array.isArray(origin.inputs) ? origin.inputs.filter(record) : []
      const passInput = originInputs[link.originSlot] ?? originInputs[0]
      if (passInput && typeof passInput.link === 'number') {
        return resolveLinkSource(passInput.link, visited)
      }
      return null
    }
    return { kind: 'link', nodeId: link.originId, slot: link.originSlot }
  }

  const prompt: ComfyPromptGraph = {}
  for (const node of rawNodes) {
    if (node.id === undefined || typeof node.type !== 'string') continue
    const id = String(node.id)
    const mode = Number(node.mode ?? 0)
    if (
      mode === 2 ||
      mode === 4 ||
      node.type === 'Reroute' ||
      node.type === 'PrimitiveNode' ||
      DISPLAY_ONLY_TYPES.has(node.type)
    ) {
      continue
    }

    const info = objectInfo[node.type]
    if (!info) {
      unsupportedNodes.push({
        id,
        type: node.type,
        reason: '当前 ComfyUI 未加载此节点类型'
      })
      continue
    }

    const nodeInputsList = Array.isArray(node.inputs) ? node.inputs.filter(record) : []
    const linkedByName = new Map<string, number>()
    const widgetSocketLinked = new Set<string>()
    for (const inp of nodeInputsList) {
      if (typeof inp.name !== 'string') continue
      if (typeof inp.link === 'number') {
        linkedByName.set(inp.name, inp.link)
        if (inp.widget !== undefined) widgetSocketLinked.add(inp.name)
      }
    }

    const inputs: Record<string, unknown> = {}
    const ordered = orderedInputEntries(info)
    const rawWidgets = node.widgets_values
    const widgetArray = Array.isArray(rawWidgets) ? rawWidgets : null
    const widgetMap = !widgetArray && record(rawWidgets) ? rawWidgets : null
    let cursor = 0

    for (const entry of ordered) {
      const spec = parseInputSpec(node.type, entry.name, entry.spec)
      if (!spec) continue

      const linkId = linkedByName.get(entry.name)
      if (linkId !== undefined) {
        const resolved = resolveLinkSource(linkId)
        if (resolved?.kind === 'link') {
          inputs[entry.name] = [resolved.nodeId, resolved.slot]
        } else if (resolved?.kind === 'value') {
          inputs[entry.name] = resolved.value
        }
        // In LiteGraph, a widget converted to an input still occupies a slot in widgets_values when present.
        if (
          widgetArray &&
          spec.isWidget &&
          widgetSocketLinked.has(entry.name) &&
          cursor < widgetArray.length
        ) {
          cursor++
          if (
            spec.hasControlAfterGenerate &&
            cursor < widgetArray.length &&
            typeof widgetArray[cursor] === 'string' &&
            CONTROL_AFTER_GENERATE_VALUES.has(widgetArray[cursor] as string)
          ) {
            cursor++
          }
        }
        continue
      }

      if (!spec.isWidget) continue

      let value: unknown
      if (widgetMap && Object.hasOwn(widgetMap, entry.name)) {
        value = widgetMap[entry.name]
      } else if (widgetArray && cursor < widgetArray.length) {
        value = widgetArray[cursor++]
        if (
          spec.hasControlAfterGenerate &&
          cursor < widgetArray.length &&
          typeof widgetArray[cursor] === 'string' &&
          CONTROL_AFTER_GENERATE_VALUES.has(widgetArray[cursor] as string)
        ) {
          cursor++
        }
      } else if (Array.isArray(entry.spec) && record(entry.spec[1]) && 'default' in entry.spec[1]) {
        value = entry.spec[1].default
      } else if (spec.options?.length && entry.required) {
        value = spec.options[0]
      }

      if (value !== undefined) {
        inputs[entry.name] = value
      }
    }

    if (widgetArray && cursor < widgetArray.length) {
      const title = typeof node.title === 'string' ? node.title : node.type
      warnings.push(`节点「${title}」包含额外动态控件，建议核对下方参数或在 WebUI 中运行。`)
    }

    const title =
      typeof node.title === 'string' && node.title.trim() ? node.title.trim() : undefined
    prompt[id] = {
      class_type: node.type,
      inputs,
      ...(title && title !== node.type ? { _meta: { title } } : {})
    }
  }

  if (unsupportedNodes.length || !Object.keys(prompt).length) {
    return { source: 'compiled-workflow', warnings, unsupportedNodes }
  }
  return { prompt, source: 'compiled-workflow', warnings, unsupportedNodes }
}

const INPUT_LABELS: Record<string, string> = {
  text: '提示词',
  prompt: '提示词',
  positive: '正向提示词',
  negative: '负向提示词',
  seed: '随机种子',
  noise_seed: '随机种子',
  steps: '采样步数',
  cfg: 'CFG 引导强度',
  sampler_name: '采样器',
  scheduler: '调度器',
  denoise: '去噪强度',
  guidance: '引导系数',
  width: '宽度',
  height: '高度',
  batch_size: '单批张数',
  ckpt_name: '主模型 (Checkpoint)',
  unet_name: '扩散模型 (UNet)',
  lora_name: 'LoRA 模型',
  vae_name: 'VAE 模型',
  control_net_name: 'ControlNet 模型',
  clip_name: '文本编码器',
  strength_model: 'LoRA 模型权重',
  strength_clip: 'LoRA CLIP 权重',
  image: '输入图像'
}

function classifyField(
  nodeType: string,
  inputName: string,
  spec: ParsedInputSpec
): { group: WorkflowFieldGroup; defaultPinned: boolean } {
  const lowerType = nodeType.toLowerCase()
  if (spec.kind === 'image' || spec.isImageUpload) {
    return { group: 'image', defaultPinned: true }
  }
  if (
    PROMPT_INPUT_NAMES.has(inputName) &&
    (spec.kind === 'textarea' || spec.kind === 'text') &&
    (lowerType.includes('clip') || lowerType.includes('prompt') || lowerType.includes('text'))
  ) {
    return { group: 'prompt', defaultPinned: true }
  }
  if (MODEL_INPUT_PATTERNS.test(inputName) || inputName === 'strength_model') {
    return { group: 'model', defaultPinned: true }
  }
  if (
    SAMPLER_INPUT_NAMES.has(inputName) &&
    (lowerType.includes('sampler') ||
      lowerType.includes('noise') ||
      lowerType.includes('scheduler') ||
      lowerType.includes('guidance'))
  ) {
    return { group: 'sampler', defaultPinned: true }
  }
  if (SIZE_INPUT_NAMES.has(inputName) && lowerType.includes('latent')) {
    return { group: 'size', defaultPinned: true }
  }
  return { group: 'other', defaultPinned: false }
}

const GROUP_ORDER: Record<WorkflowFieldGroup, number> = {
  prompt: 0,
  image: 1,
  model: 2,
  sampler: 3,
  size: 4,
  other: 5
}

/** Extracts editable form fields from an executable ComfyUI API prompt graph. */
export function extractFormFields(
  prompt: ComfyPromptGraph,
  objectInfo: ComfyObjectInfoMap
): WorkflowFormField[] {
  const fields: WorkflowFormField[] = []
  for (const [nodeId, node] of Object.entries(prompt)) {
    const info = objectInfo[node.class_type]
    const nodeTitle = node._meta?.title || node.class_type
    const specMap = new Map<string, unknown>()
    if (info) {
      for (const entry of orderedInputEntries(info)) specMap.set(entry.name, entry.spec)
    }
    for (const [inputName, value] of Object.entries(node.inputs)) {
      // Skip linked sockets: [nodeId, slotIndex]
      if (Array.isArray(value)) continue
      const rawSpec = specMap.get(inputName)
      const parsedSpec =
        (rawSpec ? parseInputSpec(node.class_type, inputName, rawSpec) : null) ??
        inferSpecFromValue(node.class_type, inputName, value)
      if (!parsedSpec || !parsedSpec.isWidget) continue
      const { group, defaultPinned } = classifyField(node.class_type, inputName, parsedSpec)
      fields.push({
        key: `${nodeId}:${inputName}`,
        nodeId,
        nodeTitle,
        nodeType: node.class_type,
        inputName,
        label: INPUT_LABELS[inputName] || inputName,
        group,
        kind: parsedSpec.kind,
        value,
        options: parsedSpec.options,
        min: parsedSpec.min,
        max: parsedSpec.max,
        step: parsedSpec.step,
        defaultPinned
      })
    }
  }
  return fields.sort(
    (a, b) =>
      GROUP_ORDER[a.group] - GROUP_ORDER[b.group] ||
      Number(a.nodeId) - Number(b.nodeId) ||
      a.inputName.localeCompare(b.inputName)
  )
}

function inferSpecFromValue(
  nodeType: string,
  inputName: string,
  value: unknown
): ParsedInputSpec | null {
  if (typeof value === 'boolean') {
    return { isWidget: true, kind: 'boolean', hasControlAfterGenerate: false, isImageUpload: false }
  }
  if (typeof value === 'number') {
    const isSeed = SEED_INPUT_NAMES.has(inputName)
    return {
      isWidget: true,
      kind: isSeed ? 'seed' : Number.isInteger(value) ? 'int' : 'float',
      step: Number.isInteger(value) ? 1 : 0.1,
      hasControlAfterGenerate: isSeed,
      isImageUpload: false
    }
  }
  if (typeof value === 'string') {
    const isImage = nodeType === 'LoadImage' && inputName === 'image'
    const isMultiline =
      PROMPT_INPUT_NAMES.has(inputName) || value.includes('\n') || value.length > 64
    return {
      isWidget: true,
      kind: isImage ? 'image' : isMultiline ? 'textarea' : 'text',
      hasControlAfterGenerate: false,
      isImageUpload: isImage
    }
  }
  return null
}

export function randomComfySeed(): number {
  const arr = new Uint32Array(2)
  crypto.getRandomValues(arr)
  return (arr[0] & 0x1fffff) * 0x100000000 + arr[1]
}

export function buildPromptSubmission(
  basePrompt: ComfyPromptGraph,
  fields: readonly WorkflowFormField[],
  overrides: Record<string, unknown>,
  batchIndex: number,
  seedBehavior: SeedBehavior,
  seedGenerator: () => number = randomComfySeed
): ComfyPromptGraph {
  const cloned = JSON.parse(JSON.stringify(basePrompt)) as ComfyPromptGraph
  for (const field of fields) {
    const node = cloned[field.nodeId]
    if (!node) continue
    let nextValue = Object.hasOwn(overrides, field.key) ? overrides[field.key] : field.value
    if (field.kind === 'seed') {
      const numeric =
        typeof nextValue === 'number' && Number.isFinite(nextValue) ? Math.trunc(nextValue) : 0
      if (seedBehavior === 'randomize') nextValue = seedGenerator()
      else if (seedBehavior === 'increment') nextValue = Math.max(0, numeric + batchIndex)
      else nextValue = Math.max(0, numeric)
    }
    node.inputs[field.inputName] = nextValue
  }
  return cloned
}

function formatComfyPromptError(body: string, status: number): string {
  try {
    const parsed = JSON.parse(body)
    if (record(parsed)) {
      const parts: string[] = []
      if (record(parsed.error)) {
        const msg = typeof parsed.error.message === 'string' ? parsed.error.message : ''
        const details = typeof parsed.error.details === 'string' ? parsed.error.details : ''
        if (msg) parts.push(details ? `${msg}（${details}）` : msg)
      }
      if (record(parsed.node_errors)) {
        for (const [nodeId, detail] of Object.entries(parsed.node_errors)) {
          if (!record(detail)) continue
          const nodeType = typeof detail.class_type === 'string' ? detail.class_type : `#${nodeId}`
          const errs = Array.isArray(detail.errors)
            ? detail.errors
                .filter(record)
                .map((e) =>
                  [e.message, e.details].filter((v) => typeof v === 'string' && v).join('：')
                )
                .filter(Boolean)
            : []
          if (errs.length) parts.push(`${nodeType}：${errs.join('；')}`)
        }
      }
      if (parts.length) return parts.join('\n')
    }
  } catch {
    /* Fall back to raw HTTP error. */
  }
  return `提交生成失败（HTTP ${status}）${body.slice(0, 256)}`
}

export async function submitWorkflowPrompt(
  http: PluginApi['http'],
  endpoint: string,
  prompt: ComfyPromptGraph,
  clientId: string,
  workflowSource?: Record<string, unknown>
): Promise<{ promptId: string; number: number }> {
  const payload: Record<string, unknown> = { prompt, client_id: clientId }
  if (workflowSource) {
    payload.extra_data = { extra_pnginfo: { workflow: workflowSource } }
  }
  const response = await http.postJson(`${endpoint.replace(/\/+$/, '')}/prompt`, payload)
  if (response.status_code < 200 || response.status_code >= 300) {
    throw new Error(formatComfyPromptError(response.body, response.status_code))
  }
  const parsed = JSON.parse(response.body) as { prompt_id?: string; number?: number }
  if (!parsed?.prompt_id) throw new Error('ComfyUI 未返回有效的任务 ID')
  return { promptId: parsed.prompt_id, number: Number(parsed.number ?? 0) }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export async function uploadComfyImage(
  http: PluginApi['http'],
  endpoint: string,
  file: File
): Promise<string> {
  if (file.size > 16 * 1024 * 1024) throw new Error('上传参考图不能超过 16 MiB')
  const base64 = arrayBufferToBase64(await file.arrayBuffer())
  const response = await http.postForm(`${endpoint.replace(/\/+$/, '')}/upload/image`, {
    fields: { type: 'input', overwrite: 'false' },
    files: [
      {
        field: 'image',
        filename: file.name || 'image.png',
        content_type: file.type || 'image/png',
        data_base64: base64
      }
    ]
  })
  if (response.status_code < 200 || response.status_code >= 300) {
    throw new Error(`上传图片失败（HTTP ${response.status_code}）${response.body.slice(0, 200)}`)
  }
  const parsed = JSON.parse(response.body) as { name?: string; subfolder?: string }
  if (!parsed?.name) throw new Error('ComfyUI 未返回已上传的文件名')
  return parsed.subfolder ? `${parsed.subfolder}/${parsed.name}` : parsed.name
}

export function resolveComfyMediaRoot(app: AppInstance, type: 'output' | 'temp' | 'input'): string {
  const base = workflowBasePath(app)
  if (type === 'output') {
    return app.params.outputDirectory
      ? resolvePath(app.path, String(app.params.outputDirectory))
      : resolvePath(base, 'output')
  }
  if (type === 'input') {
    return app.params.inputDirectory
      ? resolvePath(app.path, String(app.params.inputDirectory))
      : resolvePath(base, 'input')
  }
  return app.params.tempDirectory
    ? resolvePath(resolvePath(app.path, String(app.params.tempDirectory)), 'temp')
    : resolvePath(base, 'temp')
}

export async function readPromptOutputs(
  http: PluginApi['http'],
  endpoint: string,
  promptId: string,
  app: AppInstance
): Promise<PromptOutputMedia[]> {
  const history = await http.getJson<Record<string, unknown>>(
    `${endpoint.replace(/\/+$/, '')}/history/${encodeURIComponent(promptId)}`
  )
  const item = record(history) && record(history[promptId]) ? history[promptId] : undefined
  if (!item || !record(item.outputs)) return []

  const results: PromptOutputMedia[] = []
  const seen = new Set<string>()
  for (const [nodeId, rawOutput] of Object.entries(item.outputs)) {
    if (!record(rawOutput)) continue
    for (const bucket of ['images', 'gifs', 'videos'] as const) {
      const list = rawOutput[bucket]
      if (!Array.isArray(list)) continue
      for (const entry of list) {
        if (!record(entry) || typeof entry.filename !== 'string' || !entry.filename) continue
        const filename = entry.filename
        const subfolder = typeof entry.subfolder === 'string' ? entry.subfolder : ''
        const type: 'output' | 'temp' | 'input' =
          entry.type === 'temp' || entry.type === 'input' ? entry.type : 'output'
        const root = resolveComfyMediaRoot(app, type)
        const rel = subfolder ? `${subfolder}/${filename}` : filename
        const fullPath = resolvePath(root, rel)
        if (seen.has(fullPath)) continue
        seen.add(fullPath)
        const kind = /\.(mp4|webm|mov)$/i.test(filename) ? 'video' : 'image'
        results.push({ nodeId, filename, subfolder, type, kind, fullPath })
      }
    }
  }
  return results
}
