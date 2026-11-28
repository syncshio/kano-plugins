import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyComfyWebSocketMessage,
  clearPendingQueue,
  comfyWebSocketUrl,
  createLiveExecutionMonitor,
  createRuntimeMonitor,
  decodePreviewFrame,
  deleteQueueItems,
  hasQueuedWork,
  parseQueueDetails,
  parseRuntimeStatus,
  readRuntimeStatus,
  sendRuntimeCommand,
  type LiveExecutionState
} from './runtime-control'
import type { HttpWebSocketHandlers, PluginApi } from '@syncshio/kano-plugin-sdk'

const stats = {
  devices: [
    { type: 'cuda', name: 'GPU 0', vram_total: 32, torch_vram_total: 12, torch_vram_free: 4 },
    { type: 'cpu', vram_total: 512, torch_vram_total: 512, torch_vram_free: 128 },
    { type: 'cuda', name: 'GPU 1', vram_total: 24, torch_vram_total: 0, torch_vram_free: 0 }
  ]
}
const queue = { queue_running: [{}], queue_pending: [{}, {}] }
const busy = parseRuntimeStatus(stats, queue)
const idle = { ...busy, running: 0, pending: 0 }
afterEach(() => vi.useRealTimers())
describe('ComfyUI queue and VRAM', () => {
  it('uses PyTorch reserved minus reclaimable memory for active bytes, preserving empty GPUs', () => {
    expect(busy).toEqual({
      running: 1,
      pending: 2,
      devices: [
        { name: 'GPU 0', allocated: 8, reserved: 12, total: 32 },
        { name: 'GPU 1', allocated: 0, reserved: 0, total: 24 }
      ]
    })
    expect(() => parseRuntimeStatus(stats, {})).toThrow('队列')
    expect(() => parseRuntimeStatus({}, queue)).toThrow('设备')
  })
  it('sends reads and both actions through the execution HTTP client', async () => {
    const http = {
      getJson: vi.fn().mockResolvedValueOnce(stats).mockResolvedValueOnce(queue),
      postJson: vi.fn().mockResolvedValue({ status_code: 200, body: '' })
    }
    const client = http as unknown as PluginApi['http']
    const endpoint = 'https://[::1]:8188'
    await expect(readRuntimeStatus(client, endpoint)).resolves.toEqual(busy)
    expect(http.getJson.mock.calls).toEqual([[endpoint + '/system_stats'], [endpoint + '/queue']])
    await sendRuntimeCommand(client, endpoint, 'interrupt')
    await sendRuntimeCommand(client, endpoint, 'free')
    expect(http.postJson.mock.calls).toEqual([
      [endpoint + '/interrupt', {}],
      [endpoint + '/free', { unload_models: true, free_memory: true }]
    ])
    http.postJson.mockResolvedValue({ status_code: 500, body: 'offline' })
    await expect(sendRuntimeCommand(client, endpoint, 'free')).rejects.toThrow('500')
  })
  it('notifies once for observed busy to idle, suspends polling, and ignores failed reads', async () => {
    vi.useFakeTimers()
    const read = vi
      .fn()
      .mockResolvedValueOnce(idle)
      .mockResolvedValueOnce(busy)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(idle)
    const complete = vi.fn()
    const error = vi.fn()
    const monitor = createRuntimeMonitor(read, vi.fn(), error, complete)
    monitor.setActive(true)
    await vi.advanceTimersByTimeAsync(6000)
    expect(error).toHaveBeenCalledOnce()
    expect(complete).not.toHaveBeenCalled()
    monitor.setActive(false)
    await vi.advanceTimersByTimeAsync(6000)
    expect(read).toHaveBeenCalledTimes(3)
    monitor.setActive(true)
    await vi.advanceTimersByTimeAsync(6000)
    expect(complete).toHaveBeenCalledOnce()
    monitor.setActive(false)
  })
  it('ignores sampled results returned after leaving the page', async () => {
    vi.useFakeTimers()
    let done!: (value: typeof idle) => void
    const read = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          done = resolve
        })
    )
    const update = vi.fn()
    const monitor = createRuntimeMonitor(read, update, vi.fn(), vi.fn())
    monitor.setActive(true)
    monitor.setActive(false)
    done(busy)
    await vi.advanceTimersByTimeAsync(9000)
    expect(update).not.toHaveBeenCalled()
    expect(read).toHaveBeenCalledOnce()
  })
})

it('uses device-reported free memory when present and disables interrupt only for an empty queue', () => {
  const device = { type: 'cuda', name: 'GPU', vram_total: 100, vram_free: 40 }
  expect(parseRuntimeStatus({ devices: [device] }, queue).devices).toEqual([
    { name: 'GPU', used: 60, total: 100 }
  ])
  expect(hasQueuedWork({ ...idle, pending: 1 })).toBe(true)
  expect(hasQueuedWork({ ...idle, running: 1 })).toBe(true)
  expect(hasQueuedWork(idle)).toBe(false)
  expect(hasQueuedWork(undefined)).toBe(false)
})

function encodeBinary(bytes: number[]): string {
  return Buffer.from(bytes).toString('base64')
}

describe('ComfyUI live queue, WebSocket events, and preview decoding', () => {
  it('parses ComfyUI queue tuples, extracts positive prompt summaries, and calls queue delete/clear', async () => {
    const rawQueue = {
      queue_running: [
        [
          10,
          'pid-running',
          {
            '1': {
              class_type: 'CheckpointLoaderSimple',
              inputs: { ckpt_name: 'sdxl/base.safetensors' }
            },
            '2': {
              class_type: 'CLIPTextEncode',
              _meta: { title: 'Positive' },
              inputs: { text: 'a cyberpunk cat in neon rain' }
            },
            '3': { class_type: 'KSampler', _meta: { title: 'Main Sampler' }, inputs: {} }
          }
        ]
      ],
      queue_pending: [
        [
          12,
          'pid-second',
          { '1': { class_type: 'UNETLoader', inputs: { unet_name: 'flux.safetensors' } } }
        ],
        [
          11,
          'pid-first',
          { '1': { class_type: 'CLIPTextEncode', inputs: { text: 'mountain sunrise' } } }
        ]
      ]
    }
    const details = parseQueueDetails(rawQueue)
    expect(details.running).toEqual([
      {
        number: 10,
        promptId: 'pid-running',
        nodeCount: 3,
        summary: 'a cyberpunk cat in neon rain',
        nodeNames: {
          '1': 'CheckpointLoaderSimple',
          '2': 'Positive',
          '3': 'Main Sampler'
        }
      }
    ])
    expect(details.pending.map((item) => [item.number, item.promptId, item.summary])).toEqual([
      [11, 'pid-first', 'mountain sunrise'],
      [12, 'pid-second', 'flux.safetensors']
    ])

    const postJson = vi.fn().mockResolvedValue({ status_code: 200, body: '' })
    const http = { postJson } as unknown as PluginApi['http']
    await deleteQueueItems(http, 'http://127.0.0.1:8188', ['pid-first'])
    await clearPendingQueue(http, 'http://127.0.0.1:8188')
    expect(postJson.mock.calls).toEqual([
      ['http://127.0.0.1:8188/queue', { delete: ['pid-first'] }],
      ['http://127.0.0.1:8188/queue', { clear: true }]
    ])
  })

  it('builds ws/wss URLs and decodes both legacy and metadata binary preview frames', () => {
    expect(comfyWebSocketUrl('http://127.0.0.1:8188/', 'kano-1')).toBe(
      'ws://127.0.0.1:8188/ws?clientId=kano-1'
    )
    expect(comfyWebSocketUrl('https://[::1]:8188', 'kano 2')).toBe(
      'wss://[::1]:8188/ws?clientId=kano%202'
    )

    // Event 1 (PREVIEW_IMAGE), format 2 (PNG), payload [0x89, 0x50]
    const legacy = decodePreviewFrame(encodeBinary([0, 0, 0, 1, 0, 0, 0, 2, 0x89, 0x50]))
    expect(legacy).toEqual({
      mime: 'image/png',
      dataUrl: 'data:image/png;base64,' + encodeBinary([0x89, 0x50])
    })

    // Event 4 (PREVIEW_IMAGE_WITH_METADATA)
    const meta = Buffer.from(
      JSON.stringify({ image_type: 'image/jpeg', prompt_id: 'p1', node_id: '3' }),
      'utf8'
    )
    const header = Buffer.alloc(8)
    header.writeUInt32BE(4, 0)
    header.writeUInt32BE(meta.length, 4)
    const img = Buffer.from([0xff, 0xd8, 0xff])
    const withMeta = decodePreviewFrame(Buffer.concat([header, meta, img]).toString('base64'))
    expect(withMeta).toEqual({
      mime: 'image/jpeg',
      dataUrl: 'data:image/jpeg;base64,' + img.toString('base64'),
      promptId: 'p1',
      nodeId: '3'
    })

    expect(decodePreviewFrame('')).toBeNull()
    expect(decodePreviewFrame(encodeBinary([0, 0, 0, 9, 0, 0, 0, 1, 1]))).toBeNull()
  })

  it('tracks executing nodes, step progress, completion, and execution errors from WS JSON', () => {
    const labels = { '3': 'Main Sampler' }
    let state: LiveExecutionState = { connected: true }
    let res = applyComfyWebSocketMessage(
      state,
      JSON.stringify({ type: 'execution_start', data: { prompt_id: 'p1' } }),
      labels
    )
    expect(res.refreshQueue).toBe(true)
    state = res.state

    res = applyComfyWebSocketMessage(
      state,
      JSON.stringify({ type: 'executing', data: { prompt_id: 'p1', node: '3' } }),
      labels
    )
    expect(res.state.nodeLabel).toBe('Main Sampler')
    state = res.state

    res = applyComfyWebSocketMessage(
      state,
      JSON.stringify({ type: 'progress', data: { prompt_id: 'p1', node: '3', value: 7, max: 20 } }),
      labels
    )
    expect(res.state).toMatchObject({
      nodeId: '3',
      nodeLabel: 'Main Sampler',
      step: 7,
      maxSteps: 20
    })
    state = res.state

    res = applyComfyWebSocketMessage(
      state,
      JSON.stringify({
        type: 'execution_error',
        data: {
          prompt_id: 'p1',
          node_id: '3',
          node_type: 'KSampler',
          exception_message: 'CUDA OOM'
        }
      }),
      labels
    )
    expect(res.refreshQueue).toBe(true)
    expect(res.executionError).toEqual({
      promptId: 'p1',
      nodeId: '3',
      nodeType: 'KSampler',
      message: 'CUDA OOM'
    })
  })

  it('connects live WebSocket monitor, forwards events, and aborts cleanly on deactivate', async () => {
    vi.useFakeTimers()
    let capturedHandlers: HttpWebSocketHandlers | undefined
    let capturedSignal: AbortSignal | undefined
    const websocket = vi.fn(
      (_opts, handlers: HttpWebSocketHandlers, signal?: AbortSignal) =>
        new Promise<void>((_resolve, reject) => {
          capturedHandlers = handlers
          capturedSignal = signal
          signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })
    )
    const onState = vi.fn()
    const onQueueHint = vi.fn()
    const onExecutionError = vi.fn()
    const liveMonitor = createLiveExecutionMonitor({
      http: { websocket },
      endpoint: 'http://127.0.0.1:8188',
      getNodeNames: () => ({ '3': 'Sampler' }),
      onState,
      onQueueHint,
      onExecutionError
    })
    liveMonitor.setActive(true)
    expect(websocket).toHaveBeenCalledOnce()
    capturedHandlers?.onOpen?.()
    capturedHandlers?.onText?.(
      JSON.stringify({ type: 'progress', data: { node: '3', value: 4, max: 10 } })
    )
    capturedHandlers?.onBinary?.(encodeBinary([0, 0, 0, 1, 0, 0, 0, 1, 0xff, 0xd8]))
    expect(onState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        connected: true,
        nodeLabel: 'Sampler',
        step: 4,
        maxSteps: 10,
        previewUrl: expect.stringMatching(/^data:image\/jpeg;base64,/)
      })
    )
    liveMonitor.setActive(false)
    expect(capturedSignal?.aborted).toBe(true)
  })
})
