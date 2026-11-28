import type { PluginApi } from '@syncshio/kano-plugin-sdk'

type Http = PluginApi['http']

export interface RuntimeStatus {
  pending: number
  running: number
  devices: { name: string; allocated?: number; reserved?: number; used?: number; total: number }[]
}

export interface QueueEntry {
  number: number
  promptId: string
  nodeCount: number
  summary: string
  nodeNames: Record<string, string>
}

export interface QueueDetails {
  running: QueueEntry[]
  pending: QueueEntry[]
}

export interface ExecutionErrorSummary {
  promptId?: string
  nodeId?: string
  nodeType?: string
  message: string
}

export interface LiveExecutionState {
  connected: boolean
  promptId?: string
  nodeId?: string
  nodeLabel?: string
  step?: number
  maxSteps?: number
  previewUrl?: string
  lastError?: ExecutionErrorSummary
}

export interface DecodedPreviewFrame {
  mime: string
  dataUrl: string
  promptId?: string
  nodeId?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function bytes(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

export function parseRuntimeStatus(stats: unknown, queue: unknown): RuntimeStatus {
  if (
    !isRecord(queue) ||
    !Array.isArray(queue.queue_pending) ||
    !Array.isArray(queue.queue_running)
  )
    throw new Error('ComfyUI 队列数据格式异常')
  if (!isRecord(stats) || !Array.isArray(stats.devices)) throw new Error('ComfyUI 设备数据格式异常')
  const devices = stats.devices.flatMap((device: unknown) => {
    if (!isRecord(device) || ['cpu', 'mps'].includes(String(device.type))) return []
    const { torch_vram_total: reserved, torch_vram_free: available, vram_total: total } = device
    if (!bytes(total) || !total) return []
    const torch =
      bytes(reserved) && bytes(available)
        ? { allocated: Math.max(0, reserved - available), reserved }
        : undefined
    const used = bytes(device.vram_free) ? Math.max(0, total - device.vram_free) : undefined
    if (!torch && used === undefined) return []
    return [
      {
        name: String(device.name || device.type || 'GPU'),
        ...torch,
        ...(used === undefined ? {} : { used }),
        total
      }
    ]
  })
  return { pending: queue.queue_pending.length, running: queue.queue_running.length, devices }
}

function summarizePromptGraph(prompt: unknown): {
  nodeCount: number
  summary: string
  nodeNames: Record<string, string>
} {
  if (!isRecord(prompt)) return { nodeCount: 0, summary: '', nodeNames: {} }
  const nodeNames: Record<string, string> = {}
  let nodeCount = 0
  let promptSnippet = ''
  let fallbackModel = ''
  for (const [id, rawNode] of Object.entries(prompt)) {
    if (!isRecord(rawNode)) continue
    nodeCount++
    const classType = typeof rawNode.class_type === 'string' ? rawNode.class_type : ''
    const metaTitle =
      isRecord(rawNode._meta) && typeof rawNode._meta.title === 'string'
        ? rawNode._meta.title.trim()
        : ''
    if (metaTitle || classType) nodeNames[id] = metaTitle || classType
    const inputs = isRecord(rawNode.inputs) ? rawNode.inputs : undefined
    if (!inputs) continue
    if (!promptSnippet) {
      const candidate =
        typeof inputs.text === 'string'
          ? inputs.text
          : typeof inputs.prompt === 'string'
            ? inputs.prompt
            : ''
      const normalized = candidate.replace(/\s+/g, ' ').trim()
      if (normalized && !metaTitle.toLowerCase().includes('negative')) {
        promptSnippet = normalized.length > 96 ? normalized.slice(0, 96) + '…' : normalized
      }
    }
    if (!fallbackModel) {
      const model =
        typeof inputs.ckpt_name === 'string'
          ? inputs.ckpt_name
          : typeof inputs.unet_name === 'string'
            ? inputs.unet_name
            : ''
      if (model.trim()) fallbackModel = model.split(/[\\/]/).pop() || model
    }
  }
  return {
    nodeCount,
    summary: promptSnippet || fallbackModel,
    nodeNames
  }
}

function parseQueueEntry(item: unknown, fallbackIndex: number): QueueEntry | null {
  if (!Array.isArray(item) || item.length < 2) return null
  const num = typeof item[0] === 'number' && Number.isFinite(item[0]) ? item[0] : fallbackIndex + 1
  const promptId = typeof item[1] === 'string' ? item[1].trim() : ''
  if (!promptId) return null
  const { nodeCount, summary, nodeNames } = summarizePromptGraph(item[2])
  return { number: num, promptId, nodeCount, summary, nodeNames }
}

export function parseQueueDetails(queue: unknown): QueueDetails {
  if (
    !isRecord(queue) ||
    !Array.isArray(queue.queue_running) ||
    !Array.isArray(queue.queue_pending)
  ) {
    return { running: [], pending: [] }
  }
  const running = queue.queue_running
    .map((entry, idx) => parseQueueEntry(entry, idx))
    .filter((entry): entry is QueueEntry => entry !== null)
  const pending = queue.queue_pending
    .map((entry, idx) => parseQueueEntry(entry, idx))
    .filter((entry): entry is QueueEntry => entry !== null)
    .sort((a, b) => a.number - b.number)
  return { running, pending }
}

export async function readRuntimeStatus(http: Http, endpoint: string) {
  const [stats, queue] = await Promise.all([
    http.getJson(endpoint + '/system_stats'),
    http.getJson(endpoint + '/queue')
  ])
  return parseRuntimeStatus(stats, queue)
}

export async function readRuntimeSnapshot(
  http: Http,
  endpoint: string
): Promise<{
  status: RuntimeStatus
  queue: QueueDetails
}> {
  const [stats, queue] = await Promise.all([
    http.getJson(endpoint + '/system_stats'),
    http.getJson(endpoint + '/queue')
  ])
  return {
    status: parseRuntimeStatus(stats, queue),
    queue: parseQueueDetails(queue)
  }
}

export function hasQueuedWork(status?: RuntimeStatus) {
  return !!status && (status.running > 0 || status.pending > 0)
}

export type RuntimeCommand = 'interrupt' | 'free'
export async function sendRuntimeCommand(http: Http, endpoint: string, command: RuntimeCommand) {
  const payload = command === 'free' ? { unload_models: true, free_memory: true } : {}
  const response = await http.postJson(endpoint + '/' + command, payload)
  if (response.status_code < 200 || response.status_code >= 300)
    throw new Error('HTTP ' + response.status_code + ' ' + response.body.slice(0, 256))
}

export async function deleteQueueItems(http: Http, endpoint: string, promptIds: string[]) {
  const cleaned = promptIds.map((id) => id.trim()).filter(Boolean)
  if (!cleaned.length) return
  const response = await http.postJson(endpoint + '/queue', { delete: cleaned })
  if (response.status_code < 200 || response.status_code >= 300)
    throw new Error('HTTP ' + response.status_code + ' ' + response.body.slice(0, 256))
}

export async function clearPendingQueue(http: Http, endpoint: string) {
  const response = await http.postJson(endpoint + '/queue', { clear: true })
  if (response.status_code < 200 || response.status_code >= 300)
    throw new Error('HTTP ' + response.status_code + ' ' + response.body.slice(0, 256))
}

export function comfyWebSocketUrl(endpoint: string, clientId: string): string {
  const trimmed = endpoint.replace(/\/+$/, '')
  const wsBase = trimmed.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://')
  return `${wsBase}/ws?clientId=${encodeURIComponent(clientId)}`
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

function uint8ArrayToBase64(bytesData: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytesData.length; i += chunk) {
    binary += String.fromCharCode(...bytesData.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/** Decodes ComfyUI binary preview frames (PREVIEW_IMAGE = 1, PREVIEW_IMAGE_WITH_METADATA = 4). */
export function decodePreviewFrame(base64Data: string): DecodedPreviewFrame | null {
  if (!base64Data) return null
  let raw: Uint8Array
  try {
    raw = base64ToUint8Array(base64Data)
  } catch {
    return null
  }
  if (raw.byteLength < 8) return null
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  const eventType = view.getUint32(0, false)
  if (eventType === 1) {
    const format = view.getUint32(4, false)
    const mime = format === 2 ? 'image/png' : format === 1 ? 'image/jpeg' : ''
    if (!mime || raw.byteLength <= 8) return null
    const imageBytes = raw.subarray(8)
    return {
      mime,
      dataUrl: `data:${mime};base64,${uint8ArrayToBase64(imageBytes)}`
    }
  }
  if (eventType === 4) {
    const metadataLength = view.getUint32(4, false)
    const imageOffset = 8 + metadataLength
    if (metadataLength <= 0 || imageOffset >= raw.byteLength) return null
    let meta: Record<string, unknown> = {}
    try {
      const text = new TextDecoder().decode(raw.subarray(8, imageOffset))
      const parsed = JSON.parse(text)
      if (isRecord(parsed)) meta = parsed
    } catch {
      return null
    }
    const mime =
      meta.image_type === 'image/png' || meta.image_type === 'image/jpeg'
        ? meta.image_type
        : 'image/jpeg'
    const imageBytes = raw.subarray(imageOffset)
    return {
      mime,
      dataUrl: `data:${mime};base64,${uint8ArrayToBase64(imageBytes)}`,
      promptId: typeof meta.prompt_id === 'string' ? meta.prompt_id : undefined,
      nodeId: typeof meta.node_id === 'string' ? meta.node_id : undefined
    }
  }
  return null
}

export function applyComfyWebSocketMessage(
  current: LiveExecutionState,
  rawText: string,
  nodeNames?: Record<string, string>
): {
  state: LiveExecutionState
  refreshQueue: boolean
  executionError?: ExecutionErrorSummary
} {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch {
    return { state: current, refreshQueue: false }
  }
  if (!isRecord(parsed) || typeof parsed.type !== 'string') {
    return { state: current, refreshQueue: false }
  }
  const data = isRecord(parsed.data) ? parsed.data : {}
  const resolveNodeLabel = (nodeId?: string) =>
    nodeId ? nodeNames?.[nodeId] || `节点 #${nodeId}` : undefined

  switch (parsed.type) {
    case 'status':
      return { state: current, refreshQueue: true }
    case 'execution_start': {
      const promptId = typeof data.prompt_id === 'string' ? data.prompt_id : undefined
      return {
        state: {
          connected: current.connected,
          promptId,
          nodeId: undefined,
          nodeLabel: undefined,
          step: undefined,
          maxSteps: undefined,
          previewUrl: undefined,
          lastError: undefined
        },
        refreshQueue: true
      }
    }
    case 'executing': {
      const promptId = typeof data.prompt_id === 'string' ? data.prompt_id : current.promptId
      const node = data.node
      if (node === null || node === undefined) {
        return {
          state: {
            connected: current.connected,
            promptId: undefined,
            nodeId: undefined,
            nodeLabel: undefined,
            step: undefined,
            maxSteps: undefined,
            previewUrl: undefined,
            lastError: current.lastError
          },
          refreshQueue: true
        }
      }
      const nodeId = String(node)
      return {
        state: {
          ...current,
          promptId,
          nodeId,
          nodeLabel: resolveNodeLabel(nodeId),
          step: undefined,
          maxSteps: undefined
        },
        refreshQueue: false
      }
    }
    case 'progress': {
      const step =
        typeof data.value === 'number' && Number.isFinite(data.value) ? data.value : undefined
      const maxSteps =
        typeof data.max === 'number' && Number.isFinite(data.max) && data.max > 0
          ? data.max
          : undefined
      const nodeId =
        data.node !== undefined && data.node !== null ? String(data.node) : current.nodeId
      const promptId = typeof data.prompt_id === 'string' ? data.prompt_id : current.promptId
      return {
        state: {
          ...current,
          promptId,
          nodeId,
          nodeLabel: resolveNodeLabel(nodeId) ?? current.nodeLabel,
          step,
          maxSteps
        },
        refreshQueue: false
      }
    }
    case 'progress_state': {
      if (!isRecord(data.nodes)) return { state: current, refreshQueue: false }
      const promptId = typeof data.prompt_id === 'string' ? data.prompt_id : current.promptId
      const runningNode = Object.values(data.nodes).find(
        (entry) => isRecord(entry) && entry.state === 'running'
      )
      if (!isRecord(runningNode)) return { state: current, refreshQueue: false }
      const nodeId =
        runningNode.node_id !== undefined && runningNode.node_id !== null
          ? String(runningNode.node_id)
          : current.nodeId
      const step =
        typeof runningNode.value === 'number' && Number.isFinite(runningNode.value)
          ? runningNode.value
          : current.step
      const maxSteps =
        typeof runningNode.max === 'number' &&
        Number.isFinite(runningNode.max) &&
        runningNode.max > 0
          ? runningNode.max
          : current.maxSteps
      return {
        state: {
          ...current,
          promptId,
          nodeId,
          nodeLabel: resolveNodeLabel(nodeId) ?? current.nodeLabel,
          step,
          maxSteps
        },
        refreshQueue: false
      }
    }
    case 'execution_interrupted':
      return {
        state: {
          connected: current.connected,
          lastError: current.lastError
        },
        refreshQueue: true
      }
    case 'execution_error': {
      const message =
        typeof data.exception_message === 'string' && data.exception_message.trim()
          ? data.exception_message.trim()
          : typeof data.exception_type === 'string' && data.exception_type.trim()
            ? data.exception_type.trim()
            : '工作流执行失败'
      const errorSummary: ExecutionErrorSummary = {
        promptId: typeof data.prompt_id === 'string' ? data.prompt_id : undefined,
        nodeId:
          data.node_id !== undefined && data.node_id !== null ? String(data.node_id) : undefined,
        nodeType: typeof data.node_type === 'string' ? data.node_type : undefined,
        message
      }
      return {
        state: {
          connected: current.connected,
          lastError: errorSummary
        },
        refreshQueue: true,
        executionError: errorSummary
      }
    }
    default:
      return { state: current, refreshQueue: false }
  }
}

/** One monitor belongs to one process and endpoint. Pausing retires any in-flight observation. */
export function createRuntimeMonitor(
  read: () => Promise<RuntimeStatus>,
  updated: (status: RuntimeStatus) => void,
  failed: (error: unknown) => void,
  completed: () => void,
  intervalMs = 3000
) {
  let active = false
  let revision = 0
  let busy = false
  let timer: ReturnType<typeof setTimeout> | undefined
  async function poll(current: number) {
    try {
      const status = await read()
      if (current !== revision) return
      updated(status)
      const nextBusy = status.pending + status.running > 0
      const finished = busy && !nextBusy
      busy = nextBusy
      if (finished) completed()
    } catch (error) {
      if (current === revision) failed(error)
    } finally {
      if (current === revision) timer = setTimeout(() => void poll(current), intervalMs)
    }
  }
  return {
    setActive(value: boolean) {
      if (active === value) return
      active = value
      clearTimeout(timer)
      ++revision
      if (active) void poll(revision)
    },
    triggerNow() {
      if (!active) return
      clearTimeout(timer)
      ++revision
      void poll(revision)
    }
  }
}

export interface LiveExecutionMonitorOptions {
  http: Pick<Http, 'websocket'>
  endpoint: string
  getNodeNames: () => Record<string, string>
  onState: (state: LiveExecutionState) => void
  onQueueHint: () => void
  onExecutionError: (error: ExecutionErrorSummary) => void
}

/** Connects to ComfyUI's /ws over kano-go with bounded reconnect backoff while visible. */
export function createLiveExecutionMonitor(options: LiveExecutionMonitorOptions) {
  let active = false
  let revision = 0
  let controller: AbortController | undefined
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  let attempt = 0
  let state: LiveExecutionState = { connected: false }

  const publish = (next: LiveExecutionState) => {
    state = next
    options.onState(next)
  }

  const scheduleReconnect = (current: number) => {
    if (!active || current !== revision) return
    const delay = Math.min(15000, 2000 * 2 ** Math.min(attempt, 3))
    attempt++
    clearTimeout(reconnectTimer)
    reconnectTimer = setTimeout(() => {
      if (active && current === revision) connect(current)
    }, delay)
  }

  const connect = (current: number) => {
    if (!active || current !== revision || typeof options.http.websocket !== 'function') return
    controller?.abort()
    const nextController = new AbortController()
    controller = nextController
    const clientId = 'kano-' + crypto.randomUUID().slice(0, 8)
    const url = comfyWebSocketUrl(options.endpoint, clientId)
    void options.http
      .websocket(
        { url, binaryMinIntervalMs: 180 },
        {
          onOpen() {
            if (!active || current !== revision) return
            attempt = 0
            publish({ ...state, connected: true })
          },
          onText(text) {
            if (!active || current !== revision) return
            const result = applyComfyWebSocketMessage(state, text, options.getNodeNames())
            publish(result.state)
            if (result.executionError) options.onExecutionError(result.executionError)
            if (result.refreshQueue) options.onQueueHint()
          },
          onBinary(base64) {
            if (!active || current !== revision) return
            const decoded = decodePreviewFrame(base64)
            if (!decoded) return
            publish({ ...state, previewUrl: decoded.dataUrl })
          }
        },
        nextController.signal
      )
      .then(() => {
        if (!active || current !== revision) return
        publish({ ...state, connected: false })
        scheduleReconnect(current)
      })
      .catch(() => {
        if (!active || current !== revision) return
        publish({ ...state, connected: false })
        scheduleReconnect(current)
      })
  }

  return {
    setActive(value: boolean) {
      if (active === value) return
      active = value
      clearTimeout(reconnectTimer)
      controller?.abort()
      controller = undefined
      ++revision
      if (active) {
        attempt = 0
        connect(revision)
      } else {
        publish({ ...state, connected: false })
      }
    },
    clearError() {
      if (!state.lastError) return
      publish({ ...state, lastError: undefined })
    }
  }
}
