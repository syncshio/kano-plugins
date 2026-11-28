import dagre from '@dagrejs/dagre'
import type { Edge, Node } from '@vue-flow/core'
import { MarkerType } from '@vue-flow/core'
import { parameterRows } from './workflow-presentation'
import type { Workflow, WorkflowConnection, WorkflowNode, WorkflowSlot } from './workflow'

export type WorkflowNodeCategory =
  'loader' | 'prompt' | 'sampler' | 'latent' | 'output' | 'utility' | 'default'

export interface FlowNodeSummaryRow {
  label: string
  value: string
}

export interface ComfyFlowNodeData {
  id: string
  title: string
  type: string
  category: WorkflowNodeCategory
  categoryLabel: string
  icon: string
  accentColor: string
  missing: boolean
  muted: boolean
  bypassed: boolean
  executing: boolean
  selected: boolean
  inputSlots: WorkflowSlot[]
  outputSlots: WorkflowSlot[]
  summaryRows: FlowNodeSummaryRow[]
  noteText?: string
  customColor?: string
}

export interface ComfyGroupNodeData {
  title: string
  color?: string
}

export interface BuildVueFlowOptions {
  missingTypes?: ReadonlySet<string>
  selectedId?: string
  executingNodeId?: string
  autoLayout?: boolean
  maxNodes?: number
}

export interface BuiltVueFlowGraph {
  nodes: Node[]
  edges: Edge[]
  truncated: boolean
  totalNodes: number
  isAutoLayout: boolean
  visibleNodeIds: Set<string>
}

export const FLOW_NODE_WIDTH = 248

const CATEGORY_META: Record<WorkflowNodeCategory, { label: string; icon: string; color: string }> =
  {
    loader: { label: '模型 / 加载', icon: 'i-lucide-database', color: '#3b82f6' },
    prompt: { label: '提示词', icon: 'i-lucide-type', color: '#f59e0b' },
    sampler: { label: '采样控制', icon: 'i-lucide-sparkles', color: '#8b5cf6' },
    latent: { label: '潜空间 / 编解码', icon: 'i-lucide-layers', color: '#ec4899' },
    output: { label: '输出 / 预览', icon: 'i-lucide-image', color: '#22c55e' },
    utility: { label: '辅助', icon: 'i-lucide-sticky-note', color: '#71717a' },
    default: { label: '节点', icon: 'i-lucide-cpu', color: '#64748b' }
  }

const SOCKET_COLORS: Record<string, string> = {
  MODEL: '#6366f1',
  CLIP: '#eab308',
  CONDITIONING: '#f97316',
  LATENT: '#ec4899',
  IMAGE: '#0ea5e9',
  VAE: '#f43f5e',
  MASK: '#10b981',
  CONTROL_NET: '#14b8a6',
  AUDIO: '#a855f7',
  SIGMAS: '#8b5cf6',
  GUIDER: '#6366f1',
  SAMPLER: '#8b5cf6',
  NOISE: '#a855f7'
}

export function classifyWorkflowNode(type: string): {
  category: WorkflowNodeCategory
  label: string
  icon: string
  color: string
} {
  let category: WorkflowNodeCategory = 'default'
  if (/^(Note|MarkdownNote|Reroute|PrimitiveNode)$/i.test(type)) category = 'utility'
  else if (/save|preview|combine|output/i.test(type)) category = 'output'
  else if (/sampler|scheduler|guider|noise/i.test(type)) category = 'sampler'
  else if (/cliptext|prompt|conditioning/i.test(type)) category = 'prompt'
  else if (/latent|vaedecode|vaeencode|upscale/i.test(type)) category = 'latent'
  else if (/load|checkpoint|lora|unet|clip|vae|controlnet/i.test(type)) category = 'loader'
  return { category, ...CATEGORY_META[category] }
}

export function socketTypeColor(type?: string): string {
  if (!type) return 'var(--kano-text-description)'
  const upper = type.toUpperCase()
  return SOCKET_COLORS[upper] || 'var(--kano-text-description)'
}

function deriveConnections(workflow: Workflow): WorkflowConnection[] {
  if (workflow.connections?.length) return workflow.connections
  return workflow.links.map((link, index) => ({
    id: `e-${index}-${link.from}-${link.to}`,
    from: link.from,
    fromSlot: 0,
    to: link.to,
    toSlot: 0
  }))
}

function normalizeSlots(
  node: WorkflowNode,
  incoming: WorkflowConnection[],
  outgoing: WorkflowConnection[]
): { inputSlots: WorkflowSlot[]; outputSlots: WorkflowSlot[] } {
  const inputSlots: WorkflowSlot[] = node.inputSlots
    ? node.inputSlots.map((slot) => ({ ...slot }))
    : []
  const outputSlots: WorkflowSlot[] = node.outputSlots
    ? node.outputSlots.map((slot) => ({ ...slot }))
    : []

  for (const conn of incoming) {
    while (inputSlots.length <= conn.toSlot) {
      inputSlots.push({
        name: conn.toInput || (conn.toSlot === 0 ? '输入' : `输入 ${inputSlots.length + 1}`),
        type: conn.type,
        linked: true
      })
    }
    inputSlots[conn.toSlot].linked = true
    if (conn.type && !inputSlots[conn.toSlot].type) inputSlots[conn.toSlot].type = conn.type
  }
  for (const conn of outgoing) {
    while (outputSlots.length <= conn.fromSlot) {
      outputSlots.push({
        name: conn.type || (conn.fromSlot === 0 ? '输出' : `输出 ${outputSlots.length + 1}`),
        type: conn.type,
        linked: true
      })
    }
    outputSlots[conn.fromSlot].linked = true
    if (conn.type && !outputSlots[conn.fromSlot].type) outputSlots[conn.fromSlot].type = conn.type
  }
  return { inputSlots, outputSlots }
}

function summarizeNodeParams(node: WorkflowNode): {
  summaryRows: FlowNodeSummaryRow[]
  noteText?: string
} {
  if (node.type === 'Note' || node.type === 'MarkdownNote') {
    const raw = typeof node.widgets[0] === 'string' ? node.widgets[0].trim() : ''
    return { summaryRows: [], noteText: raw ? raw.slice(0, 180) : undefined }
  }
  const summaryRows = parameterRows(node.inputs ?? node.widgets, node.type)
    .filter((row) => !row.group && row.copy)
    .slice(0, 3)
    .map((row) => ({
      label: row.label,
      value: row.text.replace(/\s+/g, ' ').trim().slice(0, 48)
    }))
  return { summaryRows }
}

export function estimateFlowNodeHeight(
  title: string,
  type: string,
  inputCount: number,
  outputCount: number,
  summaryCount: number,
  hasNote: boolean
): number {
  const headerHeight = title !== type ? 52 : 38
  const portRows = Math.max(inputCount, outputCount)
  const portsHeight = portRows > 0 ? portRows * 22 + 12 : 0
  const summaryHeight = summaryCount > 0 ? summaryCount * 20 + 16 : hasNote ? 60 : 0
  return Math.max(68, headerHeight + portsHeight + summaryHeight)
}

export function computeDagrePositions(
  nodes: Array<{ id: string; width: number; height: number }>,
  connections: readonly WorkflowConnection[]
): Map<string, { x: number; y: number }> {
  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({
    rankdir: 'LR',
    nodesep: 42,
    ranksep: 96,
    marginx: 32,
    marginy: 32
  })

  const nodeIds = new Set<string>()
  for (const node of nodes) {
    nodeIds.add(node.id)
    g.setNode(node.id, { width: node.width, height: node.height })
  }
  for (const conn of connections) {
    if (nodeIds.has(conn.from) && nodeIds.has(conn.to) && conn.from !== conn.to) {
      g.setEdge(conn.from, conn.to)
    }
  }

  dagre.layout(g)

  const positions = new Map<string, { x: number; y: number }>()
  for (const node of nodes) {
    const placed = g.node(node.id)
    if (placed && Number.isFinite(placed.x) && Number.isFinite(placed.y)) {
      positions.set(node.id, {
        x: Math.round(placed.x - node.width / 2),
        y: Math.round(placed.y - node.height / 2)
      })
    }
  }
  return positions
}

/** Converts a ComfyUI Workflow into Vue Flow nodes & edges with optional Dagre auto-layout. */
export function buildVueFlowElements(
  workflow: Workflow,
  options: BuildVueFlowOptions = {}
): BuiltVueFlowGraph {
  const maxNodes = options.maxNodes ?? 800
  const missingTypes = options.missingTypes ?? new Set<string>()
  const selectedId = options.selectedId || ''
  const executingNodeId = options.executingNodeId || ''
  const useAutoLayout = options.autoLayout ?? workflow.format === 'prompt'

  const truncated = workflow.nodes.length > maxNodes
  let visible: Workflow['nodes']
  if (!truncated) {
    visible = [...workflow.nodes]
  } else {
    // Preserve terminal output nodes (SaveImage / PreviewImage / etc.) alongside head nodes so outputs stay inspectable.
    const priority = workflow.nodes.filter(
      (n) =>
        n.id === selectedId || n.id === executingNodeId || /(save|preview|output)/i.test(n.type)
    )
    const chosen = new Map<string, Workflow['nodes'][number]>()
    for (const node of priority) chosen.set(node.id, node)
    for (const node of workflow.nodes) {
      if (chosen.size >= maxNodes) break
      if (!chosen.has(node.id)) chosen.set(node.id, node)
    }
    visible = workflow.nodes.filter((n) => chosen.has(n.id))
  }

  const visibleNodeIds = new Set(visible.map((n) => n.id))
  const allConnections = deriveConnections(workflow).filter(
    (c) => visibleNodeIds.has(c.from) && visibleNodeIds.has(c.to)
  )

  const incomingByNode = new Map<string, WorkflowConnection[]>()
  const outgoingByNode = new Map<string, WorkflowConnection[]>()
  for (const conn of allConnections) {
    const inc = incomingByNode.get(conn.to) ?? []
    inc.push(conn)
    incomingByNode.set(conn.to, inc)
    const out = outgoingByNode.get(conn.from) ?? []
    out.push(conn)
    outgoingByNode.set(conn.from, out)
  }

  const prepared = visible.map((node) => {
    const meta = classifyWorkflowNode(node.type)
    const { inputSlots, outputSlots } = normalizeSlots(
      node,
      incomingByNode.get(node.id) ?? [],
      outgoingByNode.get(node.id) ?? []
    )
    const { summaryRows, noteText } = summarizeNodeParams(node)
    const height = estimateFlowNodeHeight(
      node.title,
      node.type,
      inputSlots.length,
      outputSlots.length,
      summaryRows.length,
      Boolean(noteText)
    )
    const data: ComfyFlowNodeData = {
      id: node.id,
      title: node.title,
      type: node.type,
      category: meta.category,
      categoryLabel: meta.label,
      icon: meta.icon,
      accentColor: meta.color,
      missing: missingTypes.has(node.type),
      muted: node.mode === 2,
      bypassed: node.mode === 4,
      executing: executingNodeId === node.id,
      selected: selectedId === node.id,
      inputSlots,
      outputSlots,
      summaryRows,
      noteText,
      customColor: node.color
    }
    return { node, height, data }
  })

  const positions = useAutoLayout
    ? computeDagrePositions(
        prepared.map((item) => ({ id: item.node.id, width: FLOW_NODE_WIDTH, height: item.height })),
        allConnections
      )
    : null

  const flowNodes: Node[] = []

  // Render ComfyUI groups behind workflow nodes when preserving original UI coordinates.
  if (!useAutoLayout && workflow.groups?.length) {
    for (const group of workflow.groups) {
      flowNodes.push({
        id: group.id,
        type: 'comfy-group',
        position: { x: group.x, y: group.y },
        selectable: false,
        draggable: false,
        focusable: false,
        zIndex: -10,
        style: {
          width: `${Math.max(180, group.width)}px`,
          height: `${Math.max(120, group.height)}px`
        },
        data: { title: group.title, color: group.color } satisfies ComfyGroupNodeData
      })
    }
  }

  for (const item of prepared) {
    const pos = positions?.get(item.node.id) ?? { x: item.node.x, y: item.node.y }
    flowNodes.push({
      id: item.node.id,
      type: 'comfy-node',
      position: pos,
      zIndex: item.data.selected ? 20 : item.data.executing ? 15 : 1,
      data: item.data
    })
  }

  const flowEdges: Edge[] = allConnections.map((conn, idx) => {
    const isDirect = Boolean(selectedId && (conn.from === selectedId || conn.to === selectedId))
    const isExecuting = Boolean(
      executingNodeId && (conn.from === executingNodeId || conn.to === executingNodeId)
    )
    const baseColor = socketTypeColor(conn.type)
    const stroke = isDirect ? 'var(--kano-text-link)' : baseColor
    return {
      id: `${conn.id}-${idx}`,
      source: conn.from,
      sourceHandle: `out-${conn.fromSlot}`,
      target: conn.to,
      targetHandle: `in-${conn.toSlot}`,
      type: 'default',
      animated: isDirect || isExecuting,
      label: isDirect && conn.type ? conn.type : undefined,
      labelStyle: isDirect
        ? {
            fontSize: '10px',
            fontWeight: 500,
            fill: 'var(--kano-text-base)'
          }
        : undefined,
      labelBgStyle: isDirect
        ? {
            fill: 'var(--kano-surface-overlay)',
            fillOpacity: 0.92
          }
        : undefined,
      labelBgPadding: [5, 3] as [number, number],
      labelBgBorderRadius: 4,
      markerEnd: isDirect
        ? { type: MarkerType.ArrowClosed, color: 'var(--kano-text-link)', width: 14, height: 14 }
        : undefined,
      style: {
        stroke,
        strokeWidth: isDirect ? 2.5 : 1.75,
        opacity: selectedId && !isDirect ? 0.22 : 0.88
      },
      zIndex: isDirect ? 12 : 0
    }
  })

  return {
    nodes: flowNodes,
    edges: flowEdges,
    truncated,
    totalNodes: workflow.nodes.length,
    isAutoLayout: useAutoLayout,
    visibleNodeIds
  }
}
