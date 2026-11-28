export interface ChatImage {
  name: string
  url: string
}
export interface ChatAttachment {
  name: string
  content: string
  size: number
}
export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  images?: ChatImage[]
  attachments?: ChatAttachment[]
  reasoning?: string
  status: 'complete' | 'streaming' | 'stopped' | 'error'
  error?: string
  tokensPerSecond?: number
  siblingBranches?: ChatMessage[][]
  branchIndex?: number
}
export interface Sampling {
  temperature?: number
  top_p?: number
  max_tokens?: number
}
export interface Conversation {
  id: string
  title: string
  messages: ChatMessage[]
  systemPrompt: string
  draft: string
  images: ChatImage[]
  attachments?: ChatAttachment[]
  pinned?: boolean
  sampling: Sampling
}
export type WireMessage = {
  role: string
  content:
    | string
    | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>
}

export function newConversation(): Conversation {
  return {
    id: crypto.randomUUID(),
    title: '新会话',
    messages: [],
    systemPrompt: '',
    draft: '',
    images: [],
    sampling: {}
  }
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
export function validSampling(value: unknown): value is Sampling {
  if (!object(value)) return false
  return Object.entries(value).every(
    ([key, n]) =>
      typeof n === 'number' &&
      Number.isFinite(n) &&
      ((key === 'temperature' && n >= 0) ||
        (key === 'top_p' && n >= 0 && n <= 1) ||
        (key === 'max_tokens' && Number.isInteger(n) && (n === -1 || n > 0)))
  )
}
function validImages(value: unknown): value is ChatImage[] {
  return (
    Array.isArray(value) &&
    value.every(
      (image) =>
        object(image) &&
        typeof image.name === 'string' &&
        typeof image.url === 'string' &&
        /^data:image\/(png|jpeg|bmp|gif);base64,[a-z\d+/]+={0,2}$/i.test(image.url)
    )
  )
}
function validAttachments(value: unknown): value is ChatAttachment[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        object(item) &&
        typeof item.name === 'string' &&
        typeof item.content === 'string' &&
        typeof item.size === 'number' &&
        Number.isFinite(item.size) &&
        item.size >= 0
    )
  )
}
function readMessage(message: unknown): ChatMessage {
  if (
    !object(message) ||
    typeof message.id !== 'string' ||
    !['user', 'assistant'].includes(String(message.role)) ||
    typeof message.content !== 'string' ||
    !['complete', 'stopped', 'streaming', 'error'].includes(String(message.status)) ||
    (message.images !== undefined && !validImages(message.images)) ||
    (message.attachments !== undefined && !validAttachments(message.attachments))
  )
    throw new Error('会话消息格式无效')
  const item = message as unknown as ChatMessage
  const siblingBranches = Array.isArray(item.siblingBranches)
    ? item.siblingBranches.map((branch) => (Array.isArray(branch) ? branch.map(readMessage) : []))
    : undefined
  return {
    ...item,
    ...(siblingBranches ? { siblingBranches } : {}),
    status: item.status === 'streaming' ? 'stopped' : item.status
  }
}
function readConversation(value: unknown, legacy: boolean): Conversation {
  if (
    !object(value) ||
    !Array.isArray(value.messages) ||
    typeof value.systemPrompt !== 'string' ||
    typeof value.draft !== 'string' ||
    (!legacy &&
      (typeof value.id !== 'string' ||
        !value.id ||
        typeof value.title !== 'string' ||
        !value.title.trim() ||
        !validSampling(value.sampling) ||
        !validImages(value.images) ||
        (value.attachments !== undefined && !validAttachments(value.attachments))))
  )
    throw new Error('会话数据格式无效')
  const messages: ChatMessage[] = value.messages.map(readMessage)
  return {
    ...newConversation(),
    ...(legacy
      ? {}
      : {
          id: value.id as string,
          title: value.title as string,
          images: value.images as ChatImage[],
          ...(Array.isArray(value.attachments) && value.attachments.length
            ? { attachments: value.attachments as ChatAttachment[] }
            : {}),
          ...(value.pinned === true ? { pinned: true } : {}),
          sampling: value.sampling as Sampling
        }),
    messages,
    draft: value.draft,
    systemPrompt: value.systemPrompt
  }
}

export function readConversations(raw: unknown) {
  if (raw == null || (object(raw) && !('conversations' in raw))) {
    const first = raw == null ? newConversation() : readConversation(raw, true)
    if (first.messages.length) first.title = suggestedTitle(first.messages[0])
    return { conversations: [first], activeId: first.id }
  }
  if (!object(raw) || !Array.isArray(raw.conversations) || !raw.conversations.length)
    throw new Error('会话列表格式无效')
  const conversations = raw.conversations.map((item) => readConversation(item, false))
  if (
    new Set(conversations.map((item) => item.id)).size !== conversations.length ||
    !conversations.some((item) => item.id === raw.activeId)
  )
    throw new Error('会话列表格式无效')
  return { conversations, activeId: raw.activeId as string }
}

export function suggestedTitle(message: ChatMessage) {
  return (
    message.content ||
    message.attachments?.[0]?.name ||
    message.images?.[0]?.name ||
    '新会话'
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48)
}
function formatAttachmentBlock(attachment: ChatAttachment): string {
  const ext = attachment.name.includes('.')
    ? attachment.name
        .split('.')
        .pop()!
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
    : ''
  return `[附件: ${attachment.name}]\n\`\`\`${ext}\n${attachment.content}\n\`\`\``
}
function combinedUserText(item: ChatMessage): string {
  const blocks = (item.attachments ?? []).map(formatAttachmentBlock)
  if (item.content) blocks.push(item.content)
  return blocks.join('\n\n')
}
export function estimateTokens(text: string): number {
  if (!text) return 0
  let cjk = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      cjk++
    }
  }
  const other = text.length - cjk
  return Math.ceil(cjk * 1.5 + other / 4)
}
export function estimateConversationTokens(thread: Conversation): number {
  let total = estimateTokens(thread.systemPrompt) + estimateTokens(thread.draft)
  for (const att of thread.attachments ?? []) total += estimateTokens(att.content) + 12
  for (const item of thread.messages) {
    total += estimateTokens(item.content) + 8
    for (const att of item.attachments ?? []) total += estimateTokens(att.content) + 12
    if (item.images?.length) total += item.images.length * 256
  }
  return total
}
export function transcript(thread: Conversation): WireMessage[] {
  const result: WireMessage[] = []
  if (thread.systemPrompt.trim())
    result.push({ role: 'system', content: thread.systemPrompt.trim() })
  for (const [index, item] of thread.messages.entries()) {
    if (item.role !== 'user') continue
    const reply = thread.messages[index + 1]
    if (reply && (reply.role !== 'assistant' || reply.status !== 'complete')) continue
    const text = combinedUserText(item)
    const content: WireMessage['content'] = item.images?.length
      ? [
          ...(text ? [{ type: 'text' as const, text }] : []),
          ...item.images.map((image) => ({
            type: 'image_url' as const,
            image_url: { url: image.url }
          }))
        ]
      : text
    result.push({ role: 'user', content })
    if (reply) result.push({ role: 'assistant', content: reply.content })
  }
  return result
}
export function markdownExport(thread: Conversation): string {
  const sections = ['# ' + thread.title]
  if (thread.systemPrompt) sections.push('## 系统提示词\n\n' + thread.systemPrompt)
  for (const item of thread.messages) {
    const parts = ['## ' + (item.role === 'user' ? '你' : '助手')]
    if (item.reasoning) parts.push('### 思考过程\n\n' + item.reasoning)
    for (const att of item.attachments ?? []) parts.push(formatAttachmentBlock(att))
    if (item.content) parts.push(item.content)
    for (const img of item.images ?? [])
      parts.push('![' + img.name.replace(/[[\]\\\r\n]/g, '') + '](' + img.url + ')')
    if (item.status === 'stopped') parts.push('（已停止生成）')
    if (item.error) parts.push('错误：' + item.error)
    sections.push(parts.join('\n\n'))
  }
  return sections.join('\n\n') + '\n'
}
