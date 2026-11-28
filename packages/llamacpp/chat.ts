import { computed, reactive, ref } from 'vue'
import type { PluginStorageApi } from '@syncshio/kano-plugin-sdk'
import {
  newConversation,
  readConversations,
  suggestedTitle,
  transcript,
  type Conversation,
  type ChatMessage
} from './conversation'
import { chatRequestBody } from './chat-api'
interface ChatDependencies {
  storage: PluginStorageApi
  isRunning(): boolean
  canSendImages?(): boolean
  stream(body: string, onData: (data: string) => void, signal: AbortSignal): Promise<void>
}
export function createChatSession(deps: ChatDependencies) {
  const first = newConversation()
  const conversations = ref<Conversation[]>([first])
  const activeId = ref(first.id)
  const active = computed(() => conversations.value.find((item) => item.id === activeId.value)!)
  const controllers = reactive(new Map<string, AbortController>())
  const state = reactive({
    conversations,
    active,
    activeId,
    get busy() {
      return controllers.has(activeId.value)
    },
    get messages() {
      return active.value.messages
    },
    get draft() {
      return active.value.draft
    },
    set draft(value: string) {
      active.value.draft = value
    },
    get systemPrompt() {
      return active.value.systemPrompt
    },
    set systemPrompt(value: string) {
      active.value.systemPrompt = value
    },
    loaded: false,
    error: '',
    storageError: ''
  })
  let saves = Promise.resolve()
  const persist = (): Promise<void> => {
    if (!state.loaded) return saves
    const snapshot = JSON.parse(
      JSON.stringify({ activeId: activeId.value, conversations: conversations.value })
    )
    saves = saves
      .then(() => deps.storage.set('conversation', snapshot))
      .then(() => {
        state.storageError = ''
      })
      .catch((error) => {
        state.storageError =
          '保存会话失败：' + String(error instanceof Error ? error.message : error)
      })
    return saves
  }
  async function load() {
    try {
      const saved = readConversations(await deps.storage.get('conversation'))
      conversations.value = saved.conversations
      activeId.value = saved.activeId
      state.loaded = true
      state.storageError = ''
    } catch (error) {
      state.storageError = '读取会话失败：' + String(error instanceof Error ? error.message : error)
    }
  }
  function select(id: string) {
    if (!state.loaded || !conversations.value.some((thread) => thread.id === id)) return
    activeId.value = id
    state.error = ''
    void persist()
  }
  function create() {
    if (!state.loaded) return
    const thread = newConversation()
    conversations.value.push(thread)
    select(thread.id)
  }
  function rename(title: string, id = activeId.value) {
    if (!state.loaded || !title.trim()) return
    const thread = conversations.value.find((item) => item.id === id)
    if (!thread) return
    thread.title = title.trim()
    void persist()
  }
  function togglePin(id = activeId.value) {
    if (!state.loaded) return
    const thread = conversations.value.find((item) => item.id === id)
    if (!thread) return
    if (thread.pinned) delete thread.pinned
    else thread.pinned = true
    void persist()
  }
  function remove(id: string) {
    if (!state.loaded || controllers.has(id)) return
    const at = conversations.value.findIndex((thread) => thread.id === id)
    if (at < 0) return
    conversations.value.splice(at, 1)
    if (!conversations.value.length) conversations.value.push(newConversation())
    if (activeId.value === id)
      activeId.value = conversations.value[Math.min(at, conversations.value.length - 1)].id
    state.error = ''
    void persist()
  }
  function runnable() {
    if (!state.loaded || state.busy) return false
    if (!deps.isRunning()) {
      state.error = '请先在启动页启动 llama.cpp，再发送消息'
      return false
    }
    return true
  }
  function prepare(thread: Conversation, messages: ChatMessage[]) {
    const request = transcript({ ...thread, messages })
    if (
      deps.canSendImages?.() === false &&
      request.some((message) => Array.isArray(message.content))
    ) {
      state.error = '此会话包含图片。请使用支持视觉输入的模型，或新建文本会话。'
      return null
    }
    try {
      return chatRequestBody(request, thread.sampling)
    } catch (error) {
      state.error = String(error instanceof Error ? error.message : error)
      return null
    }
  }
  async function generate(thread: Conversation, body: string) {
    state.error = ''
    const controller = new AbortController()
    const signal = controller.signal
    controllers.set(thread.id, controller)
    const message = reactive<ChatMessage>({
      id: crypto.randomUUID(),
      role: 'assistant',
      content: '',
      reasoning: '',
      status: 'streaming'
    })
    thread.messages.push(message)
    void persist()
    let finished = false
    let frame: number | undefined
    let content = ''
    let reasoning = ''
    let tokensPerSecond: number | undefined
    function flush() {
      frame = undefined
      if (content) message.content += content
      if (reasoning) message.reasoning += reasoning
      if (tokensPerSecond !== undefined) message.tokensPerSecond = tokensPerSecond
      content = ''
      reasoning = ''
      tokensPerSecond = undefined
    }
    try {
      await deps.stream(
        body,
        (data) => {
          if (signal.aborted) return
          if (data === '[DONE]') {
            finished = true
            return
          }
          const chunk = JSON.parse(data)
          if (chunk.error) throw new Error(chunk.error.message || String(chunk.error))
          const rate = chunk.timings?.predicted_per_second
          if (typeof rate === 'number' && Number.isFinite(rate) && rate > 0) tokensPerSecond = rate
          const choice = chunk.choices?.[0]
          if (typeof choice?.delta?.content === 'string') content += choice.delta.content
          if (typeof choice?.delta?.reasoning_content === 'string')
            reasoning += choice.delta.reasoning_content
          if (choice?.finish_reason) finished = true
          if (frame === undefined && (content || reasoning || tokensPerSecond !== undefined)) {
            if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(flush)
            else flush()
          }
        },
        signal
      )
      if (signal.aborted) message.status = 'stopped'
      else {
        if (!finished) throw new Error('回复连接提前结束，请重试')
        message.status = 'complete'
      }
    } catch (error) {
      message.status = signal.aborted ? 'stopped' : 'error'
      if (!signal.aborted) message.error = String(error instanceof Error ? error.message : error)
    } finally {
      if (frame !== undefined) cancelAnimationFrame(frame)
      flush()
      controllers.delete(thread.id)
      await persist()
    }
  }
  async function send() {
    const thread = active.value
    const hasAttachments = Boolean(thread.attachments?.length)
    if (!runnable() || (!thread.draft.trim() && !thread.images.length && !hasAttachments)) return
    const message: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      status: 'complete',
      content: thread.draft.trim(),
      ...(thread.images.length ? { images: [...thread.images] } : {}),
      ...(hasAttachments ? { attachments: [...thread.attachments!] } : {})
    }
    const request = prepare(thread, [...thread.messages, message])
    if (!request) return
    if (!thread.messages.length && thread.title === '新会话') thread.title = suggestedTitle(message)
    thread.messages.push(message)
    thread.draft = ''
    thread.images = []
    if (thread.attachments) thread.attachments = []
    await generate(thread, request)
  }
  async function retry() {
    const thread = active.value
    if (!runnable() || thread.messages.at(-1)?.role !== 'assistant') return
    const request = prepare(thread, thread.messages.slice(0, -1))
    if (!request) return
    thread.messages.pop()
    await generate(thread, request)
  }
  function stripForkMeta(message: ChatMessage): ChatMessage {
    const { siblingBranches: _b, branchIndex: _i, ...rest } = message
    return rest
  }
  function cloneTail(messages: ChatMessage[]): ChatMessage[] {
    return JSON.parse(JSON.stringify(messages))
  }
  async function edit(id: string, content: string) {
    const thread = active.value
    if (!runnable()) return
    const at = thread.messages.findIndex((item) => item.id === id && item.role === 'user')
    if (
      at < 0 ||
      (!content.trim() &&
        !thread.messages[at].images?.length &&
        !thread.messages[at].attachments?.length)
    )
      return
    const original = thread.messages[at]
    const baseUser = stripForkMeta(original)
    const updatedBase: ChatMessage = {
      ...baseUser,
      id: crypto.randomUUID(),
      content: content.trim()
    }
    const request = prepare(thread, [...thread.messages.slice(0, at), updatedBase])
    if (!request) return
    const oldTail = cloneTail([baseUser, ...thread.messages.slice(at + 1)])
    const branches = original.siblingBranches ? [...original.siblingBranches] : [oldTail]
    const prevIdx = original.branchIndex ?? 0
    branches[prevIdx] = oldTail
    const nextIdx = branches.length
    branches.push(cloneTail([updatedBase]))
    const forkedHead: ChatMessage = {
      ...updatedBase,
      siblingBranches: branches,
      branchIndex: nextIdx
    }
    thread.messages.splice(at, thread.messages.length - at, forkedHead)
    await generate(thread, request)
    // Sync the freshly generated tail into the active branch slot.
    const head = thread.messages[at]
    if (head?.id === forkedHead.id && head.siblingBranches) {
      head.siblingBranches[nextIdx] = cloneTail([
        stripForkMeta(head),
        ...thread.messages.slice(at + 1)
      ])
      void persist()
    }
  }
  function switchBranch(id: string, delta: -1 | 1) {
    const thread = active.value
    if (!state.loaded || state.busy) return
    const at = thread.messages.findIndex((item) => item.id === id)
    if (at < 0) return
    const head = thread.messages[at]
    const branches = head.siblingBranches
    if (!branches || branches.length < 2) return
    const curIdx = head.branchIndex ?? 0
    const nextIdx = curIdx + delta
    if (nextIdx < 0 || nextIdx >= branches.length) return
    branches[curIdx] = cloneTail([stripForkMeta(head), ...thread.messages.slice(at + 1)])
    const nextTail = cloneTail(branches[nextIdx])
    if (!nextTail.length) return
    const nextHead: ChatMessage = {
      ...nextTail[0],
      siblingBranches: branches,
      branchIndex: nextIdx
    }
    thread.messages.splice(at, thread.messages.length - at, nextHead, ...nextTail.slice(1))
    void persist()
  }
  async function clear(id = activeId.value) {
    if (controllers.has(id) || !state.loaded) return
    const thread = conversations.value.find((item) => item.id === id)
    if (!thread) return
    thread.messages = []
    if (id === activeId.value) state.error = ''
    await persist()
  }
  function stop() {
    controllers.get(activeId.value)?.abort()
  }
  function stopAll() {
    for (const controller of controllers.values()) controller.abort()
  }
  return {
    state,
    load,
    persist,
    send,
    retry,
    edit,
    switchBranch,
    clear,
    stop,
    stopAll,
    select,
    create,
    rename,
    togglePin,
    isGenerating: (id: string) => controllers.has(id),
    remove
  }
}
