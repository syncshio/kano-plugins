import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseWorkflow } from './workflow'
import {
  checkWorkflowNodes,
  resolveWorkflowNodes,
  saveWorkflow,
  enableWorkflowExtension
} from './workflow-service'

const mocks = vi.hoisted(() => ({
  getJson: vi.fn(),
  scan: vi.fn(),
  postJson: vi.fn(),
  toggle: vi.fn()
}))
const api = {
  http: { getJson: mocks.getJson, postJson: mocks.postJson },
  extensions: { defaultScan: mocks.scan, toggle: mocks.toggle }
} as unknown as import('@syncshio/kano-plugin-sdk').PluginApi
vi.mock('@syncshio/kano-plugin-sdk/host', () => ({
  createLaunchCheck: vi.fn(),
  selectLaunchCapability: vi.fn(),
  resolvePath: (base: string, path: string) => (path.startsWith('/') ? path : `${base}/${path}`)
}))
const app = {
  id: 'remote',
  pluginId: 'comfyui',
  name: 'remote',
  path: '/app',
  params: { baseDirectory: '/data' },
  status: 'running' as const,
  webUrl: 'http://127.0.0.1:8188'
}
const flow = parseWorkflow({ nodes: [{ id: 1, type: 'CustomA' }] })

describe('workflow inspection against execution server', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('uses the raw remote application endpoint and the configured base directory', async () => {
    mocks.getJson.mockResolvedValueOnce({ KSampler: {} })
    const absent = await checkWorkflowNodes(api, app, flow)
    expect(mocks.getJson).toHaveBeenCalledWith('http://127.0.0.1:8188/object_info')
    mocks.getJson
      .mockResolvedValueOnce({ 'https://github.com/test/pack': [['CustomA'], {}] })
      .mockResolvedValueOnce({
        custom_nodes: [
          {
            title: 'pack',
            stars: 123,
            install_type: 'git-clone',
            files: ['https://github.com/test/pack']
          }
        ]
      })
    mocks.scan.mockResolvedValue([])
    const rows = await resolveWorkflowNodes(api, app, flow, absent)
    expect(rows[0].candidates[0]).toMatchObject({ name: 'pack', stars: 123 })
    expect(mocks.scan).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/data' }),
      expect.anything(),
      { strict: true }
    )
  })

  it('never classifies a stopped or unreachable application as missing every node', async () => {
    await expect(checkWorkflowNodes(api, { ...app, status: 'stopped' }, flow)).rejects.toThrow(
      '先启动'
    )
    expect(mocks.getJson).not.toHaveBeenCalled()
    mocks.getJson.mockRejectedValue(new Error('offline'))
    await expect(checkWorkflowNodes(api, app, flow)).rejects.toThrow('offline')
  })

  it('saves the original graph to the execution server without overwriting existing workflows', async () => {
    const source = {
      nodes: [{ id: 1, type: 'Note', other: 'custom' }],
      extra: { layout: [12, 40] }
    }
    const work = parseWorkflow({ workflow: source }, '../中文.png')
    mocks.postJson.mockResolvedValue({ status_code: 200 })
    const name = await saveWorkflow(api, app, work)
    expect(name).toMatch(/^workflows\/中文-[0-9a-f]{8}\.json$/)
    expect(mocks.postJson).toHaveBeenCalledWith(
      'http://127.0.0.1:8188/userdata/' + encodeURIComponent(name) + '?overwrite=false',
      source
    )
    mocks.postJson.mockResolvedValue({ status_code: 409, body: 'conflict' })
    await expect(saveWorkflow(api, app, work)).rejects.toThrow('409')
    await expect(saveWorkflow(api, { ...app, status: 'stopped' }, work)).rejects.toThrow('启动')
  })
  it('enables a scanned node in the configured base directory only when disabled', async () => {
    const installed = {
      id: 'pack',
      name: 'pack',
      path: '/data/custom_nodes/pack.disabled',
      relativePath: 'custom_nodes/pack.disabled',
      enabled: false,
      isGitRepo: true
    }
    await enableWorkflowExtension(api, app, installed)
    await enableWorkflowExtension(api, app, { ...installed, enabled: true })
    expect(mocks.toggle.mock.calls).toEqual([[app.id, 'pack', true]])
  })
})
