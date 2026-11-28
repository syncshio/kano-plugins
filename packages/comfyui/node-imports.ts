const ansiColor = new RegExp(String.fromCharCode(27) + '\\[[0-9;]*m', 'g')
const importTime = /(?:^|\s)\d+(?:\.\d+)? seconds\s*(\(IMPORT FAILED\))?:\s*(.+)$/
const exception = /\b([\w.]+(?:Error|Exception)(?::.*)?)$/
const header = 'Import times for custom nodes:'

export function parseNodeImports(logs: readonly string[]) {
  const start = logs.lastIndexOf('[系统] 正在准备启动...')
  const reasons = new Map<string, string>()
  const records = new Map<string, { name: string; path: string; reason: string }>()
  let seen = false
  let inSummary = false
  let nearby = ''
  for (let i = Math.max(0, start); i < logs.length; i++) {
    for (const raw of logs[i].split(/\r?\n/)) {
      const line = raw
        .replace(ansiColor, '')
        .replace(/^\[[^\]]+\] (?:stdout|stderr): /, '')
        .trim()
      if (!line) continue
      if (line.endsWith(header)) {
        seen = inSummary = true
        records.clear()
        nearby = ''
        continue
      }
      const timing = line.match(importTime)
      if (timing && (inSummary || timing[1])) {
        const path = timing[2].replace(/\\/g, '/').replace(/\/$/, '')
        const name = path.split('/').pop() || path
        const reason = timing[1] ? reasons.get(path) || nearby || '日志未记录具体原因' : ''
        records.set(path, { name, path, reason })
        seen = true
        nearby = ''
        continue
      }
      // ComfyUI prints tracebacks during import, then sorts its timing table by duration.
      const failed = line.match(/Cannot import (.+?) module for custom nodes:\s*(.*)/)
      const skipped = line.match(/Skip (.+?) module for custom nodes due to (.+)/)
      const entrypoint = line.match(/Error while calling comfy_entrypoint in (.+?): (.+)/)
      const named = failed ?? skipped ?? entrypoint
      if (named) {
        const detail = named[2].trim()
        reasons.set(
          named[1].replace(/\\/g, '/'),
          nearby && nearby.includes(detail) ? nearby : detail
        )
      }
      nearby = line.match(exception)?.[1] ?? ''
      inSummary = false
    }
  }
  if (!seen) return null
  const items = [...records.values()]
  return {
    loaded: items.filter((item) => !item.reason).length,
    failures: items.filter((item) => item.reason)
  }
}
