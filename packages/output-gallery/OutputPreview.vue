<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { PluginApi } from '@syncshio/kano-plugin-sdk'
import {
  Button,
  ConfirmDialog,
  CopyButton,
  Dialog,
  Disclosure,
  InputText,
  KanoBadge,
  SegmentedControl
} from '@syncshio/kano-plugin-sdk/host'
import OutputMedia from './OutputMedia.vue'
import type { GalleryDetails, GallerySource } from './connect'
import {
  galleryGetDetail,
  gallerySetFavorite,
  gallerySetNote,
  hasGalleryRpc,
  type GalleryRpcTag
} from './gallery-rpc'
import {
  copyImageToClipboard,
  formatCopyableParameters,
  fromRpcMetadata,
  sourceFormatLabel,
  splitPromptTokens,
  stripPromptTokenWeight,
  type OutputFile
} from './output-gallery'

const props = defineProps<{
  api: PluginApi
  instanceId: string
  gallerySource: GallerySource
  item: OutputFile
  items?: readonly OutputFile[]
  currentIndex?: number
  hasPrevious: boolean
  hasNext: boolean
  tags?: readonly GalleryRpcTag[]
  rpcAvailable?: boolean
}>()

const emit = defineEmits<{
  close: []
  move: [delta: number]
  jump: [path: string]
  removed: [path: string]
  updated: [patch: Partial<OutputFile> & { path: string }]
  searchToken: [query: string]
  filterModel: [model: string]
  compareNext: []
  pinCompare: [item: OutputFile]
  manageTags: [item: OutputFile]
  rename: [item: OutputFile]
  moveToFolder: [item: OutputFile]
}>()

const source = computed(() => props.api.fs.mediaFileUrl(props.item.path, props.item.modified))
const data = shallowRef<GalleryDetails>()
const actionActive = ref(false)
const confirming = ref(false)
const error = ref('')
const reading = ref(false)
const busy = ref('')
const showInspector = ref(true)
const showFilmstrip = ref(true)
const promptView = ref<'tokens' | 'text'>('tokens')
const promptViewOptions = [
  { value: 'tokens', label: '词条' },
  { value: 'text', label: '原文' }
]
const noteDraft = ref('')
const savingNote = ref(false)
const copyingImage = ref(false)
const remote = props.api.meta?.isRemoteServer?.() ?? false
const toast = props.api.ui?.toast
const useRpc = computed(() => Boolean(props.rpcAvailable && hasGalleryRpc(props.api)))
let active = true

onBeforeUnmount(() => {
  active = false
})

const tagLookup = computed(() => new Map((props.tags ?? []).map((t) => [t.id, t])))
const itemTags = computed(() =>
  (props.item.tagIds ?? [])
    .map((id) => tagLookup.value.get(id))
    .filter((t): t is GalleryRpcTag => Boolean(t))
)

const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' })
const formattedModified = computed(() => {
  if (!props.item.modified) return ''
  const ts = Date.parse(props.item.modified)
  return Number.isFinite(ts) ? dateTime.format(ts) : props.item.modified
})

const filmstripItems = computed(() => {
  const list = props.items ?? []
  if (list.length <= 1) return []
  const idx = props.currentIndex ?? list.findIndex((entry) => entry.path === props.item.path)
  if (idx < 0) return []
  const start = Math.max(0, idx - 8)
  const end = Math.min(list.length, start + 17)
  return list.slice(start, end)
})

const positiveTokens = computed(() =>
  data.value?.positive ? splitPromptTokens(data.value.positive) : []
)
const negativeTokens = computed(() =>
  data.value?.negative ? splitPromptTokens(data.value.negative) : []
)

const copyableParams = computed(() =>
  formatCopyableParameters(data.value, props.item.width, props.item.height)
)

const standaloneWorkflowJson = computed(() => {
  if (data.value?.actions) return ''
  return data.value?.rawMetadata?.workflow || data.value?.rawMetadata?.prompt || ''
})

watch(
  () => props.item.note,
  (val) => {
    noteDraft.value = val ?? ''
  },
  { immediate: true }
)

watch(
  [() => props.instanceId, source],
  async (_, __, onCleanup) => {
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    data.value = undefined
    error.value = ''
    actionActive.value = false
    confirming.value = false
    reading.value = false
    if (props.item.kind !== 'image') return
    const { item, api } = props
    reading.value = true
    try {
      if (useRpc.value) {
        const detail = await galleryGetDetail(api, item.path)
        if (controller.signal.aborted) return
        const rpcDetails = fromRpcMetadata(detail.metadata)
        const rawMeta = detail.metadata.raw_metadata ?? {}
        let merged = rpcDetails
        if (Object.keys(rawMeta).length && typeof props.gallerySource?.describe === 'function') {
          try {
            const sourceDetails = props.gallerySource.describe(rawMeta, item.name)
            merged = {
              ...rpcDetails,
              ...sourceDetails,
              positive: sourceDetails.positive || rpcDetails.positive,
              negative: sourceDetails.negative || rpcDetails.negative,
              samples: sourceDetails.samples?.length ? sourceDetails.samples : rpcDetails.samples,
              models: sourceDetails.models?.length ? sourceDetails.models : rpcDetails.models,
              loras: sourceDetails.loras?.length ? sourceDetails.loras : rpcDetails.loras,
              sourceFormat:
                rpcDetails.sourceFormat && rpcDetails.sourceFormat !== 'none'
                  ? rpcDetails.sourceFormat
                  : sourceDetails.sourceFormat,
              raw: sourceDetails.raw || rpcDetails.raw,
              rawMetadata: rawMeta,
              nodeCount: sourceDetails.nodeCount ?? rpcDetails.nodeCount,
              nodeTypes: sourceDetails.nodeTypes?.length
                ? sourceDetails.nodeTypes
                : rpcDetails.nodeTypes,
              hasWorkflow: sourceDetails.hasWorkflow || rpcDetails.hasWorkflow
            }
          } catch {
            /* Keep Go-parsed details if app-specific parser fails on foreign format. */
          }
        }
        data.value = merged
        if (
          detail.file.width &&
          detail.file.height &&
          (detail.file.width !== item.width || detail.file.height !== item.height)
        ) {
          emit('updated', {
            path: item.path,
            width: detail.file.width,
            height: detail.file.height
          })
        }
        return
      }

      if (!/\.png$/i.test(item.name)) return
      if (item.size > 32 * 1024 * 1024) {
        error.value = 'PNG 元数据预览支持 32 MiB 以内的文件'
        return
      }
      const metadata = await api.fs.readPngMetadata(item.path, item.modified, controller.signal)
      if (!controller.signal.aborted) data.value = props.gallerySource.describe(metadata, item.name)
    } catch (reason) {
      if (!controller.signal.aborted) error.value = String(reason)
    } finally {
      if (!controller.signal.aborted) reading.value = false
    }
  },
  { immediate: true }
)

async function toggleFavorite() {
  if (!useRpc.value || busy.value) return
  const next = !props.item.favorite
  try {
    await gallerySetFavorite(props.api, [props.item.path], next)
    emit('updated', { path: props.item.path, favorite: next })
  } catch (reason) {
    toast?.exception('更新收藏失败', reason)
  }
}

async function saveNote() {
  if (!useRpc.value || savingNote.value) return
  const cleaned = noteDraft.value.trim()
  if (cleaned === (props.item.note ?? '')) return
  savingNote.value = true
  try {
    await gallerySetNote(props.api, props.item.path, cleaned)
    emit('updated', { path: props.item.path, note: cleaned })
  } catch (reason) {
    toast?.exception('保存备注失败', reason)
  } finally {
    savingNote.value = false
  }
}

async function copyImage() {
  if (copyingImage.value || props.item.kind !== 'image') return
  copyingImage.value = true
  try {
    await copyImageToClipboard(source.value)
    toast?.success('图片已复制到剪贴板', props.item.name)
  } catch (reason) {
    toast?.exception('复制图片失败', reason)
  } finally {
    copyingImage.value = false
  }
}

async function copyTextValue(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast?.success(`已复制${label}`, text.length > 60 ? text.slice(0, 60) + '…' : text)
  } catch (reason) {
    toast?.exception('复制失败', reason)
  }
}

function exportStandaloneWorkflow() {
  if (!standaloneWorkflowJson.value) return
  const stem = props.item.name.replace(/\.(png|webp|jpe?g)$/i, '') || 'workflow'
  let formatted = standaloneWorkflowJson.value
  try {
    formatted = JSON.stringify(JSON.parse(formatted), null, 2) + '\n'
  } catch {
    /* Keep original text. */
  }
  props.api.ui.downloadTextFile(`${stem}.json`, formatted, 'application/json;charset=utf-8')
  toast?.success('已导出工作流 JSON', `${stem}.json`)
}

function showInFolder() {
  try {
    props.api.shell?.showItemInFolder(props.item.path)
  } catch (reason) {
    toast?.exception('无法打开文件所在目录', reason)
  }
}

function onKey(event: KeyboardEvent) {
  if (
    busy.value ||
    actionActive.value ||
    confirming.value ||
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    (event.target instanceof Element &&
      event.target.closest('input,textarea,select,video,[contenteditable=true]'))
  )
    return
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    emit('move', event.key === 'ArrowLeft' ? -1 : 1)
  } else if (event.key === 'f' || event.key === 'F') {
    if (useRpc.value) {
      event.preventDefault()
      void toggleFavorite()
    }
  } else if (event.key === 'i' || event.key === 'I') {
    event.preventDefault()
    showInspector.value = !showInspector.value
  } else if (
    (event.key === 'c' || event.key === 'C') &&
    props.hasNext &&
    props.item.kind === 'image'
  ) {
    event.preventDefault()
    emit('compareNext')
  } else if (event.key === 'Delete') {
    event.preventDefault()
    confirming.value = true
  }
}

onMounted(() => {
  if (typeof window !== 'undefined') window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onKey)
})

async function act(action: 'trash' | 'download') {
  if (busy.value) return
  const { api, instanceId, item } = props
  const current = () => active && props.item.path === item.path && props.instanceId === instanceId
  busy.value = action
  try {
    if (action === 'trash') {
      confirming.value = false
      await api.fs.trash(item.path)
      toast?.success('已移至回收站', item.name)
      if (current()) emit('removed', item.path)
    } else {
      const local = await api.fs.downloadToLocal(item.path)
      if (local) toast?.success('已下载到本机', local)
    }
  } catch (reason) {
    toast?.exception(action === 'trash' ? '移至回收站失败' : '下载失败', reason)
  } finally {
    busy.value = ''
  }
}

const tagToneMap: Record<
  GalleryRpcTag['color'],
  'neutral' | 'info' | 'success' | 'warning' | 'danger'
> = {
  neutral: 'neutral',
  info: 'info',
  success: 'success',
  warning: 'warning',
  danger: 'danger'
}
</script>

<template>
  <Dialog
    visible
    modal
    maximizable
    :header="item.name"
    class="w-[min(92rem,96vw)]"
    @update:visible="!$event && !busy && !actionActive && emit('close')"
  >
    <div class="flex min-h-0 flex-col gap-3">
      <div
        class="output-preview grid min-w-0 gap-4"
        :class="showInspector ? 'lg:grid-cols-[minmax(0,1fr)_22rem]' : 'grid-cols-1'"
      >
        <OutputMedia
          :item="item"
          :source="source"
          :source-format="data?.sourceFormat"
          :has-previous="hasPrevious"
          :has-next="hasNext"
          :busy="!!busy || actionActive"
          @move="emit('move', $event)"
        >
          <template #toolbar>
            <span class="flex items-center gap-0.5 pl-1">
              <Button
                v-if="useRpc"
                size="small"
                text
                severity="secondary"
                icon="i-lucide-star"
                :class="item.favorite ? 'text-warning' : ''"
                :aria-label="item.favorite ? '取消收藏' : '收藏'"
                :title="item.favorite ? '取消收藏（F）' : '收藏（F）'"
                @click="toggleFavorite"
              />
              <Button
                v-if="item.kind === 'image'"
                size="small"
                text
                severity="secondary"
                icon="i-lucide-clipboard-copy"
                aria-label="复制图片到剪贴板"
                title="复制图片到剪贴板"
                :loading="copyingImage"
                @click="copyImage"
              />
              <Button
                v-if="item.kind === 'image' && hasNext"
                size="small"
                text
                severity="secondary"
                icon="i-lucide-columns-2"
                aria-label="与下一张对比"
                title="与下一张对比（C）"
                @click="emit('compareNext')"
              />
              <Button
                v-if="filmstripItems.length"
                size="small"
                text
                severity="secondary"
                icon="i-lucide-gallery-horizontal"
                :aria-pressed="showFilmstrip"
                aria-label="切换底部胶片条"
                title="切换底部胶片条"
                @click="showFilmstrip = !showFilmstrip"
              />
              <Button
                size="small"
                text
                severity="secondary"
                icon="i-lucide-panel-right"
                :aria-pressed="showInspector"
                aria-label="切换信息栏"
                title="切换信息栏（I）"
                @click="showInspector = !showInspector"
              />
            </span>
          </template>
        </OutputMedia>

        <aside
          v-if="showInspector"
          class="output-info min-h-0 min-w-0 space-y-4 overflow-auto lg:max-h-[calc(54vh+2.25rem)]"
          aria-label="产出物信息"
        >
          <!-- 收藏、标签与备注 -->
          <section v-if="useRpc" class="space-y-2.5 rounded-lg bg-surface-subtle p-3">
            <div class="flex flex-wrap items-center gap-1.5">
              <KanoBadge
                v-for="tag in itemTags"
                :key="tag.id"
                :label="tag.name"
                :tone="tagToneMap[tag.color]"
                size="xs"
              />
              <Button
                size="small"
                text
                severity="secondary"
                icon="i-lucide-tag"
                :label="itemTags.length ? '编辑标签' : '添加标签'"
                @click="emit('manageTags', item)"
              />
            </div>
            <InputText
              v-model="noteDraft"
              size="small"
              class="w-full"
              placeholder="添加备注，回车或失焦保存…"
              aria-label="图片备注"
              :disabled="savingNote"
              @blur="saveNote"
              @keydown.enter="($event.target as HTMLInputElement)?.blur()"
            />
          </section>

          <p v-if="reading" role="status" class="kano-field-hint">正在读取生成参数…</p>
          <p v-if="error" role="alert" class="break-words text-sm text-danger">{{ error }}</p>

          <!-- 正/负提示词（支持词条胶囊与原文切换） -->
          <template
            v-for="field in [
              { key: 'positive' as const, label: '正向提示词', tokens: positiveTokens },
              { key: 'negative' as const, label: '负向提示词', tokens: negativeTokens }
            ]"
            :key="field.key"
          >
            <section v-if="data?.[field.key]" class="rounded-lg bg-surface-subtle p-3">
              <div class="flex items-center justify-between gap-2">
                <h3 class="kano-field-label">{{ field.label }}</h3>
                <div class="flex items-center gap-1">
                  <SegmentedControl
                    v-if="field.tokens.length > 1"
                    v-model="promptView"
                    :options="promptViewOptions"
                    :label="field.label + '显示方式'"
                    variant="inline"
                    size="xs"
                  />
                  <CopyButton :label="'复制' + field.label" :text="data[field.key]" />
                </div>
              </div>

              <div
                v-if="promptView === 'tokens' && field.tokens.length > 1"
                class="mt-2 flex max-h-44 flex-wrap gap-1.5 overflow-auto"
              >
                <span
                  v-for="(token, idx) in field.tokens"
                  :key="idx + ':' + token"
                  class="inline-flex max-w-full items-center gap-1 rounded-md border border-border-light bg-surface-workspace px-2 py-0.5 text-xs"
                >
                  <button
                    type="button"
                    class="min-w-0 truncate text-left text-text-base hover:text-text-link"
                    :title="'点击复制：' + token"
                    @click="copyTextValue(token, '词条')"
                  >
                    {{ token }}
                  </button>
                  <button
                    v-if="useRpc"
                    type="button"
                    class="shrink-0 text-text-muted hover:text-text-base"
                    :aria-label="'在图库搜索 ' + stripPromptTokenWeight(token)"
                    :title="'在图库中搜索：' + stripPromptTokenWeight(token)"
                    @click="emit('searchToken', stripPromptTokenWeight(token))"
                  >
                    <span class="i-lucide-search size-3" aria-hidden="true" />
                  </button>
                </span>
              </div>
              <p
                v-else
                tabindex="0"
                class="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words text-sm"
              >
                {{ data[field.key] }}
              </p>
            </section>
          </template>

          <!-- 采样与生成参数 -->
          <div v-for="sample in data?.samples" :key="sample.title">
            <h3 class="kano-field-label">{{ sample.title }}</h3>
            <dl class="mt-2 grid grid-cols-2 gap-1.5 text-sm">
              <button
                v-for="entry in sample.values"
                :key="entry.label"
                type="button"
                class="min-w-0 rounded-md bg-surface-subtle px-2 py-1.5 text-left transition-colors hover:bg-bg-hover"
                :title="'点击复制 ' + entry.label + '：' + entry.value"
                @click="copyTextValue(entry.value, entry.label)"
              >
                <dt class="text-xs text-text-secondary">{{ entry.label }}</dt>
                <dd class="break-all font-mono text-xs tabular-nums">{{ entry.value }}</dd>
              </button>
            </dl>
          </div>

          <!-- 引用模型 -->
          <div v-if="data?.models?.length">
            <h3 class="kano-field-label">引用模型</h3>
            <ul class="mt-2 space-y-1.5">
              <li
                v-for="name in data.models"
                :key="name"
                class="flex min-w-0 items-center gap-1 rounded-md bg-surface-subtle px-2 py-1"
              >
                <button
                  type="button"
                  class="min-w-0 flex-1 truncate text-left font-mono text-xs text-text-base hover:text-text-link"
                  :title="useRpc ? '在图库筛选同款模型：' + name : name"
                  @click="useRpc && emit('filterModel', name)"
                >
                  {{ name }}
                </button>
                <Button
                  v-if="gallerySource.openModelMarket"
                  size="small"
                  text
                  severity="secondary"
                  icon="i-lucide-store"
                  :aria-label="'在模型市场搜索 ' + name"
                  title="在模型市场搜索"
                  @click="gallerySource.openModelMarket(name.split('/').pop() || name)"
                />
                <CopyButton :label="'复制模型路径 ' + name" :text="name" class="shrink-0" />
              </li>
            </ul>
          </div>

          <!-- LoRA 列表 -->
          <div v-if="data?.loras?.length">
            <h3 class="kano-field-label">LoRA</h3>
            <ul class="mt-2 space-y-1.5">
              <li
                v-for="lora in data.loras"
                :key="lora.name"
                class="flex min-w-0 items-center gap-1.5 rounded-md bg-surface-subtle px-2 py-1"
              >
                <button
                  type="button"
                  class="min-w-0 flex-1 truncate text-left font-mono text-xs text-text-base hover:text-text-link"
                  :title="useRpc ? '在图库筛选同款 LoRA：' + lora.name : lora.name"
                  @click="useRpc && emit('filterModel', lora.name)"
                >
                  {{ lora.name }}
                </button>
                <KanoBadge v-if="lora.weight" :label="lora.weight" size="xs" />
                <Button
                  v-if="gallerySource.openModelMarket"
                  size="small"
                  text
                  severity="secondary"
                  icon="i-lucide-store"
                  :aria-label="'在模型市场搜索 ' + lora.name"
                  title="在模型市场搜索"
                  @click="gallerySource.openModelMarket(lora.name.split('/').pop() || lora.name)"
                />
                <CopyButton :label="'复制 LoRA ' + lora.name" :text="lora.name" class="shrink-0" />
              </li>
            </ul>
          </div>

          <p
            v-if="
              !reading &&
              !error &&
              !data?.positive &&
              !data?.negative &&
              !data?.samples?.length &&
              !data?.models?.length &&
              !data?.loras?.length &&
              !data?.actions &&
              !data?.raw
            "
            class="kano-field-hint"
          >
            此文件没有可读取的生成参数。
          </p>

          <!-- 第三层渐进披露：技术信息 -->
          <Disclosure title="技术信息" variant="subtle">
            <div class="space-y-2.5 text-xs">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0 flex-1">
                  <p class="text-text-secondary">文件路径</p>
                  <p class="break-all font-mono text-text-base">{{ item.path }}</p>
                </div>
                <CopyButton label="复制文件路径" :text="item.path" class="shrink-0" />
              </div>
              <div v-if="formattedModified" class="flex justify-between gap-2">
                <span class="text-text-secondary">修改时间</span>
                <span class="tabular-nums">{{ formattedModified }}</span>
              </div>
              <div v-if="sourceFormatLabel(data?.sourceFormat)" class="flex justify-between gap-2">
                <span class="text-text-secondary">参数格式</span>
                <span>{{ sourceFormatLabel(data?.sourceFormat) }}</span>
              </div>
              <div v-if="data?.nodeCount" class="flex justify-between gap-2">
                <span class="text-text-secondary">ComfyUI 节点数</span>
                <span class="tabular-nums">{{ data.nodeCount }}</span>
              </div>
              <div v-if="data?.nodeTypes?.length" class="space-y-1">
                <p class="text-text-secondary">节点类型</p>
                <p class="break-words font-mono text-[11px] text-text-secondary">
                  {{ data.nodeTypes.join(', ') }}
                </p>
              </div>
              <div v-if="data?.raw" class="space-y-1">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-text-secondary">原始生成参数</span>
                  <CopyButton label="复制原始生成参数" :text="data.raw" />
                </div>
                <pre
                  class="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md bg-surface-workspace p-2 font-mono text-[11px]"
                  >{{ data.raw }}</pre>
              </div>
              <div v-if="data?.rawMetadata?.prompt" class="space-y-1">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-text-secondary">原始 API Prompt JSON</span>
                  <CopyButton label="复制 API Prompt" :text="data.rawMetadata.prompt" />
                </div>
                <pre
                  class="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md bg-surface-workspace p-2 font-mono text-[11px]"
                  >{{ data.rawMetadata.prompt }}</pre>
              </div>
            </div>
          </Disclosure>
        </aside>
      </div>

      <!-- 底部胶片缩略图条 -->
      <div
        v-if="showFilmstrip && filmstripItems.length"
        aria-label="附近图片"
        class="flex items-center gap-1.5 overflow-x-auto border-t border-border-light pt-2.5"
      >
        <button
          v-for="entry in filmstripItems"
          :key="entry.path"
          type="button"
          :aria-label="entry.name"
          :title="entry.name"
          :aria-current="entry.path === item.path ? 'true' : undefined"
          class="relative size-12 shrink-0 overflow-hidden rounded-md border transition-colors"
          :class="
            entry.path === item.path
              ? 'border-action-bg ring-2 ring-action-bg/60'
              : 'border-border-light opacity-70 hover:opacity-100'
          "
          @click="emit('jump', entry.path)"
        >
          <img
            v-if="entry.kind === 'image'"
            :src="api.fs.mediaFileUrl(entry.path, entry.modified, 'thumbnail')"
            alt=""
            loading="lazy"
            class="size-full object-cover"
          />
          <span v-else class="grid size-full place-items-center bg-surface-subtle">
            <span class="i-lucide-film size-4 text-text-muted" aria-hidden="true" />
          </span>
        </button>
      </div>
    </div>

    <template #footer>
      <div class="flex w-full flex-wrap items-center justify-end gap-2">
        <Button
          class="mr-auto"
          severity="danger"
          text
          icon="i-lucide-trash-2"
          label="移至回收站"
          :disabled="!!busy || actionActive"
          @click="confirming = true"
        />
        <Button
          v-if="useRpc"
          severity="secondary"
          text
          icon="i-lucide-pencil"
          label="重命名"
          :disabled="!!busy || actionActive"
          @click="emit('rename', item)"
        />
        <Button
          v-if="useRpc"
          severity="secondary"
          text
          icon="i-lucide-folder-input"
          label="移动"
          :disabled="!!busy || actionActive"
          @click="emit('moveToFolder', item)"
        />
        <Button
          v-if="item.kind === 'image'"
          severity="secondary"
          text
          icon="i-lucide-git-compare"
          label="设为对比 A"
          :disabled="!!busy || actionActive"
          @click="emit('pinCompare', item)"
        />
        <Button
          v-if="copyableParams"
          severity="secondary"
          icon="i-lucide-copy"
          label="复制参数"
          :disabled="!!busy || actionActive"
          @click="copyTextValue(copyableParams, '生成参数')"
        />
        <Button
          v-if="!remote && Boolean(api.shell)"
          severity="secondary"
          icon="i-lucide-folder-open"
          label="在文件夹中显示"
          :disabled="!!busy || actionActive"
          @click="showInFolder"
        />
        <Button
          v-if="remote"
          severity="secondary"
          icon="i-lucide-download"
          label="下载到本机"
          :loading="busy === 'download'"
          :disabled="!!busy || actionActive"
          @click="act('download')"
        />
        <Button
          v-if="standaloneWorkflowJson"
          severity="secondary"
          icon="i-lucide-file-code"
          label="导出工作流 JSON"
          :disabled="!!busy || actionActive"
          @click="exportStandaloneWorkflow"
        />
        <component
          :is="data.actions"
          v-if="data?.actions"
          :disabled="!!busy || confirming"
          :image-path="item.kind === 'image' ? item.path : undefined"
          :image-name="item.name"
          @active="actionActive = $event"
          @close="emit('close')"
        />
      </div>
    </template>
  </Dialog>

  <ConfirmDialog
    v-model:visible="confirming"
    title="移至回收站"
    :message="item.name + '\n\n可从执行机器的回收站恢复。'"
    confirm-text="移至回收站"
    type="danger"
    @confirm="act('trash')"
  />
</template>

<style scoped>
@media (min-width: 64rem) {
  :global(.p-dialog-maximized) .output-preview {
    height: 100%;
    grid-template-rows: minmax(0, 1fr);
  }
  :global(.p-dialog-maximized) .output-info {
    max-height: none;
  }
}
</style>
