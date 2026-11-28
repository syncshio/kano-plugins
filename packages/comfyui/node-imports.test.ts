import { describe, expect, it } from 'vitest'
import { parseNodeImports } from './node-imports'

describe('ComfyUI node import diagnostics', () => {
  it('matches out-of-order timing entries to their traceback and full path', () => {
    const logs = [
      '[12:00] stderr: Traceback (most recent call last):',
      "[12:00] stderr: ModuleNotFoundError: No module named 'cv2'",
      "[12:00] stderr: Cannot import C:\\Comfy UI\\custom_nodes\\pose module for custom nodes: No module named 'cv2'",
      '[12:01] stderr: ImportError: missing symbol',
      '[12:01] stderr: Cannot import C:\\Comfy UI\\custom_nodes\\sound module for custom nodes: missing symbol',
      '[12:01] stdout: Import times for custom nodes:\n 0.0 seconds: C:\\Comfy UI\\custom_nodes\\preview.py',
      '[12:01] stdout: 0.1 seconds (IMPORT FAILED): C:\\Comfy UI\\custom_nodes\\sound',
      '[12:01] stdout: 0.9 seconds (IMPORT FAILED): C:\\Comfy UI\\custom_nodes\\pose'
    ]
    expect(parseNodeImports(logs)).toEqual({
      loaded: 1,
      failures: [
        {
          name: 'sound',
          path: 'C:/Comfy UI/custom_nodes/sound',
          reason: 'ImportError: missing symbol'
        },
        {
          name: 'pose',
          path: 'C:/Comfy UI/custom_nodes/pose',
          reason: "ModuleNotFoundError: No module named 'cv2'"
        }
      ]
    })
  })

  it('only counts the latest start and ignores prestartup timings', () => {
    const previous = [
      'Import times for custom nodes:',
      '0.1 seconds (IMPORT FAILED): /custom_nodes/foo'
    ]
    const startup = [
      ...previous,
      '[系统] 正在准备启动...',
      'Prestartup times for custom nodes:',
      '0.1 seconds: /custom_nodes/foo'
    ]
    expect(parseNodeImports(startup)).toBeNull()
    expect(
      parseNodeImports([
        ...startup,
        'Import times for custom nodes:',
        '0.1 seconds: /custom_nodes/foo'
      ])
    ).toEqual({ loaded: 1, failures: [] })
  })

  it('reports a failure with no traceback and handles a timing row with an adjacent exception', () => {
    const result = parseNodeImports([
      'ModuleNotFoundError: missing lokr',
      '1.0 seconds (IMPORT FAILED): /nodes/a',
      '0.0 seconds (IMPORT FAILED): /nodes/b'
    ])
    expect(result?.failures.map((item) => item.reason)).toEqual([
      'ModuleNotFoundError: missing lokr',
      '日志未记录具体原因'
    ])
  })
})
