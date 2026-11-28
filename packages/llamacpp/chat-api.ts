import type { ChatAttachment, ChatImage, Sampling, WireMessage } from './conversation'
const maxRequestBytes = 16 * 1024 * 1024
const maxTextAttachmentBytes = 512 * 1024
const TEXT_ATTACHMENT_EXTS = new Set([
  'md',
  'markdown',
  'txt',
  'log',
  'py',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'vue',
  'json',
  'yaml',
  'yml',
  'toml',
  'ini',
  'cfg',
  'conf',
  'env',
  'css',
  'scss',
  'html',
  'htm',
  'xml',
  'svg',
  'sql',
  'sh',
  'bash',
  'ps1',
  'bat',
  'go',
  'rs',
  'c',
  'cc',
  'cpp',
  'h',
  'hpp',
  'java',
  'kt',
  'swift',
  'rb',
  'php',
  'csv',
  'tsv',
  'dockerfile'
])
export function chatRequestBody(messages: WireMessage[], sampling: Sampling) {
  const body = JSON.stringify({
    messages,
    stream: true,
    cache_prompt: true,
    timings_per_token: true,
    ...sampling
  })
  if (new TextEncoder().encode(body).byteLength > maxRequestBytes)
    throw new Error('会话请求超过 16 MiB，请缩小图片或新建会话。')
  return body
}
export function firstApiKey(key: unknown): string | undefined {
  return (
    String(key ?? '')
      .split(',')[0]
      .trim() || undefined
  )
}
export function chatHeaders(key: unknown) {
  const token = firstApiKey(key)
  return token ? { Authorization: 'Bearer ' + token } : undefined
}
export function readServerProps(body: string) {
  const data = JSON.parse(body)
  const path = typeof data?.model_path === 'string' ? data.model_path : ''
  const name =
    (typeof data?.model_alias === 'string' ? data.model_alias : '') ||
    path.split(/[\\/]/).pop() ||
    ''
  const rawCtx = data?.default_generation_settings?.n_ctx
  const ctxSize =
    typeof rawCtx === 'number' && Number.isFinite(rawCtx) && rawCtx > 0
      ? Math.floor(rawCtx)
      : undefined
  return {
    model: name,
    vision:
      typeof data?.modalities?.vision === 'boolean'
        ? (data.modalities.vision as boolean)
        : undefined,
    ...(ctxSize !== undefined ? { ctxSize } : {})
  }
}
export function isTextAttachmentFile(file: File): boolean {
  if (file.type.startsWith('text/') || file.type === 'application/json') return true
  const ext = file.name.split('.').pop()?.toLowerCase() || ''
  return TEXT_ATTACHMENT_EXTS.has(ext)
}
export function readChatTextFile(file: File): Promise<ChatAttachment> {
  if (!isTextAttachmentFile(file)) {
    throw new Error('暂不支持此文件类型，请选择代码或纯文本文件')
  }
  if (!file.size || file.size > maxTextAttachmentBytes) {
    throw new Error('文本文件为空或超过 512 KiB 限制')
  }
  if (typeof file.text === 'function') {
    return file.text().then((content) => ({
      name: file.name || '附件.txt',
      content,
      size: file.size
    }))
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取文本文件失败'))
    reader.onload = () =>
      resolve({
        name: file.name || '附件.txt',
        content: String(reader.result ?? ''),
        size: file.size
      })
    reader.readAsText(file)
  })
}
export function readChatImage(file: File): Promise<ChatImage> {
  if (!['image/png', 'image/jpeg', 'image/bmp', 'image/gif'].includes(file.type))
    throw new Error('请选择 PNG、JPEG、BMP 或 GIF 图片')
  if (!file.size || Math.ceil(file.size / 3) * 4 >= maxRequestBytes)
    throw new Error('图片为空或超过请求大小限制')
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.onload = () => resolve({ name: file.name || '粘贴的图片', url: String(reader.result) })
    reader.readAsDataURL(file)
  })
}
