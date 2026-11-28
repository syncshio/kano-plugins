import { readPngMetadata } from '@syncshio/kano-plugin-sdk'

export interface WorkflowSlot {
  name: string
  type?: string
  linked?: boolean
}

export interface WorkflowNode {
  id: string
  type: string
  title: string
  x: number
  y: number
  width?: number
  height?: number
  mode?: number
  color?: string
  bgcolor?: string
  inputSlots?: WorkflowSlot[]
  outputSlots?: WorkflowSlot[]
  properties: Record<string, unknown>
  widgets: unknown[]
  inputs?: Record<string, unknown>
}

export interface WorkflowConnection {
  id: string
  from: string
  fromSlot: number
  to: string
  toSlot: number
  toInput?: string
  type?: string
}

export interface WorkflowGroup {
  id: string
  title: string
  x: number
  y: number
  width: number
  height: number
  color?: string
}

export interface Workflow {
  name: string
  format: 'workflow' | 'prompt'
  source: Record<string, unknown>
  /** Preserved API prompt graph when extracted alongside a UI workflow (e.g. PNG metadata). */
  apiPrompt?: Record<string, unknown>
  nodes: WorkflowNode[]
  links: Array<{ from: string; to: string }>
  connections?: WorkflowConnection[]
  groups?: WorkflowGroup[]
}

export const frontendNodeTypes = new Set(['Reroute', 'PrimitiveNode', 'Note', 'MarkdownNote'])
export const MAX_WORKFLOW_SIZE = 32 * 1024 * 1024

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function position(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

export function parseWorkflow(value: unknown, name = '工作流'): Workflow {
  if (!record(value)) throw new Error('文件不是 ComfyUI 工作流')
  if (record(value.workflow)) {
    const parsed = parseWorkflow(value.workflow, name)
    if (record(value.prompt)) parsed.apiPrompt = value.prompt
    return parsed
  }
  const nodes: WorkflowNode[] = []
  const links: Workflow['links'] = []
  const connections: WorkflowConnection[] = []
  const groups: WorkflowGroup[] = []
  if (Array.isArray(value.nodes)) {
    if (Array.isArray(value.groups)) {
      for (const [idx, rawGroup] of value.groups.entries()) {
        if (!record(rawGroup) || !Array.isArray(rawGroup.bounding) || rawGroup.bounding.length < 4)
          continue
        const [gx, gy, gw, gh] = rawGroup.bounding.map(Number)
        if (![gx, gy, gw, gh].every(Number.isFinite) || gw <= 0 || gh <= 0) continue
        groups.push({
          id: `group-${idx}`,
          title:
            typeof rawGroup.title === 'string' && rawGroup.title.trim()
              ? rawGroup.title.trim()
              : `分组 ${idx + 1}`,
          x: gx,
          y: gy,
          width: gw,
          height: gh,
          color: typeof rawGroup.color === 'string' ? rawGroup.color : undefined
        })
      }
    }
    const definitions =
      record(value.definitions) && Array.isArray(value.definitions.subgraphs)
        ? value.definitions.subgraphs
        : []
    const subgraphs = new Map(definitions.filter(record).map((graph) => [graph.id, graph]))
    const visit = (graph: Record<string, unknown>, prefix: string, ancestors: Set<string>) => {
      if (!Array.isArray(graph.nodes)) throw new Error('子工作流缺少节点列表')
      const ids = new Set<string>()
      for (const [index, node] of graph.nodes.entries()) {
        if (
          !record(node) ||
          typeof node.type !== 'string' ||
          !node.type.trim() ||
          (typeof node.id !== 'number' && typeof node.id !== 'string')
        )
          throw new Error('工作流包含无效节点')
        const localId = String(node.id)
        if (ids.has(localId)) throw new Error(`工作流节点 ID 重复：${localId}`)
        ids.add(localId)
        const id = prefix + localId
        const subgraph = subgraphs.get(node.type)
        if (subgraph) {
          if (ancestors.has(node.type)) throw new Error('工作流包含循环子图引用')
          visit(subgraph, `${id}/`, new Set([...ancestors, node.type]))
          continue
        }
        const pos = node.pos as Record<number, unknown> | undefined
        const size = node.size as Record<number, unknown> | undefined
        const inputSlots: WorkflowSlot[] | undefined = Array.isArray(node.inputs)
          ? node.inputs.filter(record).map((slot) => ({
              name: typeof slot.name === 'string' ? slot.name : '',
              type: typeof slot.type === 'string' ? slot.type : undefined,
              linked: slot.link !== null && slot.link !== undefined
            }))
          : undefined
        const outputSlots: WorkflowSlot[] | undefined = Array.isArray(node.outputs)
          ? node.outputs.filter(record).map((slot) => ({
              name: typeof slot.name === 'string' ? slot.name : '',
              type: typeof slot.type === 'string' ? slot.type : undefined,
              linked: Array.isArray(slot.links) && slot.links.length > 0
            }))
          : undefined
        nodes.push({
          id,
          type: node.type,
          title: typeof node.title === 'string' ? node.title : node.type,
          x: position(pos?.[0], (index % 4) * 260),
          y: position(pos?.[1], Math.floor(index / 4) * 110),
          width: typeof size?.[0] === 'number' && Number.isFinite(size[0]) ? size[0] : undefined,
          height: typeof size?.[1] === 'number' && Number.isFinite(size[1]) ? size[1] : undefined,
          mode: typeof node.mode === 'number' ? node.mode : undefined,
          color: typeof node.color === 'string' ? node.color : undefined,
          bgcolor: typeof node.bgcolor === 'string' ? node.bgcolor : undefined,
          inputSlots,
          outputSlots,
          properties: record(node.properties) ? node.properties : {},
          widgets: Array.isArray(node.widgets_values) ? node.widgets_values : []
        })
        if (nodes.length > 10000) throw new Error('工作流超过 10000 个节点，无法预览')
      }
      for (const [linkIdx, link] of (Array.isArray(graph.links) ? graph.links : []).entries()) {
        if (Array.isArray(link) && link.length >= 5) {
          const from = prefix + link[1]
          const to = prefix + link[3]
          links.push({ from, to })
          connections.push({
            id: `${prefix}e-${link[0] ?? linkIdx}`,
            from,
            fromSlot: Number(link[2]) || 0,
            to,
            toSlot: Number(link[4]) || 0,
            type: typeof link[5] === 'string' ? link[5] : undefined
          })
        } else if (record(link) && link.origin_id !== undefined && link.target_id !== undefined) {
          const from = prefix + link.origin_id
          const to = prefix + link.target_id
          links.push({ from, to })
          connections.push({
            id: `${prefix}e-${link.id ?? linkIdx}`,
            from,
            fromSlot: Number(link.origin_slot) || 0,
            to,
            toSlot: Number(link.target_slot) || 0,
            type: typeof link.type === 'string' ? link.type : undefined
          })
        }
      }
    }
    visit(value, '', new Set())
    if (!nodes.length) throw new Error('工作流中没有可预览的节点')
    return {
      name,
      format: 'workflow',
      source: value,
      nodes,
      links,
      connections,
      ...(groups.length ? { groups } : {})
    }
  }
  const prompt = record(value.prompt) ? value.prompt : value
  for (const [id, node] of Object.entries(prompt)) {
    if (!record(node) || typeof node.class_type !== 'string' || !node.class_type.trim()) continue
    const index = nodes.length
    const inputs = record(node.inputs) ? node.inputs : {}
    const inputSlots: WorkflowSlot[] = []
    let slotIdx = 0
    for (const [inputKey, input] of Object.entries(inputs)) {
      if (
        Array.isArray(input) &&
        input.length === 2 &&
        (typeof input[0] === 'string' || typeof input[0] === 'number') &&
        Number.isInteger(input[1])
      ) {
        const from = String(input[0])
        links.push({ from, to: id })
        connections.push({
          id: `e-${from}-${input[1]}-${id}-${inputKey}`,
          from,
          fromSlot: Number(input[1]),
          to: id,
          toSlot: slotIdx,
          toInput: inputKey
        })
        inputSlots.push({ name: inputKey, linked: true })
        slotIdx++
      }
    }
    nodes.push({
      id,
      type: node.class_type,
      title:
        record(node._meta) && typeof node._meta.title === 'string'
          ? node._meta.title
          : node.class_type,
      x: (index % 4) * 260,
      y: Math.floor(index / 4) * 110,
      inputSlots: inputSlots.length ? inputSlots : undefined,
      properties: {},
      inputs,
      widgets: Object.values(inputs).filter((input) => !Array.isArray(input))
    })
  }
  if (!nodes.length) throw new Error('未找到 ComfyUI nodes 或 API prompt')
  if (nodes.length > 10000) throw new Error('工作流超过 10000 个节点，无法预览')
  return { name, format: 'prompt', source: prompt, nodes, links, connections }
}

export async function readWorkflowFile(file: File): Promise<Workflow> {
  if (file.size > MAX_WORKFLOW_SIZE) throw new Error('工作流文件不能超过 32 MiB')
  let text: string
  let pairedPrompt: Record<string, unknown> | undefined
  if (file.name.toLowerCase().endsWith('.png')) {
    const metadata = await readPngMetadata(await file.arrayBuffer())
    text = metadata.workflow || metadata.prompt
    if (!text) throw new Error('PNG 中没有 ComfyUI 工作流元数据')
    if (metadata.workflow && metadata.prompt) {
      try {
        const parsedPrompt = JSON.parse(metadata.prompt.replace(/^\uFEFF/, ''))
        if (record(parsedPrompt)) pairedPrompt = parsedPrompt
      } catch {
        /* Ignore malformed secondary prompt metadata; primary workflow still parses. */
      }
    }
  } else if (file.name.toLowerCase().endsWith('.json')) text = await file.text()
  else throw new Error('请选择 JSON 工作流或带工作流的 PNG 图片')
  const parsed = parseWorkflowText(text, file.name)
  if (pairedPrompt && !parsed.apiPrompt) parsed.apiPrompt = pairedPrompt
  return parsed
}

export function parseWorkflowText(text: string, name: string): Workflow {
  let value: unknown
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('工作流 JSON 格式无效')
  }
  return parseWorkflow(value, name)
}
