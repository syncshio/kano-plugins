import { describe, expect, it, vi } from 'vitest'
import type { ExtensionInfo, PluginApi } from '@syncshio/kano-plugin-sdk'
import { parseWorkflow } from './workflow'
import {
  buildWorkflowDependencyBundle,
  createWorkflowFolder,
  duplicateWorkflowFile,
  moveWorkflowMetaKey,
  normalizeTagsInput,
  renameWorkflowEntry,
  validateWorkflowEntryName
} from './workflow-library'

vi.mock('@syncshio/kano-plugin-sdk/host', () => ({
  resolvePath: (base: string, path: string) =>
    path.startsWith('/') ? path : base.replace(/\/+$/, '') + '/' + path
}))

describe('workflow library management helpers', () => {
  it('validates entry names and creates non-colliding folders', async () => {
    expect(validateWorkflowEntryName('  SDXL 常用  ')).toBe('SDXL 常用')
    for (const bad of ['', '..', '.hidden', 'a/b', 'bad:name', 'trailing.']) {
      expect(() => validateWorkflowEntryName(bad)).toThrow('无效')
    }
    const fs = {
      exists: vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
      mkdir: vi.fn().mockResolvedValue(undefined)
    }
    const api = { fs } as unknown as PluginApi
    await expect(createWorkflowFolder(api, '/wf', 'Portraits')).resolves.toBe('/wf/Portraits')
    expect(fs.mkdir).toHaveBeenCalledWith('/wf/Portraits')
    await expect(createWorkflowFolder(api, '/wf', 'Portraits')).rejects.toThrow('已存在')
  })

  it('renames workflow files preserving .json suffix and moves metadata keys for files and folders', async () => {
    const fs = {
      exists: vi.fn().mockResolvedValue(false),
      rename: vi.fn().mockResolvedValue(undefined)
    }
    const api = { fs } as unknown as PluginApi
    await expect(renameWorkflowEntry(api, '/wf', 'Old.json', 'NewName', false)).resolves.toEqual({
      name: 'NewName.json',
      path: '/wf/NewName.json'
    })
    expect(fs.rename).toHaveBeenCalledWith('/wf/Old.json', '/wf/NewName.json')

    const movedFile = moveWorkflowMetaKey(
      { 'Old.json': { favorite: true, tags: ['Flux'] } },
      'Old.json',
      'NewName.json',
      false
    )
    expect(movedFile).toEqual({ 'NewName.json': { favorite: true, tags: ['Flux'] } })

    const movedDir = moveWorkflowMetaKey(
      { 'DirA/Flow.json': { favorite: true }, 'Other.json': { note: 'keep' } },
      'DirA',
      'DirB',
      true
    )
    expect(movedDir).toEqual({
      'DirB/Flow.json': { favorite: true },
      'Other.json': { note: 'keep' }
    })
  })

  it('duplicates workflow files atomically via staging file', async () => {
    const fs = {
      stat: vi.fn().mockResolvedValue({ size: 100 }),
      readFile: vi.fn().mockResolvedValue('{"nodes":[]}'),
      exists: vi.fn().mockResolvedValue(false),
      writeFile: vi.fn().mockResolvedValue(undefined),
      rename: vi.fn().mockResolvedValue(undefined),
      trash: vi.fn().mockResolvedValue(undefined)
    }
    const api = { fs } as unknown as PluginApi
    await expect(duplicateWorkflowFile(api, '/wf', '/wf/Base.json', 'Base.json')).resolves.toBe(
      '/wf/Base-副本.json'
    )
    expect(fs.writeFile).toHaveBeenCalledOnce()
    expect(fs.rename).toHaveBeenCalledWith(expect.stringMatching(/\.tmp$/), '/wf/Base-副本.json')
  })

  it('normalizes tags and builds portable workflow dependency bundles', () => {
    expect(normalizeTagsInput('Flux, 人像，Flux\n高清')).toEqual(['Flux', '人像', '高清'])

    const wf = parseWorkflow(
      {
        nodes: [
          { id: 1, type: 'CheckpointLoaderSimple', widgets_values: ['flux.safetensors'] },
          { id: 2, type: 'KSampler' }
        ]
      },
      'Demo.json'
    )
    const installed: ExtensionInfo[] = [
      {
        id: 'mgr',
        name: 'ComfyUI-Manager',
        path: '/app/custom_nodes/ComfyUI-Manager',
        relativePath: 'custom_nodes/ComfyUI-Manager',
        isGitRepo: true,
        gitRemoteUrl: 'https://github.com/ltdrdata/ComfyUI-Manager.git',
        gitCommit: 'abcdef1234',
        enabled: true
      },
      {
        id: 'off',
        name: 'DisabledNode',
        path: '/app/custom_nodes/DisabledNode.disabled',
        relativePath: 'custom_nodes/DisabledNode.disabled',
        isGitRepo: false,
        enabled: false
      }
    ]
    const bundle = buildWorkflowDependencyBundle(wf, installed)
    expect(bundle.format).toBe('kano-comfyui-workflow-bundle')
    expect(bundle.nodeTypes).toEqual(['CheckpointLoaderSimple', 'KSampler'])
    expect(bundle.models).toEqual([
      { name: 'flux.safetensors', directory: 'checkpoints', url: undefined }
    ])
    expect(bundle.customNodes).toEqual([
      {
        name: 'ComfyUI-Manager',
        gitRemoteUrl: 'https://github.com/ltdrdata/ComfyUI-Manager.git',
        commit: 'abcdef1234',
        enabled: true
      }
    ])
  })
})
