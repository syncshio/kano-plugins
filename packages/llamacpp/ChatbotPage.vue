<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import {
  Button,
  CopyButton,
  ConfirmDialog,
  ActionMenu,
  Disclosure,
  FormField,
  InputNumber,
  EmptyState,
  InputText,
  Select,
  Textarea,
  InfoTooltip
} from '@syncshio/kano-plugin-sdk/host'

import ChatSidePanel from './ChatSidePanel.vue'
import ChatMarkdown from './ChatMarkdown'
import { createChatSession } from './chat'
import {
  chatHeaders,
  isTextAttachmentFile,
  readChatImage,
  readChatTextFile,
  readServerProps
} from './chat-api'
import {
  estimateConversationTokens,
  markdownExport,
  validSampling,
  type ChatMessage,
  type Sampling,
  type Conversation
} from './conversation'
import { serverUrl } from './launch'
const props = defineProps<{ app: AppInstance; api: PluginApi }>()
const id = useId()
const workspace = ref<HTMLElement>()
const narrow = ref(false)
const midWidth = ref(false)
const desktopSessions = ref(true)
const desktopSettings = ref(false)
const drawer = ref<'left' | 'right' | null>(null)
const showSessions = computed({
  get: () => (narrow.value ? drawer.value === 'left' : desktopSessions.value),
  set: (open) => {
    if (narrow.value) drawer.value = open ? 'left' : null
    else {
      desktopSessions.value = open
      if (open && midWidth.value) desktopSettings.value = false
    }
  }
})
const showSettings = computed({
  get: () => (narrow.value ? drawer.value === 'right' : desktopSettings.value),
  set: (open) => {
    if (narrow.value) drawer.value = open ? 'right' : null
    else {
      desktopSettings.value = open
      if (open && midWidth.value) desktopSessions.value = false
    }
  }
})
function syncLayoutWidth(width: number) {
  if (!width) return
  const compact = width < 920
  const medium = !compact && width < 1140
  if (narrow.value !== compact) drawer.value = null
  narrow.value = compact
  midWidth.value = medium
  if (medium && desktopSessions.value && desktopSettings.value) desktopSettings.value = false
}
let observer: ResizeObserver | undefined
const pendingAction = ref<{ kind: 'clear' | 'delete'; thread: Conversation }>()
const renaming = ref('')
const vFocus = { mounted: (el: HTMLElement) => el.focus?.() }
const editId = ref('')
const editText = ref('')
const title = ref('')
const log = ref<HTMLElement>()
const follow = ref(true)
const picker = ref<HTMLInputElement>()
const composer = ref<HTMLTextAreaElement>()
const starting = ref(false)
const switchingModel = ref(false)
const model = ref('')
const vision = ref<boolean>()
const serverCtxSize = ref<number>()
const modelError = ref('')
const sessionQuery = ref('')
const draggingFile = ref(false)
const availableModels = ref<Array<{ label: string; value: string }>>([])
const toast = props.api.ui.toast
const endpoint = computed(() =>
  (props.app.webUrl || serverUrl(props.app.params)).replace(/\/$/, '')
)
const headers = computed(() => chatHeaders(props.app.params.apiKey))
const canAttach = computed(
  () => !!String(props.app.params.mmproj || '').trim() && vision.value !== false
)
const session = createChatSession({
  canSendImages: () => canAttach.value,
  storage: props.api.storage.namespace(props.app.id),
  isRunning: () => props.app.status === 'running',
  stream: (body, onData, signal) =>
    props.api.http.stream(
      { url: endpoint.value + '/v1/chat/completions', body, headers: headers.value },
      onData,
      signal
    )
})
const { state } = session
const disposal = props.api.onDispose(session.stopAll)
const reading = ref(false)
const activeAttachments = computed(() => state.active.attachments ?? [])
const canSend = computed(
  () =>
    state.loaded &&
    !state.busy &&
    !reading.value &&
    props.app.status === 'running' &&
    (!!state.draft.trim() || !!state.active.images.length || !!activeAttachments.value.length) &&
    (!state.active.images.length || canAttach.value)
)
const sortedFilteredConversations = computed(() => {
  const q = sessionQuery.value.trim().toLowerCase()
  return [...state.conversations]
    .filter((item) => {
      if (!q) return true
      return (
        item.title.toLowerCase().includes(q) ||
        item.messages.some((m) => m.content.toLowerCase().includes(q))
      )
    })
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
})
const contextLimit = computed(() => {
  if (serverCtxSize.value && serverCtxSize.value > 0) return serverCtxSize.value
  const configured = Number(props.app.params.ctxSize)
  if (Number.isFinite(configured) && configured > 0) return Math.floor(configured)
  return 4096
})
const estimatedTokens = computed(() => estimateConversationTokens(state.active))
const contextRatio = computed(() =>
  contextLimit.value > 0 ? Math.min(1, estimatedTokens.value / contextLimit.value) : 0
)
const contextPercent = computed(() => Math.round(contextRatio.value * 100))
const currentModelPath = computed(() => String(props.app.params.model || ''))
function formatCompactTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}
function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  return `${(bytes / 1024).toFixed(1)} KB`
}
async function loadAvailableModels() {
  if (typeof props.api.models?.list !== 'function') return
  try {
    const list = await props.api.models.list(props.app.id)
    availableModels.value = list
      .filter((item) => item.file_name.toLowerCase().endsWith('.gguf'))
      .map((item) => ({
        label: item.name || item.file_name,
        value: item.full_path
      }))
  } catch {
    // Model list is optional in restricted environments.
  }
}
async function switchModel(targetPath: string) {
  if (!targetPath || targetPath === currentModelPath.value || switchingModel.value) return
  if (typeof props.api.apps?.setParam !== 'function') return
  switchingModel.value = true
  try {
    await props.api.apps.setParam(props.app.id, 'modelSource', 'local')
    await props.api.apps.setParam(props.app.id, 'model', targetPath)
    if (props.app.status === 'running' && typeof props.api.apps.restart === 'function') {
      toast.info('正在切换模型并重启 llama.cpp…')
      await props.api.apps.restart(props.app.id)
    } else {
      toast.success('已切换启动模型', '点击启动应用即可加载新模型')
    }
  } catch (error) {
    toast.exception('切换模型失败', error)
  } finally {
    switchingModel.value = false
  }
}
const lastMessage = computed(() => state.messages.at(-1))
const modelName = computed(() => {
  if (model.value) return model.value
  const { modelSource, model: localModel, hfFile, hfRepo } = props.app.params
  const file = modelSource === 'huggingface' ? hfFile : localModel
  return (
    String(file || '')
      .split(/[\\/]/)
      .pop() ||
    (modelSource === 'huggingface' && hfRepo) ||
    'llama.cpp'
  )
})
const mayStart = computed(() => props.app.status === 'stopped' || props.app.status === 'error')
const emptyTitle = computed(() => {
  if (props.app.status === 'running') return '与 ' + modelName.value + ' 对话'
  if (props.app.status === 'starting' || starting.value) return '正在启动 ' + modelName.value
  if (props.app.status === 'stopping') return '正在停止 ' + modelName.value
  return modelName.value + ' 尚未运行'
})
async function launch() {
  if (starting.value || !mayStart.value) return
  starting.value = true
  try {
    await props.api.apps.start(props.app.id)
  } catch (error) {
    toast.exception('启动应用失败', error)
  } finally {
    starting.value = false
  }
}
function beginPrompt(prompt: string) {
  state.draft = prompt
  composer.value?.focus()
}
const samplingFields = [
  { key: 'temperature', label: '温度', min: 0, step: 0.1, max: undefined },
  { key: 'top_p', label: 'Top P', min: 0, max: 1, step: 0.01 },
  { key: 'max_tokens', label: '回复 token 上限', min: -1, step: 1, max: undefined }
] as const
const form = ref(settingsValues())
const formError = ref('')
const typingNumber = ref(false)
const samplingDrafts = new Map<string, ReturnType<typeof settingsValues>>()
function settingsValues(thread = state.active) {
  const sample = thread.sampling
  return {
    system: thread.systemPrompt,
    temperature: sample.temperature ?? null,
    top_p: sample.top_p ?? null,
    max_tokens: sample.max_tokens ?? null
  }
}
const settingsDirty = computed(
  () => typingNumber.value || JSON.stringify(form.value) !== JSON.stringify(settingsValues())
)
function applySettings() {
  const sample: Sampling = {}
  for (const field of samplingFields) {
    const raw = form.value[field.key]
    if (raw !== null) sample[field.key] = raw
  }
  if (!validSampling(sample)) {
    formError.value = '请检查采样值。回复 token 上限可填 -1 或正整数。'
    return
  }
  state.active.sampling = sample
  state.systemPrompt = form.value.system
  formError.value = ''
  typingNumber.value = false
  void session.persist()
  if (narrow.value) showSettings.value = false
}
let generation = 0
async function loadModel() {
  const request = ++generation
  model.value = ''
  vision.value = undefined
  serverCtxSize.value = undefined
  modelError.value = ''
  if (props.app.status !== 'running') return
  try {
    const result = await props.api.http.get(endpoint.value + '/props', {
      headers: headers.value,
      timeout: 5
    })
    if (result.status_code !== 200) throw new Error('HTTP ' + result.status_code)
    const metadata = readServerProps(result.body)
    if (request === generation) {
      model.value = metadata.model
      vision.value = metadata.vision
      if ('ctxSize' in metadata && typeof metadata.ctxSize === 'number') {
        serverCtxSize.value = metadata.ctxSize
      }
    }
  } catch (error) {
    if (request === generation)
      modelError.value =
        '读取模型信息失败：' + String(error instanceof Error ? error.message : error)
  }
}
watch(
  [endpoint, headers, () => props.app.status],
  () => {
    if (props.app.status !== 'running') session.stopAll()
    void loadModel()
  },
  { immediate: true }
)
onMounted(() => {
  void session.load()
  void loadAvailableModels()
  if (!workspace.value) return
  syncLayoutWidth(workspace.value.clientWidth)
  if (typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(([entry]) => {
    if (entry) syncLayoutWidth(entry.contentRect.width)
  })
  observer.observe(workspace.value)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  generation++
  session.stopAll()
  disposal.dispose()
  void session.persist()
})
watch(
  () => state.activeId,
  (currentId, previousId) => {
    editId.value = ''
    const previous = state.conversations.find((thread) => thread.id === previousId)
    if (previous && JSON.stringify(form.value) !== JSON.stringify(settingsValues(previous)))
      samplingDrafts.set(previousId, form.value)
    form.value = samplingDrafts.get(currentId) ?? settingsValues()
    samplingDrafts.delete(currentId)
    typingNumber.value = false
    formError.value = ''
    follow.value = true
  }
)
watch(
  [
    () => state.activeId,
    () => state.messages.length,
    () => lastMessage.value?.content.length,
    () => lastMessage.value?.reasoning?.length,
    () => state.busy
  ],
  () => {
    if (follow.value) scrollToBottom()
  },
  { flush: 'post' }
)
function scrollToBottom() {
  follow.value = true
  if (log.value) log.value.scrollTop = log.value.scrollHeight
}
function scroll() {
  if (log.value)
    follow.value = log.value.scrollHeight - log.value.scrollTop - log.value.clientHeight < 80
}
function send() {
  if (canSend.value) {
    follow.value = true
    void session.send()
  }
}
function keydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault()
    send()
  }
}
async function openLink(url: string) {
  try {
    await props.api.shell.openExternal(url)
  } catch (error) {
    toast.exception('打开链接失败', error)
  }
}
function edit(message: ChatMessage) {
  editId.value = message.id
  editText.value = message.content
}
function resend() {
  const messageId = editId.value
  editId.value = ''
  follow.value = true
  void session.edit(messageId, editText.value)
}
function openSession(id?: string) {
  if (id) session.select(id)
  else session.create()
  if (narrow.value) showSessions.value = false
}
function rowMenu(thread: Conversation) {
  const generating = session.isGenerating(thread.id)
  return [
    {
      id: 'pin',
      label: thread.pinned ? '取消置顶' : '置顶会话',
      icon: thread.pinned ? 'i-lucide-pin-off' : 'i-lucide-pin'
    },
    { id: 'rename', label: '重命名', icon: 'i-lucide-pencil' },
    { id: 'export', label: '导出 Markdown', icon: 'i-lucide-download' },
    {
      id: 'clear',
      label: '清空会话',
      icon: 'i-lucide-eraser',
      disabled: generating || !thread.messages.length
    },
    {
      id: 'delete',
      label: '删除会话',
      icon: 'i-lucide-trash-2',
      danger: true,
      disabled: generating
    }
  ]
}
function actOnThread(thread: Conversation, action: string) {
  if (action === 'pin') {
    session.togglePin(thread.id)
  } else if (action === 'rename') {
    renaming.value = thread.id
    title.value = thread.title
  } else if (action === 'export') {
    const name = thread.title.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').trim()
    props.api.ui.downloadTextFile(
      (name || '会话') + '.md',
      markdownExport(thread),
      'text/markdown;charset=utf-8'
    )
  } else if (action === 'clear' || action === 'delete') {
    pendingAction.value = { kind: action, thread }
  }
}
function commitName() {
  if (!title.value.trim() || !renaming.value) return
  session.rename(title.value, renaming.value)
  renaming.value = ''
}
function confirmAction() {
  const action = pendingAction.value
  if (!action) return
  if (action.kind === 'delete') {
    samplingDrafts.delete(action.thread.id)
    session.remove(action.thread.id)
  } else void session.clear(action.thread.id)
  pendingAction.value = undefined
}
async function attachFiles(files: File[]) {
  if (!state.loaded || !files.length || reading.value) return
  const target = state.active
  const imageFiles: File[] = []
  const textFiles: File[] = []
  for (const file of files) {
    if (file.type.startsWith('image/')) {
      imageFiles.push(file)
    } else if (isTextAttachmentFile(file)) {
      textFiles.push(file)
    } else {
      state.error = `暂不支持文件类型：${file.name}`
      return
    }
  }
  if (imageFiles.length && !canAttach.value) {
    state.error = '当前模型未启用视觉输入，无法附加图片'
    return
  }
  reading.value = true
  state.error = ''
  try {
    const [images, attachments] = await Promise.all([
      Promise.all(imageFiles.map(readChatImage)),
      Promise.all(textFiles.map(readChatTextFile))
    ])
    if (!state.conversations.some((item) => item.id === target.id)) return
    if (images.length) target.images.push(...images)
    if (attachments.length) {
      target.attachments ??= []
      target.attachments.push(...attachments)
    }
    await session.persist()
  } catch (error) {
    state.error = String(error instanceof Error ? error.message : error)
  } finally {
    reading.value = false
  }
}
function choose(event: Event) {
  const input = event.target as HTMLInputElement
  void attachFiles(Array.from(input.files ?? []))
  input.value = ''
}
function paste(event: ClipboardEvent) {
  const files = Array.from(event.clipboardData?.items ?? [])
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter((file): file is File => !!file)
    .filter(
      (file) => (canAttach.value && file.type.startsWith('image/')) || isTextAttachmentFile(file)
    )
  if (files.length) {
    event.preventDefault()
    void attachFiles(files)
  }
}
function handleDragOver(event: DragEvent) {
  if (!state.loaded) return
  if (event.dataTransfer?.types?.includes('Files')) {
    event.preventDefault()
    draggingFile.value = true
  }
}
function handleDragLeave(event: DragEvent) {
  if (event.currentTarget === event.target) draggingFile.value = false
}
function handleDrop(event: DragEvent) {
  draggingFile.value = false
  if (!state.loaded) return
  const files = Array.from(event.dataTransfer?.files ?? [])
  if (!files.length) return
  event.preventDefault()
  void attachFiles(files)
}
function removeImage(index: number) {
  state.active.images.splice(index, 1)
  void session.persist()
}
function removeAttachment(index: number) {
  state.active.attachments?.splice(index, 1)
  void session.persist()
}
</script>

<template>
  <div ref="workspace" class="flex h-full min-h-0 min-w-0">
    <ChatSidePanel v-model:visible="showSessions" :narrow="narrow" title="会话" position="left">
      <div class="flex flex-col gap-3">
        <Button
          label="新对话"
          icon="i-lucide-plus"
          :disabled="!state.loaded"
          @click="openSession()"
        />
        <InputText
          v-if="state.conversations.length > 1"
          v-model="sessionQuery"
          aria-label="搜索会话"
          placeholder="搜索会话标题或内容…"
          class="h-[var(--kano-control-sm)] w-full text-xs"
        />
        <ul aria-label="会话列表" class="flex flex-col gap-1">
          <li
            v-for="item in sortedFilteredConversations"
            :key="item.id"
            class="group relative flex min-w-0 items-center gap-1"
          >
            <form
              v-if="renaming === item.id"
              class="flex w-full items-center gap-1"
              @submit.prevent="commitName"
            >
              <InputText
                v-model="title"
                v-focus
                aria-label="会话名称"
                class="h-[var(--kano-control-sm)] w-0 flex-1"
                @keydown.esc.stop.prevent="renaming = ''"
              />
              <Button
                type="submit"
                size="small"
                text
                icon="i-lucide-check"
                aria-label="保存名称"
                title="保存名称"
                :disabled="!title.trim()"
              />
              <Button
                size="small"
                text
                severity="secondary"
                icon="i-lucide-x"
                aria-label="取消重命名"
                title="取消重命名"
                @click="renaming = ''"
              />
            </form>
            <template v-else>
              <button
                type="button"
                class="kano-nav-item flex h-[var(--kano-control-sm)] min-w-0 flex-1 items-center gap-1.5 pl-2 pr-8 text-left"
                :aria-current="item.id === state.activeId ? 'page' : undefined"
                :title="item.title"
                @click="openSession(item.id)"
              >
                <span
                  v-if="item.pinned"
                  class="i-lucide-pin size-3 shrink-0 text-text-muted"
                  aria-hidden="true"
                />
                <span class="min-w-0 truncate">{{ item.title }}</span>
              </button>
              <div class="kano-row-actions absolute right-1 top-1/2 z-10 -translate-y-1/2">
                <ActionMenu
                  :items="rowMenu(item)"
                  :label="item.title + '的会话操作'"
                  icon="i-lucide-ellipsis"
                  icon-only
                  text
                  severity="secondary"
                  size="xs"
                  @select="actOnThread(item, $event.id)"
                />
              </div>
            </template>
          </li>
        </ul>
      </div>
    </ChatSidePanel>
    <section class="flex min-h-0 min-w-0 flex-1 flex-col bg-surface-workspace">
      <header
        class="flex min-h-14 shrink-0 items-center justify-between gap-2 border-b border-border-light px-4 py-2"
      >
        <div class="flex min-w-0 flex-1 items-center gap-2">
          <Button
            icon="i-lucide-panel-left"
            aria-label="会话列表"
            title="会话列表"
            :aria-expanded="showSessions"
            text
            severity="secondary"
            size="small"
            :disabled="!state.loaded"
            @click="showSessions = !showSessions"
          />
          <div class="min-w-0 flex-1">
            <h1 class="kano-section-title truncate" :title="state.active.title">
              {{ state.active.title }}
            </h1>
            <p
              v-if="model && state.messages.length"
              class="truncate text-xs text-text-secondary"
              :title="model"
            >
              {{ model }}
            </p>
          </div>
        </div>
        <Select
          v-if="availableModels.length > 1"
          :model-value="currentModelPath"
          :options="availableModels"
          option-label="label"
          option-value="value"
          aria-label="切换 GGUF 模型"
          placeholder="切换模型"
          class="max-w-52 text-xs"
          :disabled="switchingModel || state.busy"
          @update:model-value="switchModel(String($event || ''))"
        />
        <Button
          aria-label="会话设置"
          title="会话设置"
          icon="i-lucide-settings-2"
          text
          severity="secondary"
          size="small"
          :aria-expanded="showSettings"
          :disabled="!state.loaded"
          @click="showSettings = !showSettings"
        />
      </header>
      <div
        v-if="
          (state.messages.length && app.status !== 'running') ||
          modelError ||
          state.storageError ||
          state.error
        "
        class="shrink-0 border-b border-border-light bg-surface-subtle/50 px-4 py-2"
      >
        <div class="mx-auto max-w-3xl space-y-2">
          <div
            v-if="state.messages.length && app.status !== 'running'"
            class="flex flex-wrap items-center justify-between gap-2 text-sm text-text-secondary"
          >
            <span role="status">{{ emptyTitle }}</span>
            <Button
              v-if="mayStart"
              size="small"
              label="启动应用"
              severity="secondary"
              :loading="starting"
              :disabled="starting"
              @click="launch"
            />
          </div>
          <div
            v-if="modelError"
            role="alert"
            class="flex flex-wrap items-center justify-between gap-2 text-sm text-danger"
          >
            <span class="min-w-0 flex-1 break-words">{{ modelError }}</span>
            <Button
              size="small"
              class="shrink-0"
              label="重试"
              severity="secondary"
              @click="loadModel"
            />
          </div>
          <div
            v-if="state.storageError"
            role="alert"
            class="flex flex-wrap items-center justify-between gap-2 text-sm text-danger"
          >
            <span class="min-w-0 flex-1 break-words">{{ state.storageError }}</span>
            <Button
              size="small"
              class="shrink-0"
              label="重试"
              severity="secondary"
              @click="state.loaded ? session.persist() : session.load()"
            />
          </div>
          <p v-if="state.error" role="alert" class="break-words text-sm text-danger">
            {{ state.error }}
          </p>
        </div>
      </div>
      <div
        ref="log"
        role="log"
        aria-label="聊天记录"
        :aria-busy="state.busy"
        class="min-h-0 flex-1 overflow-y-auto px-4 pt-4"
        @scroll="scroll"
      >
        <div class="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4 pb-4">
          <p
            v-if="!state.loaded && !state.storageError"
            role="status"
            class="m-auto text-text-description"
          >
            正在读取会话…
          </p>
          <EmptyState
            v-else-if="state.loaded && !state.messages.length"
            class="m-auto max-w-full [overflow-wrap:anywhere]"
            icon="i-lucide-messages-square"
            :title="emptyTitle"
          >
            <Button
              v-if="mayStart"
              label="启动应用"
              icon="i-lucide-play"
              :loading="starting"
              :disabled="starting"
              @click="launch"
            />
            <template
              v-else-if="app.status === 'running' && !state.draft && !state.active.images.length"
            >
              <Button
                label="解释代码"
                severity="secondary"
                outlined
                @click="beginPrompt('请解释这段代码：')"
              />
              <Button
                label="总结文本"
                severity="secondary"
                outlined
                @click="beginPrompt('请总结以下文本：')"
              />
            </template>
          </EmptyState>
          <article
            v-for="message in state.messages"
            :key="message.id"
            class="group min-w-0"
            :class="
              message.role === 'user' && editId !== message.id ? 'max-w-[85%] self-end' : 'w-full'
            "
            :aria-label="message.role === 'user' ? '你的消息' : '助手回复'"
          >
            <div :class="{ 'rounded-2xl bg-surface-subtle px-4 py-2.5': message.role === 'user' }">
              <div v-if="message.attachments?.length" class="mb-2 flex flex-wrap gap-1.5">
                <span
                  v-for="(att, i) in message.attachments"
                  :key="i"
                  class="inline-flex max-w-56 items-center gap-1 rounded-md border border-border-light bg-surface-workspace px-2 py-0.5 text-xs text-text-secondary"
                  :title="att.name"
                >
                  <span class="i-lucide-file-code size-3.5 shrink-0" aria-hidden="true" />
                  <span class="truncate">{{ att.name }}</span>
                </span>
              </div>
              <div v-if="message.images?.length" class="mb-2 flex flex-wrap gap-2">
                <img
                  v-for="(img, i) in message.images"
                  :key="i"
                  :src="img.url"
                  :alt="img.name"
                  class="max-h-40 max-w-full rounded-md object-contain"
                />
              </div>
              <form
                v-if="editId === message.id"
                class="flex flex-col gap-2"
                @submit.prevent="resend"
              >
                <Textarea v-model="editText" aria-label="编辑消息" :rows="3" class="w-full" />
                <p class="text-xs text-text-secondary">
                  重新发送将创建新分支，原对话分支仍可随时切换回看。
                </p>
                <div class="flex justify-end gap-2">
                  <Button size="small" label="取消" severity="secondary" @click="editId = ''" />
                  <Button
                    size="small"
                    type="submit"
                    label="重新发送"
                    :disabled="
                      !editText.trim() && !message.images?.length && !message.attachments?.length
                    "
                  />
                </div>
              </form>
              <template v-else>
                <Disclosure
                  v-if="message.reasoning"
                  variant="subtle"
                  class="mb-3 !rounded-l-none border-l-2 border-border-control"
                  :title="
                    message.status === 'streaming' && !message.content ? '正在思考…' : '思考过程'
                  "
                >
                  <div class="whitespace-pre-wrap break-words text-sm text-text-secondary">
                    {{ message.reasoning }}
                  </div>
                </Disclosure>
                <ChatMarkdown
                  v-if="message.content && message.role === 'assistant'"
                  :content="message.content"
                  @open="openLink"
                />
                <div
                  v-else-if="message.content"
                  class="whitespace-pre-wrap break-words text-content"
                >
                  {{ message.content }}
                </div>
                <p
                  v-if="message.status === 'streaming' && !message.content && !message.reasoning"
                  class="text-sm text-text-description"
                >
                  正在生成…
                </p>
                <p v-if="message.status === 'stopped'" class="mt-2 text-sm text-text-secondary">
                  已停止生成
                </p>
                <p
                  v-if="message.error"
                  role="alert"
                  class="mt-2 whitespace-pre-wrap break-words text-sm text-danger"
                >
                  {{ message.error }}
                </p>
              </template>
            </div>
            <div
              v-if="editId !== message.id"
              class="kano-row-actions mt-1 flex min-h-7 flex-wrap items-center gap-1"
              :class="{ 'justify-end': message.role === 'user' }"
            >
              <div
                v-if="message.siblingBranches && message.siblingBranches.length > 1"
                class="inline-flex items-center gap-0.5 rounded-md border border-border-light bg-surface-subtle/60 px-1 text-xs tabular-nums text-text-secondary"
              >
                <Button
                  size="small"
                  severity="secondary"
                  icon="i-lucide-chevron-left"
                  aria-label="上一分支"
                  title="上一分支"
                  text
                  class="!size-5 !min-h-0 !p-0"
                  :disabled="state.busy || (message.branchIndex ?? 0) <= 0"
                  @click="session.switchBranch(message.id, -1)"
                />
                <span class="px-1">
                  {{ (message.branchIndex ?? 0) + 1 }} / {{ message.siblingBranches.length }}
                </span>
                <Button
                  size="small"
                  severity="secondary"
                  icon="i-lucide-chevron-right"
                  aria-label="下一分支"
                  title="下一分支"
                  text
                  class="!size-5 !min-h-0 !p-0"
                  :disabled="
                    state.busy || (message.branchIndex ?? 0) >= message.siblingBranches.length - 1
                  "
                  @click="session.switchBranch(message.id, 1)"
                />
              </div>
              <CopyButton v-if="message.content" :text="message.content" label="复制消息" />
              <Button
                v-if="message.role === 'user'"
                size="small"
                severity="secondary"
                icon="i-lucide-pencil"
                title="编辑消息"
                aria-label="编辑消息"
                text
                :disabled="state.busy || app.status !== 'running'"
                @click="edit(message)"
              />
              <Button
                v-if="message.role === 'assistant' && message.id === lastMessage?.id && !state.busy"
                size="small"
                severity="secondary"
                icon="i-lucide-refresh-cw"
                title="重新生成"
                aria-label="重新生成"
                text
                :disabled="app.status !== 'running'"
                @click="session.retry"
              />
              <span
                v-if="message.tokensPerSecond"
                class="px-1 text-xs tabular-nums text-text-description"
                >{{ message.tokensPerSecond.toFixed(1) }} tok/s</span
              >
            </div>
          </article>
        </div>
      </div>
      <footer class="shrink-0 px-4 pb-4 pt-2">
        <form
          class="relative mx-auto flex w-full max-w-3xl shrink-0 flex-col gap-1.5 rounded-2xl border bg-surface-group p-2.5 shadow-sm transition-colors focus-within:border-[color:var(--kano-focus-ring)]"
          :class="
            draggingFile
              ? 'border-[color:var(--kano-focus-ring)] bg-surface-subtle/60'
              : 'border-border'
          "
          @submit.prevent="send"
          @dragover="handleDragOver"
          @dragleave="handleDragLeave"
          @drop="handleDrop"
        >
          <Button
            v-if="!follow && state.messages.length"
            type="button"
            size="small"
            class="!absolute bottom-full left-1/2 mb-3 -translate-x-1/2 shadow-sm"
            severity="secondary"
            icon="i-lucide-arrow-down"
            rounded
            aria-label="回到底部"
            title="回到底部"
            @click="scrollToBottom"
          />
          <div
            v-if="state.active.images.length || activeAttachments.length"
            class="flex max-h-28 flex-wrap gap-2 overflow-auto p-1"
          >
            <div
              v-for="(att, i) in activeAttachments"
              :key="'att-' + i"
              class="flex min-w-0 max-w-60 items-center gap-1.5 rounded-lg bg-surface-subtle px-2 py-1"
            >
              <span class="i-lucide-file-code size-4 shrink-0 text-text-muted" aria-hidden="true" />
              <span class="truncate text-xs" :title="att.name">{{ att.name }}</span>
              <span class="shrink-0 text-[11px] tabular-nums text-text-muted">{{
                formatByteSize(att.size)
              }}</span>
              <Button
                size="small"
                severity="secondary"
                class="!size-6 !min-h-0 shrink-0 !p-0"
                icon="i-lucide-x"
                :aria-label="'移除 ' + att.name"
                title="移除文件"
                text
                @click="removeAttachment(i)"
              />
            </div>
            <div
              v-for="(img, i) in state.active.images"
              :key="i"
              class="flex min-w-0 max-w-56 items-center gap-1.5 rounded-lg bg-surface-subtle p-1"
            >
              <img :src="img.url" :alt="img.name" class="size-8 shrink-0 rounded-sm object-cover" />
              <span class="truncate text-xs" :title="img.name">{{ img.name }}</span>
              <Button
                size="small"
                severity="secondary"
                class="!size-6 !min-h-0 shrink-0 !p-0"
                icon="i-lucide-x"
                :aria-label="'移除 ' + img.name"
                title="移除图片"
                text
                @click="removeImage(i)"
              />
            </div>
          </div>
          <p v-if="state.active.images.length && !canAttach" class="text-sm text-warning">
            当前模型未启用视觉输入。请移除图片，或配置投影文件后重新启动应用。
          </p>
          <p v-if="contextPercent >= 90 && state.messages.length" class="px-2 text-xs text-danger">
            当前对话已接近上下文上限（约 {{ contextPercent }}%），建议新建对话或在启动配置中调大
            ctx-size。
          </p>
          <label :for="id + '-message'" class="sr-only">消息</label>
          <textarea
            :id="id + '-message'"
            ref="composer"
            :value="state.draft"
            class="max-h-[min(12rem,25vh)] min-h-7 w-full resize-none border-0 bg-transparent px-2 py-0.5 text-[length:var(--kano-font-input)] leading-6 [field-sizing:content] focus-visible:outline-none"
            rows="1"
            :disabled="!state.loaded"
            placeholder="输入消息，或拖放代码/文本文件，Enter 发送，Shift + Enter 换行"
            @input="state.draft = ($event.target as HTMLTextAreaElement).value"
            @keydown="keydown"
            @paste="paste"
            @blur="session.persist"
          />
          <div class="flex items-center justify-end gap-2">
            <input
              ref="picker"
              type="file"
              :accept="
                canAttach
                  ? 'image/png,image/jpeg,image/gif,image/bmp,.md,.txt,.py,.ts,.tsx,.js,.jsx,.json,.yaml,.yml,.toml,.css,.html,.sql,.go,.rs,.c,.cpp,.h,.java,.csv,.log'
                  : '.md,.txt,.py,.ts,.tsx,.js,.jsx,.json,.yaml,.yml,.toml,.css,.html,.sql,.go,.rs,.c,.cpp,.h,.java,.csv,.log'
              "
              multiple
              hidden
              @change="choose"
            />
            <Button
              type="button"
              size="small"
              severity="secondary"
              :aria-label="canAttach ? '添加图片或文本文件' : '添加代码或文本文件'"
              :title="canAttach ? '添加图片或文本文件' : '添加代码或文本文件'"
              :icon="canAttach ? 'i-lucide-image-plus' : 'i-lucide-paperclip'"
              class="mr-auto"
              text
              :loading="reading"
              :disabled="!state.loaded"
              @click="picker?.click()"
            />
            <span
              v-if="state.messages.length || activeAttachments.length"
              class="text-[11px] tabular-nums"
              :class="
                contextPercent >= 90
                  ? 'text-danger'
                  : contextPercent >= 75
                    ? 'text-warning'
                    : 'text-text-muted'
              "
              :title="`估算上下文占用约 ${estimatedTokens} / ${contextLimit} tokens (${contextPercent}%)`"
            >
              ~{{ formatCompactTokens(estimatedTokens) }} / {{ formatCompactTokens(contextLimit) }}
              ctx
            </span>
            <Button
              v-if="state.busy"
              type="button"
              size="small"
              icon="i-lucide-square"
              rounded
              aria-label="停止生成"
              title="停止生成"
              @click="session.stop"
            />
            <Button
              v-else
              type="submit"
              size="small"
              icon="i-lucide-arrow-up"
              rounded
              aria-label="发送"
              title="发送"
              :disabled="!canSend"
            />
          </div>
        </form>
      </footer>
    </section>
    <ChatSidePanel
      v-model:visible="showSettings"
      :narrow="narrow"
      title="会话设置"
      position="right"
    >
      <form class="flex flex-col gap-4" @submit.prevent="applySettings">
        <FormField
          v-slot="{ id: fieldId, describedBy }"
          label="系统提示词"
          :field-id="id + '-system'"
        >
          <Textarea
            :id="fieldId"
            v-model="form.system"
            :aria-describedby="describedBy"
            :rows="3"
            class="w-full"
          />
        </FormField>
        <div class="flex items-center gap-1">
          <h2 class="kano-field-label">采样参数</h2>
          <InfoTooltip label="采样参数" text="保存后从下一次请求生效。留空使用服务默认值。" />
        </div>
        <FormField
          v-for="field in samplingFields"
          :key="field.key"
          v-slot="{ id: fieldId, describedBy, invalid }"
          :label="field.label"
          :field-id="id + '-' + field.key"
          :error="field.key === 'max_tokens' ? formError : undefined"
        >
          <InputNumber
            :model-value="form[field.key]"
            :input-id="fieldId"
            :min="field.min"
            :max="field.max"
            :step="field.step"
            :max-fraction-digits="field.key === 'max_tokens' ? 0 : 8"
            :use-grouping="false"
            :invalid="invalid"
            class="w-full"
            input-class="w-full"
            :pt="{ pcInputText: { root: { 'aria-describedby': describedBy } } }"
            placeholder="服务默认"
            @input="typingNumber = true"
            @blur="typingNumber = false"
            @update:model-value="form[field.key] = $event"
          />
        </FormField>
        <p v-if="settingsDirty" class="text-sm text-warning">尚未保存</p>
        <Button label="保存会话设置" type="submit" :disabled="!settingsDirty" />
      </form>
    </ChatSidePanel>
    <ConfirmDialog
      v-if="pendingAction"
      :visible="true"
      :title="pendingAction.kind === 'clear' ? '清空会话' : '删除会话'"
      :message="
        pendingAction.kind === 'clear'
          ? '将清空「' +
            pendingAction.thread.title +
            '」中的聊天记录，无法恢复。系统提示词和草稿会保留。'
          : '将删除「' + pendingAction.thread.title + '」的全部消息、设置与草稿，无法恢复。'
      "
      :confirm-text="pendingAction.kind === 'clear' ? '清空会话' : '删除会话'"
      type="danger"
      @update:visible="
        (value) => {
          if (!value) pendingAction = undefined
        }
      "
      @confirm="confirmAction"
    />
  </div>
</template>
