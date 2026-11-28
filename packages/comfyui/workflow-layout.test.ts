import { describe, expect, it } from 'vitest'
import { parseWorkflow } from './workflow'
import {
  buildVueFlowElements,
  classifyWorkflowNode,
  computeDagrePositions,
  socketTypeColor
} from './workflow-layout'

describe('ComfyUI Vue Flow layout & presentation builder', () => {
  it('classifies ComfyUI node categories and socket colors accurately', () => {
    expect(classifyWorkflowNode('CheckpointLoaderSimple').category).toBe('loader')
    expect(classifyWorkflowNode('CLIPTextEncode').category).toBe('prompt')
    expect(classifyWorkflowNode('KSampler').category).toBe('sampler')
    expect(classifyWorkflowNode('VAEDecode').category).toBe('latent')
    expect(classifyWorkflowNode('SaveImage').category).toBe('output')
    expect(classifyWorkflowNode('Note').category).toBe('utility')
    expect(socketTypeColor('MODEL')).toBe('#6366f1')
    expect(socketTypeColor('CONDITIONING')).toBe('#f97316')
    expect(socketTypeColor('UNKNOWN_TYPE')).toBe('var(--kano-text-description)')
  })

  it('builds Vue Flow nodes, ComfyUI groups, typed handles, and highlighted selected edges', () => {
    const wf = parseWorkflow({
      groups: [{ title: '采样区', bounding: [200, 0, 400, 320], color: '#3f789e' }],
      nodes: [
        {
          id: 1,
          type: 'CheckpointLoaderSimple',
          pos: [0, 0],
          outputs: [{ name: 'MODEL', type: 'MODEL', links: [10] }],
          widgets_values: ['sdxl.safetensors']
        },
        {
          id: 2,
          type: 'KSampler',
          pos: [300, 40],
          inputs: [{ name: 'model', type: 'MODEL', link: 10 }],
          outputs: [{ name: 'LATENT', type: 'LATENT', links: [11] }],
          widgets_values: [42, 'fixed', 20, 7]
        },
        {
          id: 3,
          type: 'CustomMissing',
          pos: [620, 40],
          mode: 2,
          inputs: [{ name: 'samples', type: 'LATENT', link: 11 }]
        }
      ],
      links: [
        [10, 1, 0, 2, 0, 'MODEL'],
        [11, 2, 0, 3, 0, 'LATENT']
      ]
    })

    const built = buildVueFlowElements(wf, {
      missingTypes: new Set(['CustomMissing']),
      selectedId: '2',
      autoLayout: false
    })

    expect(built.isAutoLayout).toBe(false)
    expect(built.nodes.some((n) => n.type === 'comfy-group' && n.data.title === '采样区')).toBe(
      true
    )

    const missingNode = built.nodes.find((n) => n.id === '3')!
    expect(missingNode.data.missing).toBe(true)
    expect(missingNode.data.muted).toBe(true)

    const modelEdge = built.edges.find((e) => e.source === '1' && e.target === '2')!
    expect(modelEdge.animated).toBe(true)
    expect(modelEdge.label).toBe('MODEL')
    expect(modelEdge.sourceHandle).toBe('out-0')
    expect(modelEdge.targetHandle).toBe('in-0')
    expect((modelEdge.style as Record<string, unknown>).stroke).toBe('var(--kano-text-link)')
    expect((modelEdge.style as Record<string, unknown>).opacity).toBe(0.88)

    // When node 1 is selected, edge 2->3 is indirect and should be dimmed.
    const focusedFirst = buildVueFlowElements(wf, {
      missingTypes: new Set(['CustomMissing']),
      selectedId: '1',
      autoLayout: false
    })
    const directFrom1 = focusedFirst.edges.find((e) => e.source === '1' && e.target === '2')!
    const indirect23 = focusedFirst.edges.find((e) => e.source === '2' && e.target === '3')!
    expect((directFrom1.style as Record<string, unknown>).opacity).toBe(0.88)
    expect((indirect23.style as Record<string, unknown>).opacity).toBe(0.22)
    expect(indirect23.animated).toBe(false)
  })

  it('automatically computes left-to-right Dagre coordinates for API prompt workflows', () => {
    const apiWf = parseWorkflow({
      prompt: {
        '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'a.safetensors' } },
        '2': { class_type: 'KSampler', inputs: { model: ['1', 0], seed: 1 } },
        '3': { class_type: 'SaveImage', inputs: { images: ['2', 0] } }
      }
    })
    const built = buildVueFlowElements(apiWf)
    expect(built.isAutoLayout).toBe(true)
    const pos1 = built.nodes.find((n) => n.id === '1')!.position
    const pos2 = built.nodes.find((n) => n.id === '2')!.position
    const pos3 = built.nodes.find((n) => n.id === '3')!.position
    expect(pos1.x).toBeLessThan(pos2.x)
    expect(pos2.x).toBeLessThan(pos3.x)

    const directPositions = computeDagrePositions(
      [
        { id: 'a', width: 200, height: 100 },
        { id: 'b', width: 200, height: 100 }
      ],
      [{ id: 'e1', from: 'a', fromSlot: 0, to: 'b', toSlot: 0 }]
    )
    expect(directPositions.get('a')!.x).toBeLessThan(directPositions.get('b')!.x)
  })
})
