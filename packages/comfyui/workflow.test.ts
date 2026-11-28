import { describe, expect, it, vi } from 'vitest'
import { deflateSync } from 'node:zlib'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import WorkflowGraph from './WorkflowGraph.vue'
import { parseWorkflow, readWorkflowFile } from './workflow'
import { findMissingNodes, installCandidates, resolveMissingNodes } from './workflow-nodes'
import type { ExtensionInfo, ExtensionMarketItem } from '@syncshio/kano-plugin-sdk'
vi.mock('@syncshio/kano-plugin-sdk/host', () => ({
  Button: { props: ['label'], template: '<button>{{label}}</button>' },
  KanoIcon: { props: ['name'], template: '<span />' }
}))

const workflow = () =>
  parseWorkflow({
    nodes: [
      { id: 1, type: 'KSampler', pos: [12, 24], widgets_values: [42, 'test'] },
      { id: 2, type: 'CustomA', properties: {} },
      { id: 3, type: 'CustomA' },
      { id: 4, type: 'CustomB' },
      { id: 5, type: 'Note' }
    ],
    links: [[1, 1, 0, 2, 0, 'IMAGE']]
  })
const pkg = (name: string): ExtensionMarketItem => ({
  id: name,
  name,
  description: '',
  gitUrl: `https://github.com/test/${name}`
})
const installed = (name: string, enabled = true): ExtensionInfo => ({
  id: name,
  name,
  path: `/app/custom_nodes/${name}`,
  relativePath: `custom_nodes/${name}`,
  isGitRepo: true,
  gitRemoteUrl: `${pkg(name).gitUrl}.git`,
  enabled
})

function chunk(type: string, data: Buffer) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  return Buffer.concat([length, Buffer.from(type), data, Buffer.alloc(4)])
}
function png(type: string, data: Buffer) {
  return new File(
    [
      new Uint8Array(
        Buffer.concat([
          Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
          chunk(type, data),
          chunk('IEND', Buffer.alloc(0))
        ])
      )
    ],
    'flow.png'
  )
}

describe('workflow file parsing', () => {
  it('retains workflow graph, titles, positions, widget values and API prompt links', () => {
    expect(workflow().nodes[0]).toMatchObject({
      id: '1',
      type: 'KSampler',
      x: 12,
      y: 24,
      widgets: [42, 'test']
    })
    expect(workflow().links).toEqual([{ from: '1', to: '2' }])
    const api = parseWorkflow({
      prompt: {
        '1': { class_type: 'Loader', inputs: { model: 'test.safetensors' } },
        '2': {
          class_type: 'KSampler',
          inputs: { model: ['1', 0], seed: 42 },
          _meta: { title: '采样' }
        }
      }
    })
    expect(api.format).toBe('prompt')
    expect(api.links).toEqual([{ from: '1', to: '2' }])
    expect(api.nodes[1]).toMatchObject({ title: '采样', widgets: [42] })
  })

  it('expands only used subgraphs and rejects recursive subgraphs and duplicate ids', () => {
    const value = {
      nodes: [{ id: 1, type: 'sub' }],
      definitions: {
        subgraphs: [
          { id: 'sub', nodes: [{ id: 1, type: 'CustomA' }] },
          { id: 'unused', nodes: [{ id: 1, type: 'NotUsed' }] }
        ]
      }
    }
    expect(parseWorkflow(value).nodes.map((node) => [node.id, node.type])).toEqual([
      ['1/1', 'CustomA']
    ])
    value.definitions.subgraphs[0].nodes[0].type = 'sub'
    expect(() => parseWorkflow(value)).toThrow('循环')
    expect(() =>
      parseWorkflow({
        nodes: [
          { id: 1, type: 'A' },
          { id: 1, type: 'B' }
        ]
      })
    ).toThrow('重复')
  })

  it('reads JSON with BOM and PNG tEXt, zTXt and compressed/uncompressed iTXt', async () => {
    const text = JSON.stringify({ nodes: [{ id: 1, type: '自定义节点' }] })
    expect((await readWorkflowFile(new File(['\uFEFF' + text], 'FLOW.JSON'))).nodes[0].type).toBe(
      '自定义节点'
    )
    const files = [
      png('tEXt', Buffer.concat([Buffer.from('workflow\0'), Buffer.from(text)])),
      png('zTXt', Buffer.concat([Buffer.from('workflow\0\0'), deflateSync(text)])),
      png('iTXt', Buffer.concat([Buffer.from('workflow\0\0\0\0\0'), Buffer.from(text)])),
      png('iTXt', Buffer.concat([Buffer.from('workflow\0\x01\0en\0Title\0'), deflateSync(text)]))
    ]
    for (const file of files)
      expect((await readWorkflowFile(file)).nodes[0].type).toBe('自定义节点')
    const prompt = png('tEXt', Buffer.from('prompt\0{"1":{"class_type":"SaveImage"}}'))
    expect((await readWorkflowFile(prompt)).format).toBe('prompt')
  })

  it('rejects ordinary JSON, empty graphs, malformed metadata and truncated PNGs', async () => {
    for (const value of [{ arbitrary: true }, { nodes: [] }, { nodes: [{}] }])
      expect(() => parseWorkflow(value)).toThrow()
    await expect(readWorkflowFile(new File(['{'], 'bad.json'))).rejects.toThrow('JSON')
    await expect(
      readWorkflowFile(png('tEXt', Buffer.from('description\0picture')))
    ).rejects.toThrow('没有')
    await expect(
      readWorkflowFile(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'broken.png'))
    ).rejects.toThrow('不完整')
    await expect(
      readWorkflowFile({ name: 'large.json', size: 33 * 1024 * 1024 } as File)
    ).rejects.toThrow('32 MiB')
  })
})

describe('missing workflow nodes', () => {
  it('retains full node labels and identifies checked missing types in each preview', async () => {
    const longName = '一个需要完整保留的很长的中文节点名称'.repeat(4)
    const flow = parseWorkflow({
      nodes: [
        { id: 1, type: 'CustomA', title: longName, pos: [-120, 60] },
        { id: 2, type: 'Present', pos: [2400, 560] }
      ]
    })
    const renderGraph = (missing: string[]) => h(WorkflowGraph, { workflow: flow, missing })
    const html = await renderToString(
      createSSRApp({ render: () => h('div', [renderGraph(['CustomA']), renderGraph([])]) })
    )
    expect(html).toContain(longName)
    expect(html).toContain('查看 一个需要完整保留')
    expect(html.match(/CustomA · 缺失节点/g)).toHaveLength(1)
    expect(html).not.toContain('Present · 缺失节点')
    expect(html.match(/data-node-id="1"/g)).toHaveLength(2)
    expect(html.match(/data-node-id="2"/g)).toHaveLength(2)
  })
  it('compares exact runtime class names, groups duplicates and ignores editor-only nodes', () => {
    expect(findMissingNodes(workflow(), { KSampler: {} })).toEqual([
      { type: 'CustomA', count: 2 },
      { type: 'CustomB', count: 1 }
    ])
    expect(() => findMissingNodes(workflow(), {})).toThrow('无效')
    expect(() => findMissingNodes(workflow(), { error: 'offline' })).toThrow('无效')
  })

  it('deduplicates packages and reports disabled or installed-but-unloaded packages without reinstalling', () => {
    const map = { [pkg('pack').gitUrl]: [['CustomA', 'CustomB'], {}] }
    const missing = findMissingNodes(workflow(), { KSampler: {} })
    const resolved = resolveMissingNodes(workflow(), missing, map, [pkg('pack')], [])
    expect(installCandidates(resolved)).toEqual([pkg('pack')])
    const disabled = resolveMissingNodes(
      workflow(),
      missing,
      map,
      [pkg('pack')],
      [installed('pack', false)]
    )
    expect(disabled[0].installed?.enabled).toBe(false)
    expect(installCandidates(disabled)).toEqual([])
  })

  it('requires a choice for ambiguous mappings and never installs a URL from workflow hints', () => {
    const map = { [pkg('a').gitUrl]: [['CustomA'], {}], [pkg('b').gitUrl]: [['CustomA'], {}] }
    const flow = workflow()
    flow.nodes[1].properties = { aux_id: 'https://evil.invalid/repo' }
    let resolved = resolveMissingNodes(
      flow,
      [{ type: 'CustomA', count: 2 }],
      map,
      [pkg('a'), pkg('b')],
      []
    )
    expect(installCandidates(resolved)).toEqual([])
    expect(installCandidates(resolved, { CustomA: pkg('b').gitUrl })).toEqual([pkg('b')])
    flow.nodes[1].properties = { cnr_id: 'a' }
    resolved = resolveMissingNodes(
      flow,
      [{ type: 'CustomA', count: 2 }],
      map,
      [pkg('a'), pkg('b')],
      []
    )
    expect(installCandidates(resolved)).toEqual([pkg('a')])
    flow.nodes[1].properties = { cnr_id: 'comfy-core' }
    expect(
      installCandidates(
        resolveMissingNodes(flow, [{ type: 'CustomA', count: 2 }], map, [pkg('a')], [])
      )
    ).toEqual([])
  })
})
