<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import {
  Button,
  Checkbox,
  Dialog,
  Disclosure,
  EmptyState,
  InputNumber,
  InputText,
  KanoBadge,
  ProgressBar,
  SegmentedControl,
  Select,
  SettingsSection,
  Textarea,
  ToggleSwitch
} from '@syncshio/kano-plugin-sdk/host'
import { getWebViewUrl } from './configuration'
import { consumePendingReferenceImage } from './runner-bridge'
import {
  applyComfyWebSocketMessage,
  comfyWebSocketUrl,
  decodePreviewFrame,
  sendRuntimeCommand,
  type LiveExecutionState
} from './runtime-control'
import type { Workflow } from './workflow'
import {
  buildPromptSubmission,
  compileWorkflowToPrompt,
  extractFormFields,
  randomComfySeed,
  readPromptOutputs,
  submitWorkflowPrompt,
  uploadComfyImage,
  type ComfyObjectInfoMap,
  type PromptOutputMedia,
  type SeedBehavior,
  type WorkflowFieldGroup,
  type WorkflowFormField
} from './workflow-runner'

const props = defineProps<{
  api: PluginApi
  app?: AppInstance
  workflow: Workflow
  objectInfo?: ComfyObjectInfoMap
  workflowKey?: string
}>()
const emit = defineEmits<{
  launch: []
  saveAndOpenWebui: []
  setCover: [fullPath: string]
  close: []
}>()

const endpoint = computed(() =>
  props.app ? (props.app.webUrl || getWebViewUrl(props.app.params)).replace(/\/+$/, '') : ''
)
const compiled = computed(() =>
  props.objectInfo ? compileWorkflowToPrompt(props.workflow, props.objectInfo) : undefined
)
const allFields = computed<WorkflowFormField[]>(() =>
  compiled.value?.prompt && props.objectInfo
    ? extractFormFields(compiled.value.prompt, props.objectInfo)
    : []
)

const overrides = ref<Record<string, unknown>>({})
const uploadedImages = ref<Record<string, string[]>>({})
const uploadingKey = ref('')
const dragFieldKey = ref('')
const pinnedKeys = ref<string[] | null>(null)
const batchCount = ref(1)
const seedBehavior = ref<SeedBehavior>('randomize')

interface SavedRunnerPreset {
  id: string
  name: string
  values: Record<string, unknown>
}
const savedPresets = ref<SavedRunnerPreset[]>([])
const activePresetId = ref<string>('')
const savingPreset = ref(false)
const presetNameDraft = ref('')
const lastDraftValues = ref<Record<string, unknown> | null>(null)

const seedOptions = [
  { value: 'randomize', label: '随机' },
  { value: 'increment', label: '递增' },
  { value: 'fixed', label: '固定' }
]
const groupTitles: Record<WorkflowFieldGroup, string> = {
  prompt: '提示词',
  image: '参考图像',
  model: '模型与权重',
  sampler: '采样控制',
  size: '画布尺寸',
  other: '其他参数'
}

const workflowStorageSuffix = computed(() => props.workflowKey || props.workflow.name || 'default')
const storageKey = computed(() => 'runner-pins:' + workflowStorageSuffix.value)
const presetsStorageKey = computed(() => 'runner-presets:' + workflowStorageSuffix.value)
const draftStorageKey = computed(() => 'runner-draft:' + workflowStorageSuffix.value)

async function loadPinnedFields() {
  if (!props.app || !props.api.storage) {
    pinnedKeys.value = null
    savedPresets.value = []
    lastDraftValues.value = null
    return
  }
  const ns = props.api.storage.namespace(props.app.id)
  try {
    const [saved, presets, draft] = await Promise.all([
      ns.get<string[]>(storageKey.value),
      ns.get<SavedRunnerPreset[]>(presetsStorageKey.value),
      ns.get<Record<string, unknown>>(draftStorageKey.value)
    ])
    pinnedKeys.value = Array.isArray(saved) ? saved : null
    savedPresets.value = Array.isArray(presets) ? presets : []
    lastDraftValues.value =
      draft && typeof draft === 'object' && Object.keys(draft).length ? draft : null
  } catch {
    pinnedKeys.value = null
    savedPresets.value = []
    lastDraftValues.value = null
  }
}

async function persistPresets(next: SavedRunnerPreset[]) {
  savedPresets.value = next
  if (!props.app || !props.api.storage) return
  try {
    await props.api.storage.namespace(props.app.id).set(presetsStorageKey.value, next)
  } catch {
    /* Non-fatal preference save failure. */
  }
}

function saveCurrentAsPreset() {
  const name = presetNameDraft.value.trim()
  if (!name) return
  const snapshot: Record<string, unknown> = {}
  for (const field of visibleFields.value) {
    snapshot[field.key] = fieldValue(field)
  }
  const id = 'preset-' + Date.now()
  const next = [
    { id, name, values: snapshot },
    ...savedPresets.value.filter((p) => p.name !== name)
  ]
  activePresetId.value = id
  savingPreset.value = false
  presetNameDraft.value = ''
  void persistPresets(next)
  props.api.ui.toast?.success('已保存参数预设', name)
}

function applySavedPreset(presetId: string) {
  activePresetId.value = presetId
  const found = savedPresets.value.find((p) => p.id === presetId)
  if (!found) return
  overrides.value = { ...overrides.value, ...found.values }
}

function deleteSavedPreset(presetId: string) {
  const next = savedPresets.value.filter((p) => p.id !== presetId)
  if (activePresetId.value === presetId) activePresetId.value = ''
  void persistPresets(next)
}

function restoreLastDraft() {
  if (!lastDraftValues.value) return
  overrides.value = { ...lastDraftValues.value }
  lastDraftValues.value = null
  props.api.ui.toast?.info('已恢复上次调整的参数')
}

let draftSaveTimer: ReturnType<typeof setTimeout> | undefined
watch(
  overrides,
  (val) => {
    if (!props.app || !props.api.storage || !Object.keys(val).length) return
    clearTimeout(draftSaveTimer)
    draftSaveTimer = setTimeout(() => {
      if (!props.app || !props.api.storage) return
      void props.api.storage
        .namespace(props.app.id)
        .set(draftStorageKey.value, val)
        .catch(() => {})
    }, 400)
  },
  { deep: true }
)

async function savePinnedFields(keys: string[]) {
  pinnedKeys.value = keys
  if (!props.app || !props.api.storage) return
  try {
    await props.api.storage.namespace(props.app.id).set(storageKey.value, keys)
  } catch {
    /* Non-fatal preference save failure. */
  }
}

watch(
  [() => props.app?.id, () => props.workflow],
  () => {
    overrides.value = {}
    uploadedImages.value = {}
    activePresetId.value = ''
    savingPreset.value = false
    void loadPinnedFields()
  },
  { immediate: true }
)

// Apply any reference image sent from Output Gallery once fields are ready.
watch(
  [() => props.app?.id, allFields],
  ([appId, fields]) => {
    if (!appId || !fields.length) return
    const firstImageField = fields.find((f) => f.kind === 'image')
    if (!firstImageField) return
    const pending = consumePendingReferenceImage(appId)
    if (!pending) return
    uploadedImages.value = {
      ...uploadedImages.value,
      [firstImageField.key]: [pending, ...(uploadedImages.value[firstImageField.key] ?? [])]
    }
    setFieldValue(firstImageField, pending)
    props.api.ui.toast?.info('已自动填入图库参考图', pending)
  },
  { immediate: true }
)

const activePinnedSet = computed(() => {
  if (pinnedKeys.value !== null) return new Set(pinnedKeys.value)
  const defaults = allFields.value.filter((f) => f.defaultPinned).map((f) => f.key)
  if (defaults.length) return new Set(defaults)
  return new Set(allFields.value.slice(0, 8).map((f) => f.key))
})

const visibleFields = computed(() =>
  allFields.value.filter((f) => activePinnedSet.value.has(f.key))
)

const groupedVisibleFields = computed(() => {
  const groups = new Map<WorkflowFieldGroup, WorkflowFormField[]>()
  for (const field of visibleFields.value) {
    const bucket = groups.get(field.group) ?? []
    bucket.push(field)
    groups.set(field.group, bucket)
  }
  return [...groups.entries()].map(([group, fields]) => ({
    group,
    title: groupTitles[group],
    fields
  }))
})

const hasSeedField = computed(() => visibleFields.value.some((f) => f.kind === 'seed'))
const sizePresets = [
  { label: '512²', width: 512, height: 512 },
  { label: '768×1024', width: 768, height: 1024 },
  { label: '1024²', width: 1024, height: 1024 },
  { label: '1280×720', width: 1280, height: 720 }
]
const lightboxOutput = shallowRef<PromptOutputMedia & { url: string; capturedAt: string }>()

function applySizePreset(fields: readonly WorkflowFormField[], width: number, height: number) {
  const next = { ...overrides.value }
  for (const f of fields) {
    if (f.inputName === 'width') next[f.key] = width
    if (f.inputName === 'height') next[f.key] = height
  }
  overrides.value = next
}
function isCompactField(field: WorkflowFormField): boolean {
  return field.kind !== 'textarea' && field.kind !== 'image'
}

function fieldValue(field: WorkflowFormField): unknown {
  return Object.hasOwn(overrides.value, field.key) ? overrides.value[field.key] : field.value
}
function setFieldValue(field: WorkflowFormField, value: unknown) {
  overrides.value = { ...overrides.value, [field.key]: value }
}
function fieldOptions(field: WorkflowFormField): string[] {
  const base = field.options ?? []
  const extras = uploadedImages.value[field.key] ?? []
  const current = fieldValue(field)
  const list = [...extras, ...base]
  if (typeof current === 'string' && current && !list.includes(current)) list.unshift(current)
  return [...new Set(list)]
}
function togglePinned(key: string, checked: boolean) {
  const next = new Set(activePinnedSet.value)
  if (checked) next.add(key)
  else next.delete(key)
  void savePinnedFields([...next])
}
function resetOverrides() {
  overrides.value = {}
}

function inputImagePreviewUrl(field: WorkflowFormField): string {
  const val = String(fieldValue(field) ?? '').trim()
  if (!val || !endpoint.value) return ''
  const parts = val.replaceAll('\\', '/').split('/')
  const filename = parts.pop() || val
  const subfolder = parts.join('/')
  const query = new URLSearchParams({ filename, type: 'input' })
  if (subfolder) query.set('subfolder', subfolder)
  return `${endpoint.value}/view?${query.toString()}`
}

async function uploadImageForField(field: WorkflowFormField, file: File) {
  if (!endpoint.value) return
  uploadingKey.value = field.key
  runError.value = ''
  try {
    const uploadedName = await uploadComfyImage(props.api.http, endpoint.value, file)
    uploadedImages.value = {
      ...uploadedImages.value,
      [field.key]: [uploadedName, ...(uploadedImages.value[field.key] ?? [])]
    }
    setFieldValue(field, uploadedName)
    props.api.ui.toast?.success('参考图已上传', uploadedName)
  } catch (reason) {
    runError.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    uploadingKey.value = ''
  }
}

async function onImagePicked(field: WorkflowFormField, event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  await uploadImageForField(field, file)
}

async function onImageDropped(field: WorkflowFormField, event: DragEvent) {
  dragFieldKey.value = ''
  const file = Array.from(event.dataTransfer?.files ?? []).find((f) => f.type.startsWith('image/'))
  if (!file) return
  await uploadImageForField(field, file)
}

async function pasteImageIntoField(field: WorkflowFormField) {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.read) {
    props.api.ui.toast?.info('请直接在表单内按 Ctrl+V 粘贴图片')
    return
  }
  try {
    const items = await navigator.clipboard.read()
    for (const item of items) {
      const imageType = item.types.find((type) => type.startsWith('image/'))
      if (!imageType) continue
      const blob = await item.getType(imageType)
      const ext = imageType.split('/')[1] || 'png'
      const file = new File([blob], `pasted-${Date.now()}.${ext}`, { type: imageType })
      await uploadImageForField(field, file)
      return
    }
    props.api.ui.toast?.info('剪贴板中没有可用的图片')
  } catch (reason) {
    props.api.ui.toast?.exception('读取剪贴板图片失败', reason)
  }
}

function handleRunnerPaste(event: ClipboardEvent) {
  const imageFields = visibleFields.value.filter((f) => f.kind === 'image')
  if (!imageFields.length) return
  const item = Array.from(event.clipboardData?.items ?? []).find((i) => i.type.startsWith('image/'))
  const file = item?.getAsFile()
  if (!file) return
  event.preventDefault()
  void uploadImageForField(imageFields[0], file)
}

onMounted(() => {
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('paste', handleRunnerPaste)
  }
})
onBeforeUnmount(() => {
  clearTimeout(draftSaveTimer)
  if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    window.removeEventListener('paste', handleRunnerPaste)
  }
})

// Live execution state
const submitting = ref(false)
const interrupting = ref(false)
const runError = ref('')
const activePromptIds = ref<string[]>([])
const completedCount = ref(0)
const totalSubmitted = ref(0)
const live = shallowRef<LiveExecutionState>({ connected: false })
const outputs = shallowRef<Array<PromptOutputMedia & { url: string; capturedAt: string }>>([])
const wsController = shallowRef<AbortController>()
const runClientId = 'kano-run-' + crypto.randomUUID().slice(0, 8)
let runGeneration = 0

const isRunningBatch = computed(() => activePromptIds.value.length > 0 || submitting.value)
const stepPercent = computed(() => {
  const { step, maxSteps } = live.value
  if (step === undefined || !maxSteps || maxSteps <= 0) return undefined
  return Math.max(0, Math.min(100, Math.round((step / maxSteps) * 100)))
})

function stopWebSocket() {
  wsController.value?.abort()
  wsController.value = undefined
  live.value = { connected: false }
}

onBeforeUnmount(() => {
  runGeneration++
  stopWebSocket()
})

watch([() => props.app?.id, () => props.workflow], () => {
  runGeneration++
  stopWebSocket()
  activePromptIds.value = []
  completedCount.value = 0
  totalSubmitted.value = 0
  runError.value = ''
  outputs.value = []
})

async function fetchOutputsForPrompt(promptId: string, targetApp: AppInstance, gen: number) {
  try {
    const media = await readPromptOutputs(props.api.http, endpoint.value, promptId, targetApp)
    if (gen !== runGeneration || !media.length) return
    const stamp = String(Date.now())
    const withUrls = media.map((item) => ({
      ...item,
      capturedAt: stamp,
      url: props.api.fs.mediaFileUrl ? props.api.fs.mediaFileUrl(item.fullPath, stamp) : ''
    }))
    const existing = new Set(outputs.value.map((o) => o.fullPath))
    outputs.value = [...withUrls.filter((o) => !existing.has(o.fullPath)), ...outputs.value]
  } catch (reason) {
    if (gen === runGeneration) {
      runError.value = reason instanceof Error ? reason.message : String(reason)
    }
  }
}

function ensureWebSocket(targetApp: AppInstance, nodeNames: Record<string, string>, gen: number) {
  if (wsController.value || typeof props.api.http.websocket !== 'function') return
  const controller = new AbortController()
  wsController.value = controller
  const url = comfyWebSocketUrl(endpoint.value, runClientId)
  void props.api.http
    .websocket(
      { url, binaryMinIntervalMs: 180 },
      {
        onOpen() {
          if (gen === runGeneration) live.value = { ...live.value, connected: true }
        },
        onText(text) {
          if (gen !== runGeneration) return
          let raw: { type?: string; data?: Record<string, unknown> }
          try {
            raw = JSON.parse(text) as { type?: string; data?: Record<string, unknown> }
          } catch {
            return
          }
          const parsedType = raw.type ?? ''
          const parsedData = raw.data ?? {}
          const promptId = typeof parsedData.prompt_id === 'string' ? parsedData.prompt_id : ''
          if (promptId && !activePromptIds.value.includes(promptId)) return

          const result = applyComfyWebSocketMessage(live.value, text, nodeNames)
          live.value = result.state
          if (result.executionError) {
            runError.value = `${result.executionError.nodeType ? result.executionError.nodeType + '：' : ''}${result.executionError.message}`
            if (promptId) {
              activePromptIds.value = activePromptIds.value.filter((id) => id !== promptId)
            }
          }
          if (
            (parsedType === 'executing' && parsedData.node === null && promptId) ||
            (parsedType === 'executed' && promptId)
          ) {
            void fetchOutputsForPrompt(promptId, targetApp, gen)
            if (parsedType === 'executing' && parsedData.node === null) {
              activePromptIds.value = activePromptIds.value.filter((id) => id !== promptId)
              completedCount.value++
            }
          }
          if (parsedType === 'execution_interrupted' && promptId) {
            activePromptIds.value = activePromptIds.value.filter((id) => id !== promptId)
          }
          if (!activePromptIds.value.length && !submitting.value) {
            stopWebSocket()
          }
        },
        onBinary(base64) {
          if (gen !== runGeneration) return
          const decoded = decodePreviewFrame(base64)
          if (decoded) live.value = { ...live.value, previewUrl: decoded.dataUrl }
        }
      },
      controller.signal
    )
    .catch(() => {
      if (gen === runGeneration) live.value = { ...live.value, connected: false }
    })
}

async function runWorkflow() {
  const targetApp = props.app
  const basePrompt = compiled.value?.prompt
  if (!targetApp || targetApp.status !== 'running' || !basePrompt || submitting.value) return
  const count = Math.max(1, Math.min(16, Math.trunc(batchCount.value || 1)))
  const gen = ++runGeneration
  submitting.value = true
  runError.value = ''
  completedCount.value = 0
  totalSubmitted.value = count
  activePromptIds.value = []

  const nodeNames = Object.fromEntries(
    Object.entries(basePrompt).map(([id, node]) => [id, node._meta?.title || node.class_type])
  )
  ensureWebSocket(targetApp, nodeNames, gen)

  try {
    const queued: string[] = []
    for (let i = 0; i < count; i++) {
      if (gen !== runGeneration) return
      const submission = buildPromptSubmission(
        basePrompt,
        allFields.value,
        overrides.value,
        i,
        seedBehavior.value
      )
      const submitted = await submitWorkflowPrompt(
        props.api.http,
        endpoint.value,
        submission,
        runClientId,
        props.workflow.format === 'workflow' ? props.workflow.source : undefined
      )
      queued.push(submitted.promptId)
      activePromptIds.value = [...activePromptIds.value, submitted.promptId]
    }
    if (gen === runGeneration) {
      props.api.ui.toast?.success(
        count > 1 ? `已提交 ${count} 批生成任务` : '已提交生成任务',
        props.workflow.name
      )
    }
  } catch (reason) {
    if (gen === runGeneration) {
      runError.value = reason instanceof Error ? reason.message : String(reason)
      if (!activePromptIds.value.length) stopWebSocket()
    }
  } finally {
    if (gen === runGeneration) submitting.value = false
  }
}

async function interruptRun() {
  if (!endpoint.value || interrupting.value) return
  interrupting.value = true
  try {
    await sendRuntimeCommand(props.api.http, endpoint.value, 'interrupt')
    props.api.ui.toast?.success('已请求中断生成')
  } catch (reason) {
    runError.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    interrupting.value = false
  }
}

async function openOutputsTab() {
  if (!props.app) return
  await props.api.apps.openTab(props.app.id, 'outputs')
  emit('close')
}
</script>

<template>
  <div class="workflow-runner min-h-0 flex-1">
    <EmptyState
      v-if="!app"
      icon="i-lucide-play"
      title="请先选择 ComfyUI 应用"
      description="选择运行中的 ComfyUI 实例后可直接在此填写参数并提交生成"
    />
    <EmptyState
      v-else-if="app.status !== 'running'"
      icon="i-lucide-play"
      title="需要运行中的 ComfyUI 才能表单运行"
      description="启动 ComfyUI 后将自动读取模型列表和节点参数定义"
    >
      <Button label="启动 ComfyUI" icon="i-lucide-play" @click="emit('launch')" />
    </EmptyState>
    <EmptyState v-else-if="!objectInfo" icon="i-lucide-loader-2" title="正在读取节点参数定义…" />
    <div
      v-else-if="compiled && (!compiled.prompt || compiled.unsupportedNodes.length)"
      class="space-y-4"
    >
      <div class="kano-card space-y-2 p-4">
        <p class="kano-field-label text-warning">当前工作流暂无法直接表单运行</p>
        <ul class="space-y-1 text-sm text-text-secondary">
          <li v-for="item in compiled.unsupportedNodes" :key="item.id + item.type">
            {{ item.type }}（#{{ item.id }}）：{{ item.reason }}
          </li>
        </ul>
        <div class="pt-2">
          <Button label="保存工作流并打开 WebUI" @click="emit('saveAndOpenWebui')" />
        </div>
      </div>
    </div>

    <div v-else class="runner-grid">
      <!-- 左侧：精简运行表单 -->
      <div class="flex min-h-0 flex-col gap-4 overflow-y-auto pr-1">
        <!-- 参数预设与上次草稿恢复 -->
        <div
          v-if="allFields.length"
          class="flex flex-wrap items-center gap-2 rounded-xl border border-border-light bg-surface-subtle/60 px-3 py-2 text-xs"
        >
          <span class="shrink-0 font-medium text-text-secondary">参数预设</span>
          <Select
            v-if="savedPresets.length"
            :model-value="activePresetId"
            :options="savedPresets"
            option-label="name"
            option-value="id"
            placeholder="选择预设…"
            size="small"
            class="kano-select-adaptive"
            aria-label="选择已保存的参数预设"
            @update:model-value="applySavedPreset(String($event ?? ''))"
          />
          <Button
            v-if="activePresetId"
            size="small"
            text
            severity="danger"
            icon="i-lucide-trash-2"
            aria-label="删除当前预设"
            title="删除当前预设"
            @click="deleteSavedPreset(activePresetId)"
          />
          <form
            v-if="savingPreset"
            class="flex items-center gap-1"
            @submit.prevent="saveCurrentAsPreset"
          >
            <InputText
              v-model="presetNameDraft"
              size="small"
              class="w-36"
              placeholder="预设名称…"
              aria-label="参数预设名称"
            />
            <Button type="submit" size="small" label="保存" :disabled="!presetNameDraft.trim()" />
            <Button
              type="button"
              size="small"
              text
              severity="secondary"
              icon="i-lucide-x"
              aria-label="取消保存预设"
              @click="savingPreset = false"
            />
          </form>
          <Button
            v-else
            size="small"
            text
            severity="secondary"
            icon="i-lucide-bookmark-plus"
            label="保存预设"
            @click="savingPreset = true"
          />
          <Button
            v-if="lastDraftValues && !Object.keys(overrides).length"
            size="small"
            text
            severity="secondary"
            icon="i-lucide-history"
            label="恢复上次参数"
            class="ml-auto"
            @click="restoreLastDraft"
          />
        </div>

        <p
          v-for="warn in compiled?.warnings"
          :key="warn"
          role="status"
          class="rounded-lg bg-surface-subtle px-3 py-2 text-xs text-warning"
        >
          {{ warn }}
        </p>

        <SettingsSection
          v-for="group in groupedVisibleFields"
          :key="group.group"
          :title="group.title"
        >
          <template
            v-if="
              group.group === 'size' &&
              group.fields.some((f) => f.inputName === 'width') &&
              group.fields.some((f) => f.inputName === 'height')
            "
            #actions
          >
            <div class="flex flex-wrap items-center gap-1">
              <button
                v-for="preset in sizePresets"
                :key="preset.label"
                type="button"
                class="rounded-md bg-surface-subtle px-2 py-0.5 text-[11px] tabular-nums text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-base"
                @click="applySizePreset(group.fields, preset.width, preset.height)"
              >
                {{ preset.label }}
              </button>
            </div>
          </template>
          <div class="kano-settings-group grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            <div
              v-for="field in group.fields"
              :key="field.key"
              class="kano-settings-row space-y-1.5"
              :class="!isCompactField(field) && 'sm:col-span-2'"
            >
              <div class="flex items-center justify-between gap-2">
                <label :for="'wf-' + field.key" class="kano-field-label truncate">
                  {{ field.label }}
                  <span class="font-normal text-text-description">· {{ field.nodeTitle }}</span>
                </label>
                <div v-if="field.kind === 'seed'" class="flex items-center gap-1.5">
                  <Button
                    size="small"
                    text
                    severity="secondary"
                    icon="i-lucide-dices"
                    aria-label="随机生成种子"
                    title="随机生成种子"
                    @click="setFieldValue(field, randomComfySeed())"
                  />
                </div>
                <span
                  v-else-if="field.kind === 'textarea'"
                  class="shrink-0 text-[11px] tabular-nums text-text-muted"
                >
                  {{ String(fieldValue(field) ?? '').length }} 字
                </span>
              </div>

              <Textarea
                v-if="field.kind === 'textarea'"
                :id="'wf-' + field.key"
                :model-value="String(fieldValue(field) ?? '')"
                :rows="3"
                class="w-full"
                @update:model-value="setFieldValue(field, $event)"
              />

              <div
                v-else-if="field.kind === 'image'"
                class="flex flex-wrap items-center gap-2.5 rounded-lg border border-transparent p-1 transition-colors"
                :class="
                  dragFieldKey === field.key
                    ? '!border-dashed !border-[var(--kano-accent)] bg-bg-hover'
                    : ''
                "
                @dragover.prevent="dragFieldKey = field.key"
                @dragleave="dragFieldKey === field.key && (dragFieldKey = '')"
                @drop.prevent="onImageDropped(field, $event)"
              >
                <div
                  v-if="inputImagePreviewUrl(field)"
                  class="kano-media-checkerboard size-14 shrink-0 overflow-hidden rounded-md border border-border-light bg-surface-subtle"
                >
                  <img
                    :src="inputImagePreviewUrl(field)"
                    :alt="String(fieldValue(field) ?? '参考图预览')"
                    class="size-full object-cover"
                  />
                </div>
                <Select
                  :input-id="'wf-' + field.key"
                  :model-value="String(fieldValue(field) ?? '')"
                  :options="fieldOptions(field)"
                  filter
                  placeholder="选择、拖入或 Ctrl+V 粘贴输入图像"
                  class="min-w-[12rem] flex-1"
                  @update:model-value="setFieldValue(field, $event)"
                />
                <label class="inline-flex">
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    hidden
                    @change="onImagePicked(field, $event)"
                  />
                  <Button
                    as="span"
                    size="small"
                    severity="secondary"
                    icon="i-lucide-upload"
                    label="上传"
                    title="上传本地参考图（也支持直接拖入）"
                    :loading="uploadingKey === field.key"
                  />
                </label>
                <Button
                  type="button"
                  size="small"
                  text
                  severity="secondary"
                  icon="i-lucide-clipboard-paste"
                  aria-label="粘贴剪贴板图片"
                  title="粘贴剪贴板图片（Ctrl+V）"
                  :disabled="uploadingKey === field.key"
                  @click="pasteImageIntoField(field)"
                />
              </div>

              <Select
                v-else-if="field.kind === 'select'"
                :input-id="'wf-' + field.key"
                :model-value="String(fieldValue(field) ?? '')"
                :options="fieldOptions(field)"
                :filter="fieldOptions(field).length > 8"
                class="w-full"
                @update:model-value="setFieldValue(field, $event)"
              />

              <ToggleSwitch
                v-else-if="field.kind === 'boolean'"
                :input-id="'wf-' + field.key"
                :model-value="Boolean(fieldValue(field))"
                @update:model-value="setFieldValue(field, $event)"
              />

              <InputNumber
                v-else-if="field.kind === 'int' || field.kind === 'seed'"
                :input-id="'wf-' + field.key"
                :model-value="Number(fieldValue(field) ?? 0)"
                :min="field.min"
                :max="field.max"
                :step="field.step ?? 1"
                :use-grouping="false"
                class="w-full"
                @update:model-value="setFieldValue(field, $event ?? 0)"
              />

              <InputNumber
                v-else-if="field.kind === 'float'"
                :input-id="'wf-' + field.key"
                :model-value="Number(fieldValue(field) ?? 0)"
                :min="field.min"
                :max="field.max"
                :step="field.step ?? 0.1"
                :max-fraction-digits="4"
                :use-grouping="false"
                class="w-full"
                @update:model-value="setFieldValue(field, $event ?? 0)"
              />

              <InputText
                v-else
                :id="'wf-' + field.key"
                :model-value="String(fieldValue(field) ?? '')"
                class="w-full"
                @update:model-value="setFieldValue(field, $event)"
              />
            </div>
          </div>
        </SettingsSection>

        <Disclosure
          v-if="allFields.length"
          variant="subtle"
          :title="`自定义表单字段（已显示 ${visibleFields.length} / ${allFields.length}）`"
        >
          <div class="space-y-2">
            <div class="flex justify-end">
              <Button
                size="small"
                text
                severity="secondary"
                label="重置参数值"
                @click="resetOverrides"
              />
            </div>
            <ul class="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              <li
                v-for="field in allFields"
                :key="field.key"
                class="flex items-center gap-2 text-xs"
              >
                <Checkbox
                  :input-id="'pin-' + field.key"
                  :model-value="activePinnedSet.has(field.key)"
                  binary
                  @update:model-value="togglePinned(field.key, Boolean($event))"
                />
                <label :for="'pin-' + field.key" class="min-w-0 truncate cursor-pointer">
                  {{ field.nodeTitle }} · {{ field.label }}
                </label>
              </li>
            </ul>
          </div>
        </Disclosure>

        <!-- 运行与批次控制条 -->
        <div class="kano-card flex flex-wrap items-center gap-3 p-3">
          <div class="flex items-center gap-2 text-xs">
            <label for="wf-batch-count" class="text-text-secondary">批次数</label>
            <InputNumber
              v-model="batchCount"
              input-id="wf-batch-count"
              :min="1"
              :max="16"
              :use-grouping="false"
              class="w-20"
            />
          </div>
          <div v-if="hasSeedField" class="flex items-center gap-2 text-xs">
            <span class="text-text-secondary">种子策略</span>
            <SegmentedControl
              v-model="seedBehavior"
              :options="seedOptions"
              label="种子策略"
              variant="inline"
              size="xs"
            />
          </div>
          <div class="ml-auto flex items-center gap-2">
            <Button
              v-if="isRunningBatch"
              size="small"
              severity="secondary"
              icon="i-lucide-square"
              label="中断"
              :loading="interrupting"
              @click="interruptRun"
            />
            <Button
              :label="batchCount > 1 ? `提交 ${batchCount} 批生成` : '开始生成'"
              icon="i-lucide-play"
              :loading="submitting"
              :disabled="submitting"
              @click="runWorkflow"
            />
          </div>
        </div>
      </div>

      <!-- 右侧：实时执行反馈与产出结果 -->
      <aside class="flex min-h-0 flex-col gap-3 overflow-y-auto" aria-label="生成进度与结果">
        <div class="kano-card space-y-2.5 p-3.5">
          <div class="flex items-center justify-between gap-2">
            <span class="kano-section-title">运行状态</span>
            <KanoBadge
              v-if="totalSubmitted > 0"
              :label="`${completedCount} / ${totalSubmitted} 批`"
            />
          </div>

          <p
            v-if="runError"
            role="alert"
            class="whitespace-pre-wrap break-words text-xs text-danger"
          >
            {{ runError }}
          </p>

          <div v-if="isRunningBatch" class="space-y-2">
            <div v-if="live.previewUrl" class="overflow-hidden rounded-lg bg-surface-subtle">
              <img
                :src="live.previewUrl"
                alt="潜空间预览"
                class="mx-auto max-h-56 object-contain"
              />
            </div>
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="min-w-0 truncate font-medium">{{
                live.nodeLabel || '正在排队或执行…'
              }}</span>
              <span
                v-if="live.step !== undefined && live.maxSteps"
                class="shrink-0 tabular-nums text-text-secondary"
              >
                {{ live.step }} / {{ live.maxSteps }}
              </span>
            </div>
            <ProgressBar
              v-if="stepPercent !== undefined"
              :value="stepPercent"
              :show-value="false"
              class="kano-progress !h-1.5"
              data-status="running"
            />
          </div>
          <p v-else-if="!outputs.length && !runError" class="kano-field-hint">
            调整左侧参数后点击「开始生成」，结果将实时显示在此处。
          </p>
        </div>

        <section v-if="outputs.length" class="space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <h3 class="kano-section-title">本次产出（{{ outputs.length }}）</h3>
            <Button
              size="small"
              text
              severity="secondary"
              label="打开输出图库"
              icon="i-lucide-image"
              @click="openOutputsTab"
            />
          </div>
          <ul class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <li v-for="item in outputs" :key="item.fullPath" class="kano-card overflow-hidden">
              <div class="relative aspect-square bg-surface-subtle">
                <button
                  v-if="item.kind === 'image' && item.url"
                  type="button"
                  class="block size-full cursor-zoom-in"
                  :aria-label="'查看大图 ' + item.filename"
                  @click="lightboxOutput = item"
                >
                  <img :src="item.url" :alt="item.filename" class="size-full object-contain" />
                </button>
                <video
                  v-else-if="item.kind === 'video' && item.url"
                  :src="item.url"
                  controls
                  class="size-full object-contain"
                />
                <span v-else class="grid size-full place-items-center text-xs text-text-muted">
                  {{ item.filename }}
                </span>
              </div>
              <div
                class="flex items-center justify-between gap-1 border-t border-border-light px-2.5 py-1.5"
              >
                <span class="min-w-0 truncate text-xs" :title="item.filename">{{
                  item.filename
                }}</span>
                <Button
                  v-if="item.kind === 'image' && workflowKey"
                  size="small"
                  text
                  severity="secondary"
                  icon="i-lucide-bookmark"
                  title="设为工作流封面"
                  aria-label="设为工作流封面"
                  @click="emit('setCover', item.fullPath)"
                />
              </div>
            </li>
          </ul>
        </section>
      </aside>
    </div>

    <Dialog
      :visible="!!lightboxOutput"
      modal
      maximizable
      :header="lightboxOutput?.filename || '产出预览'"
      class="w-[min(72rem,94vw)]"
      @update:visible="!$event && (lightboxOutput = undefined)"
    >
      <div
        v-if="lightboxOutput"
        class="flex max-h-[76vh] items-center justify-center overflow-auto rounded-lg bg-surface-subtle p-2"
      >
        <img
          :src="lightboxOutput.url"
          :alt="lightboxOutput.filename"
          class="max-h-[72vh] max-w-full object-contain"
        />
      </div>
      <template #footer>
        <div class="flex w-full items-center justify-end gap-2">
          <Button
            v-if="lightboxOutput && workflowKey"
            severity="secondary"
            icon="i-lucide-bookmark"
            label="设为工作流封面"
            @click="emit('setCover', lightboxOutput.fullPath)"
          />
          <Button
            severity="secondary"
            icon="i-lucide-image"
            label="在输出图库查看"
            @click="openOutputsTab"
          />
          <Button label="关闭" @click="lightboxOutput = undefined" />
        </div>
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
.runner-grid {
  display: grid;
  gap: 1rem;
  grid-template-columns: minmax(0, 1.25fr) minmax(18rem, 0.9fr);
  height: clamp(22rem, 64vh, 52rem);
}
@container workflow-preview (max-width: 52rem) {
  .runner-grid {
    height: auto;
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
