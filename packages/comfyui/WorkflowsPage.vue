<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import {
  ActionMenu,
  BreadcrumbBar,
  Button,
  Checkbox,
  ConfirmDialog,
  DataList,
  DataRow,
  Dialog,
  EmptyState,
  FilterBar,
  FilterChip,
  InputText,
  KanoBadge,
  KanoIcon,
  PageShell,
  SearchInput,
  SegmentedControl,
  Select,
  SkeletonCard,
  Textarea,
  resolvePath
} from '@syncshio/kano-plugin-sdk/host'
import { readWorkflowFile, type Workflow } from './workflow'
import { workflowModels } from './workflow-models'
import { formatFileSize } from '@syncshio/kano-plugin-sdk'
import {
  buildWorkflowDependencyBundle,
  createWorkflowFolder,
  duplicateWorkflowFile,
  importWorkflow,
  listWorkflowDirectory,
  loadWorkflowMeta,
  moveWorkflowMetaKey,
  normalizeTagsInput,
  readSavedWorkflow,
  renameWorkflowEntry,
  saveWorkflowMeta,
  workflowDirectory,
  workflowRelativeKey,
  type WorkflowMetaEntry,
  type WorkflowMetaMap
} from './workflow-library'
import { workflowBasePath, workflowExtensionConfig } from './workflow-service'
import WorkflowPreviewDialog from './WorkflowPreviewDialog.vue'

type Entry = Awaited<ReturnType<typeof listWorkflowDirectory>>[number]
const props = defineProps<{ api: PluginApi; app: AppInstance }>()
const root = computed(() => workflowDirectory(props.app))
const folders = ref<string[]>([])
const crumbs = computed(() => [
  { label: '工作流目录', path: root.value },
  ...folders.value.map((label, i) => ({
    label,
    path: folders.value
      .slice(0, i + 1)
      .reduce((parent, part) => resolvePath(parent, part), root.value)
  }))
])
const currentDirectory = computed(() => crumbs.value.at(-1)!.path)

const picker = ref<HTMLInputElement>()
const importing = ref(false)
const busyAction = ref('')
const metaMap = shallowRef<WorkflowMetaMap>({})
const viewMode = ref<'list' | 'grid'>('list')
const viewOptions = [
  { value: 'list', label: '列表' },
  { value: 'grid', label: '卡片' }
]
const sortBy = ref<'modified' | 'name' | 'size'>('modified')
const sortOptions = [
  { value: 'modified', label: '最近修改' },
  { value: 'name', label: '名称 A→Z' },
  { value: 'size', label: '文件大小' }
]
const favoritesOnly = ref(false)
const activeTag = ref('')
const batchMode = ref(false)
const selectedPaths = ref<Set<string>>(new Set())
const batchMoveFolder = ref('')
const batchBusy = ref(false)
const dropFolderPath = ref('')

const folderChoices = computed(() =>
  entries.value
    .filter((entry) => entry.is_dir)
    .map((entry) => ({ label: entry.name, value: entry.name }))
)
const selectedWorkflowEntries = computed(() =>
  entries.value.filter((entry) => !entry.is_dir && selectedPaths.value.has(entry.path))
)

function toggleBatchSelect(path: string) {
  const next = new Set(selectedPaths.value)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  selectedPaths.value = next
}

async function moveWorkflowsToSubfolder(targets: Entry[], folderName: string) {
  if (!targets.length || !folderName || batchBusy.value) return
  batchBusy.value = true
  error.value = ''
  let moved = 0
  let nextMeta = { ...metaMap.value }
  try {
    const destDir = resolvePath(currentDirectory.value, folderName)
    for (const item of targets) {
      if (item.is_dir) continue
      const destPath = resolvePath(destDir, item.name)
      if (await props.api.fs.exists(destPath)) continue
      await props.api.fs.rename(item.path, destPath)
      const oldKey = entryKey(item)
      const newKey = workflowRelativeKey([...folders.value, folderName], item.name)
      nextMeta = moveWorkflowMetaKey(nextMeta, oldKey, newKey, false)
      moved++
    }
    await persistMeta(nextMeta)
    selectedPaths.value = new Set()
    batchMoveFolder.value = ''
    await refresh()
    if (moved > 0) props.api.ui.toast.success(`已归档 ${moved} 个工作流至「${folderName}」`)
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    batchBusy.value = false
  }
}

async function batchTrashSelected() {
  const targets = selectedWorkflowEntries.value
  if (!targets.length || batchBusy.value) return
  const ok = await props.api.ui.confirm({
    title: `移至回收站（${targets.length} 个工作流）？`,
    message: `将把选中的 ${targets.length} 个工作流文件移至系统回收站。`,
    type: 'danger',
    confirmText: '移至回收站'
  })
  if (!ok) return
  batchBusy.value = true
  let removedCount = 0
  const nextMeta = { ...metaMap.value }
  try {
    for (const item of targets) {
      await props.api.fs.trash(item.path)
      delete nextMeta[entryKey(item)]
      removedCount++
    }
    await persistMeta(nextMeta)
    selectedPaths.value = new Set()
    batchMode.value = false
    await refresh()
    props.api.ui.toast.success(`已将 ${removedCount} 个工作流移至回收站`)
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    batchBusy.value = false
  }
}

function onEntryDragStart(entry: Entry, event: DragEvent) {
  if (entry.is_dir) return
  event.dataTransfer?.setData('application/x-kano-workflow', entry.path)
}

function onFolderDrop(folder: Entry, event: DragEvent) {
  dropFolderPath.value = ''
  if (!folder.is_dir) return
  const draggedPath = event.dataTransfer?.getData('application/x-kano-workflow')
  if (!draggedPath) return
  event.preventDefault()
  event.stopPropagation()
  const targets =
    selectedPaths.value.has(draggedPath) && selectedWorkflowEntries.value.length
      ? selectedWorkflowEntries.value
      : entries.value.filter((entry) => entry.path === draggedPath)
  void moveWorkflowsToSubfolder(targets, folder.name)
}

function entryKey(entry: Pick<Entry, 'name'>): string {
  return workflowRelativeKey(folders.value, entry.name)
}
function entryMeta(entry: Pick<Entry, 'name'>): WorkflowMetaEntry {
  return metaMap.value[entryKey(entry)] ?? {}
}

async function persistMeta(next: WorkflowMetaMap) {
  metaMap.value = next
  try {
    await saveWorkflowMeta(props.api, props.app.id, next)
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function receive(files: File[]) {
  if (importing.value || removing.value || !files.length) return
  const current = generation
  const directory = currentDirectory.value
  const api = props.api
  importing.value = true
  error.value = ''
  const failed: string[] = []
  let importedCount = 0
  try {
    for (const file of files) {
      if (current !== generation) return
      try {
        const workflow = await readWorkflowFile(file)
        if (current !== generation) return
        await importWorkflow(api, directory, workflow)
        importedCount++
      } catch (reason) {
        failed.push(`${file.name}：${reason instanceof Error ? reason.message : String(reason)}`)
      }
    }
    if (current !== generation) return
    if (importedCount > 0) await refresh()
    if (failed.length) error.value = failed.join('；')
  } finally {
    importing.value = false
  }
}
function picked(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  void receive(files)
}
function drag(event: DragEvent) {
  if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
}
function drop(event: DragEvent) {
  if (!event.dataTransfer?.files.length) return
  event.preventDefault()
  event.stopPropagation()
  void receive(Array.from(event.dataTransfer.files))
}

const entries = shallowRef<Entry[]>([])
const query = ref('')
const search = computed(() => query.value.trim().toLowerCase())

const allTags = computed(() => {
  const tags = new Set<string>()
  for (const entry of entries.value) {
    if (entry.is_dir) continue
    for (const tag of entryMeta(entry).tags ?? []) tags.add(tag)
  }
  return [...tags].sort()
})

const favoriteCount = computed(
  () => entries.value.filter((entry) => !entry.is_dir && entryMeta(entry).favorite).length
)

const hasFilter = computed(() => Boolean(search.value || favoritesOnly.value || activeTag.value))

const visibleEntries = computed(() =>
  entries.value
    .filter((entry) => {
      const meta = entry.is_dir ? undefined : entryMeta(entry)
      if (favoritesOnly.value && (entry.is_dir || !meta?.favorite)) return false
      if (activeTag.value && (entry.is_dir || !meta?.tags?.includes(activeTag.value))) return false
      if (!search.value) return true
      if (entry.name.toLowerCase().includes(search.value)) return true
      if (meta?.tags?.some((tag) => tag.toLowerCase().includes(search.value))) return true
      if (meta?.note?.toLowerCase().includes(search.value)) return true
      if (meta?.modelSummary?.toLowerCase().includes(search.value)) return true
      return false
    })
    .sort((a, b) => {
      const dirDiff = Number(b.is_dir) - Number(a.is_dir)
      if (dirDiff !== 0) return dirDiff
      if (sortBy.value === 'modified') {
        const diff = (Date.parse(b.mod_time || '') || 0) - (Date.parse(a.mod_time || '') || 0)
        if (diff !== 0) return diff
      } else if (sortBy.value === 'size') {
        const diff = (b.size ?? 0) - (a.size ?? 0)
        if (diff !== 0) return diff
      }
      return a.name.localeCompare(b.name, undefined, { numeric: true })
    })
)

const preview = shallowRef<Workflow>()
const previewKey = ref('')
const previewMode = ref<'preview' | 'run'>('preview')
const target = shallowRef<Entry>()
const removing = ref('')
const loading = ref(false)
const hasLoaded = ref(false)
const opening = ref('')
const error = ref('')
let generation = 0
let lastLoadedAppId = ''
const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
function modified(value: string) {
  const time = Date.parse(value)
  return Number.isFinite(time) ? dateTime.format(time) : value
}

// Inline dialogs: new folder, rename, edit tags/note
const folderDialogOpen = ref(false)
const newFolderName = ref('')
const renameTarget = shallowRef<Entry>()
const renameInput = ref('')
const metaDialogTarget = shallowRef<Entry>()
const metaTagsInput = ref('')
const metaNoteInput = ref('')

watch(
  [() => props.app.id, root],
  ([nextAppId]) => {
    if (nextAppId !== lastLoadedAppId) {
      hasLoaded.value = false
      entries.value = []
      lastLoadedAppId = nextAppId
    }
    folders.value = []
    favoritesOnly.value = false
    activeTag.value = ''
    void loadWorkflowMeta(props.api, props.app.id).then((loaded) => {
      metaMap.value = loaded
    })
  },
  { flush: 'sync', immediate: true }
)
watch(
  folders,
  () => {
    query.value = ''
    activeTag.value = ''
    void refresh({ keepData: hasLoaded.value })
  },
  { immediate: true }
)
onActivated(() => {
  if (hasLoaded.value) void refresh({ keepData: true, silent: true })
})
onBeforeUnmount(() => generation++)

async function refresh(options?: { keepData?: boolean; silent?: boolean }) {
  const current = ++generation
  const silent = options?.silent ?? false
  if (!silent) {
    opening.value = ''
    removing.value = ''
    target.value = undefined
    preview.value = undefined
    previewKey.value = ''
  }
  if (!options?.keepData) entries.value = []
  error.value = ''
  if (!silent) loading.value = true
  try {
    const rows = await listWorkflowDirectory(props.api, root.value, folders.value)
    if (current === generation) {
      entries.value = rows
      hasLoaded.value = true
    }
  } catch (reason) {
    if (current === generation && !silent) error.value = String(reason)
  } finally {
    if (!silent && current === generation) loading.value = false
  }
}

async function open(item: Entry, initialMode: 'preview' | 'run' = 'preview') {
  if (removing.value) return
  if (item.is_dir) {
    folders.value = [...folders.value, item.name]
    return
  }
  const current = ++generation
  opening.value = item.path
  error.value = ''
  try {
    const value = await readSavedWorkflow(props.api, item.path, item.name)
    if (current === generation) {
      previewMode.value = initialMode
      preview.value = value
      previewKey.value = entryKey(item)
      // Cache lightweight node count and primary model summary for richer card previews.
      const models = workflowModels(value)
      const modelSummary = models[0]?.name
        .split(/[\\/]/)
        .pop()
        ?.replace(/\.[^.]+$/, '')
      const prev = metaMap.value[previewKey.value] ?? {}
      if (
        prev.nodeCount !== value.nodes.length ||
        (modelSummary && prev.modelSummary !== modelSummary)
      ) {
        void persistMeta({
          ...metaMap.value,
          [previewKey.value]: {
            ...prev,
            nodeCount: value.nodes.length,
            ...(modelSummary ? { modelSummary } : {})
          }
        })
      }
    }
  } catch (reason) {
    if (current === generation) error.value = String(reason)
  } finally {
    if (current === generation) opening.value = ''
  }
}

async function remove() {
  const item = target.value
  if (!item || item.is_dir || removing.value) return
  const current = ++generation
  target.value = undefined
  opening.value = ''
  removing.value = item.path
  error.value = ''
  try {
    await props.api.fs.trash(item.path)
    if (current === generation) {
      entries.value = entries.value.filter((entry) => entry.path !== item.path)
      const key = entryKey(item)
      if (Object.hasOwn(metaMap.value, key)) {
        const next = { ...metaMap.value }
        delete next[key]
        void persistMeta(next)
      }
    }
  } catch (reason) {
    if (current === generation) error.value = String(reason)
  } finally {
    if (current === generation) removing.value = ''
  }
}

function toggleFavorite(entry: Entry) {
  if (entry.is_dir) return
  const key = entryKey(entry)
  const current = metaMap.value[key] ?? {}
  void persistMeta({
    ...metaMap.value,
    [key]: { ...current, favorite: !current.favorite }
  })
}

async function submitNewFolder() {
  if (!newFolderName.value.trim() || busyAction.value) return
  busyAction.value = 'mkdir'
  error.value = ''
  try {
    await createWorkflowFolder(props.api, currentDirectory.value, newFolderName.value)
    folderDialogOpen.value = false
    newFolderName.value = ''
    await refresh()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busyAction.value = ''
  }
}

function startRename(entry: Entry) {
  renameTarget.value = entry
  renameInput.value = entry.is_dir ? entry.name : entry.name.replace(/\.json$/i, '')
}

async function submitRename() {
  const item = renameTarget.value
  if (!item || !renameInput.value.trim() || busyAction.value) return
  busyAction.value = 'rename'
  error.value = ''
  try {
    const oldKey = entryKey(item)
    const renamed = await renameWorkflowEntry(
      props.api,
      currentDirectory.value,
      item.name,
      renameInput.value,
      item.is_dir
    )
    renameTarget.value = undefined
    const newKey = workflowRelativeKey(folders.value, renamed.name)
    await persistMeta(moveWorkflowMetaKey(metaMap.value, oldKey, newKey, item.is_dir))
    await refresh()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busyAction.value = ''
  }
}

function startEditMeta(entry: Entry) {
  metaDialogTarget.value = entry
  const meta = entryMeta(entry)
  metaTagsInput.value = (meta.tags ?? []).join(', ')
  metaNoteInput.value = meta.note ?? ''
}

async function submitEditMeta() {
  const item = metaDialogTarget.value
  if (!item) return
  const key = entryKey(item)
  const current = metaMap.value[key] ?? {}
  const tags = normalizeTagsInput(metaTagsInput.value)
  const note = metaNoteInput.value.trim() || undefined
  metaDialogTarget.value = undefined
  await persistMeta({
    ...metaMap.value,
    [key]: { ...current, tags, note }
  })
}

async function duplicateEntry(entry: Entry) {
  if (entry.is_dir || busyAction.value) return
  busyAction.value = 'duplicate'
  error.value = ''
  try {
    await duplicateWorkflowFile(props.api, currentDirectory.value, entry.path, entry.name)
    await refresh()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busyAction.value = ''
  }
}

async function exportDependencyBundle(entry: Entry) {
  if (entry.is_dir || busyAction.value) return
  busyAction.value = 'export'
  error.value = ''
  try {
    const wf = await readSavedWorkflow(props.api, entry.path, entry.name)
    const installed = props.api.extensions
      ? await props.api.extensions
          .defaultScan({ ...props.app, path: workflowBasePath(props.app) }, workflowExtensionConfig)
          .catch(() => [])
      : []
    const bundle = buildWorkflowDependencyBundle(wf, installed)
    const stem = entry.name.replace(/\.json$/i, '') || 'workflow'
    props.api.ui.downloadTextFile(
      `${stem}.kano-workflow-bundle.json`,
      JSON.stringify(bundle, null, 2) + '\n',
      'application/json;charset=utf-8'
    )
    props.api.ui.toast?.success('已导出工作流依赖包', `${stem}.kano-workflow-bundle.json`)
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busyAction.value = ''
  }
}

function handleSetCover(fullPath: string) {
  if (!previewKey.value) return
  const key = previewKey.value
  const current = metaMap.value[key] ?? {}
  void persistMeta({ ...metaMap.value, [key]: { ...current, coverPath: fullPath } })
  props.api.ui.toast?.success('已更新工作流封面')
}

function clearCover(entry: Entry) {
  const key = entryKey(entry)
  const current = metaMap.value[key]
  if (!current?.coverPath) return
  const updated = { ...current }
  delete updated.coverPath
  void persistMeta({ ...metaMap.value, [key]: updated })
}

function entryMenuItems(entry: Entry) {
  if (entry.is_dir) {
    return [{ id: 'rename', label: '重命名文件夹', icon: 'i-lucide-pencil' }]
  }
  const meta = entryMeta(entry)
  return [
    { id: 'meta', label: '编辑标签与备注', icon: 'i-lucide-tag' },
    { id: 'rename', label: '重命名', icon: 'i-lucide-pencil' },
    { id: 'duplicate', label: '创建副本', icon: 'i-lucide-copy' },
    { id: 'export-bundle', label: '导出依赖清单包', icon: 'i-lucide-package' },
    ...(meta.coverPath
      ? [{ id: 'clear-cover', label: '清除封面图', icon: 'i-lucide-image-off' }]
      : [])
  ]
}

function runEntryMenu(entry: Entry, actionId: string) {
  if (actionId === 'rename') startRename(entry)
  else if (actionId === 'meta') startEditMeta(entry)
  else if (actionId === 'duplicate') void duplicateEntry(entry)
  else if (actionId === 'export-bundle') void exportDependencyBundle(entry)
  else if (actionId === 'clear-cover') clearCover(entry)
}

function coverThumbUrl(entry: Entry): string {
  const cover = entryMeta(entry).coverPath
  if (!cover || !props.api.fs.mediaFileUrl) return ''
  return props.api.fs.mediaFileUrl(cover, undefined, 'thumbnail')
}

function clearAllFilters() {
  query.value = ''
  favoritesOnly.value = false
  activeTag.value = ''
}
</script>
<template>
  <PageShell title="工作流" @dragover="drag" @drop="drop">
    <template #actions>
      <input ref="picker" type="file" accept=".json,.png" multiple hidden @change="picked" />
      <Button
        icon="i-lucide-folder-plus"
        label="新建文件夹"
        severity="secondary"
        :disabled="!!removing || importing || !!busyAction"
        @click="folderDialogOpen = true"
      />
      <Button
        icon="i-lucide-refresh-cw"
        :label="error ? '重新读取目录' : '刷新'"
        severity="secondary"
        :disabled="!!removing || importing"
        :loading="loading"
        @click="refresh({ keepData: hasLoaded })"
      />
      <Button
        label="导入工作流文件"
        title="选择一个或多个 JSON / PNG 文件，也可直接拖入此页面"
        icon="i-lucide-file-input"
        :disabled="!!removing || importing"
        :loading="importing"
        @click="picker?.click()"
      />
    </template>
    <template #toolbar>
      <BreadcrumbBar
        :items="crumbs"
        label="工作流目录"
        :disabled="!!removing || importing"
        @navigate="
          folders = folders.slice(
            0,
            crumbs.findIndex((c) => c.path === $event.path)
          )
        "
      />
      <FilterBar>
        <template #leading>
          <SearchInput
            v-model="query"
            width="w-full"
            class="min-w-36 max-w-64 flex-1"
            placeholder="搜索文件名、标签或备注"
            aria-label="搜索工作流文件名"
          />
        </template>
        <FilterChip
          v-if="favoriteCount > 0 || favoritesOnly"
          label="已收藏"
          icon="i-lucide-star"
          :count="favoriteCount"
          :active="favoritesOnly"
          @click="favoritesOnly = !favoritesOnly"
        />
        <FilterChip
          v-for="tag in allTags"
          :key="tag"
          :label="tag"
          :active="activeTag === tag"
          @click="activeTag = activeTag === tag ? '' : tag"
        />
        <template #trailing>
          <Select
            v-model="sortBy"
            :options="sortOptions"
            option-label="label"
            option-value="value"
            size="small"
            aria-label="工作流排序方式"
            class="kano-select-adaptive"
          />
          <Button
            size="small"
            :severity="batchMode ? 'primary' : 'secondary'"
            :text="!batchMode"
            icon="i-lucide-check-square"
            :label="batchMode ? '退出整理' : '批量整理'"
            @click="((batchMode = !batchMode), (selectedPaths = new Set()))"
          />
          <SegmentedControl
            v-model="viewMode"
            :options="viewOptions"
            label="视图方式"
            variant="inline"
            size="xs"
          />
        </template>
      </FilterBar>
      <div
        v-if="batchMode"
        class="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-border-light bg-surface-subtle/70 px-3 py-2 text-xs"
        role="region"
        aria-label="批量整理工作流"
      >
        <span class="tabular-nums text-text-secondary">
          已选 {{ selectedWorkflowEntries.length }} 个工作流
        </span>
        <Button
          size="small"
          text
          severity="secondary"
          label="全选当前页"
          @click="
            selectedPaths = new Set(visibleEntries.filter((e) => !e.is_dir).map((e) => e.path))
          "
        />
        <div v-if="folderChoices.length" class="ml-auto flex items-center gap-1.5">
          <Select
            v-model="batchMoveFolder"
            :options="folderChoices"
            option-label="label"
            option-value="value"
            size="small"
            placeholder="移动到子目录…"
            aria-label="选择目标子目录"
            class="kano-select-adaptive"
          />
          <Button
            size="small"
            severity="secondary"
            label="移动"
            :loading="batchBusy"
            :disabled="!selectedWorkflowEntries.length || !batchMoveFolder || batchBusy"
            @click="moveWorkflowsToSubfolder(selectedWorkflowEntries, batchMoveFolder)"
          />
        </div>
        <Button
          size="small"
          severity="danger"
          text
          icon="i-lucide-trash-2"
          label="移至回收站"
          :class="!folderChoices.length && 'ml-auto'"
          :loading="batchBusy"
          :disabled="!selectedWorkflowEntries.length || batchBusy"
          @click="batchTrashSelected"
        />
      </div>
    </template>

    <p v-if="error" role="alert" class="mb-3 break-words text-sm text-danger">{{ error }}</p>
    <div v-if="loading" role="status" aria-label="正在读取工作流" class="space-y-2">
      <SkeletonCard v-for="n in 3" :key="n" decorative :lines="1" />
    </div>

    <!-- 列表视图 -->
    <DataList v-else-if="visibleEntries.length && viewMode === 'list'" aria-label="工作流文件">
      <DataRow
        v-for="entry in visibleEntries"
        :key="entry.path"
        class="relative transition-colors hover:bg-bg-hover"
        :actions-open="opening === entry.path || removing === entry.path"
      >
        <template #leading>
          <img
            v-if="!entry.is_dir && coverThumbUrl(entry)"
            :src="coverThumbUrl(entry)"
            alt=""
            class="size-8 shrink-0 rounded-md object-cover"
          />
          <KanoIcon
            v-else
            :name="entry.is_dir ? 'i-lucide-folder' : 'i-lucide-workflow'"
            class="text-text-secondary"
          />
        </template>
        <Button
          unstyled
          class="w-full min-w-0 text-left after:absolute after:inset-0"
          :title="entry.name"
          :aria-label="(entry.is_dir ? '打开目录 ' : '预览 ') + entry.name"
          :disabled="!!removing || importing"
          @click="open(entry)"
        >
          <span class="flex flex-wrap items-center gap-1.5">
            <span class="kano-field-label truncate">{{ entry.name }}</span>
            <KanoBadge
              v-for="tag in entry.is_dir ? [] : (entryMeta(entry).tags ?? [])"
              :key="tag"
              :label="tag"
            />
          </span>
          <span class="kano-field-hint flex flex-wrap gap-x-3 tabular-nums">
            <time v-if="entry.mod_time" :datetime="entry.mod_time" title="修改时间">{{
              modified(entry.mod_time)
            }}</time>
            <span v-if="!entry.is_dir">{{ formatFileSize(entry.size) }}</span>
            <span v-if="!entry.is_dir && entryMeta(entry).note" class="truncate">{{
              entryMeta(entry).note
            }}</span>
          </span>
        </Button>
        <template #actions>
          <div class="relative z-10 flex items-center gap-0.5">
            <Button
              v-if="!entry.is_dir && app.status === 'running'"
              icon="i-lucide-play"
              size="small"
              text
              severity="secondary"
              title="表单运行"
              :aria-label="'表单运行 ' + entry.name"
              :disabled="!!removing || !!opening || importing"
              @click="open(entry, 'run')"
            />
            <Button
              v-if="!entry.is_dir"
              :icon="entryMeta(entry).favorite ? 'i-lucide-star' : 'i-lucide-star'"
              size="small"
              text
              severity="secondary"
              :class="entryMeta(entry).favorite ? 'text-warning' : ''"
              :title="entryMeta(entry).favorite ? '取消收藏' : '收藏工作流'"
              :aria-label="(entryMeta(entry).favorite ? '取消收藏 ' : '收藏 ') + entry.name"
              @click="toggleFavorite(entry)"
            />
            <ActionMenu
              :items="entryMenuItems(entry)"
              :label="entry.name + '的更多操作'"
              icon="i-lucide-ellipsis"
              icon-only
              text
              severity="secondary"
              size="xs"
              @select="runEntryMenu(entry, $event.id)"
            />
            <Button
              v-if="!entry.is_dir"
              icon="i-lucide-trash-2"
              size="small"
              text
              severity="danger"
              title="移至回收站"
              :aria-label="'移至回收站 ' + entry.name"
              :loading="removing === entry.path"
              :disabled="!!removing || !!opening || importing"
              @click="target = entry"
            />
          </div>
        </template>
      </DataRow>
    </DataList>

    <!-- 卡片网格视图 -->
    <ul
      v-else-if="visibleEntries.length && viewMode === 'grid'"
      aria-label="工作流卡片"
      class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3"
    >
      <li
        v-for="entry in visibleEntries"
        :key="entry.path"
        :draggable="!entry.is_dir"
        class="kano-card kano-card-hover group relative flex min-w-0 flex-col overflow-hidden"
        :class="[
          entry.is_dir && dropFolderPath === entry.path && 'ring-2 ring-[var(--kano-accent)]',
          !entry.is_dir && selectedPaths.has(entry.path) && 'ring-2 ring-[var(--kano-action-bg)]'
        ]"
        @dragstart="onEntryDragStart(entry, $event)"
        @dragover="entry.is_dir && ($event.preventDefault(), (dropFolderPath = entry.path))"
        @dragleave="dropFolderPath === entry.path && (dropFolderPath = '')"
        @drop="onFolderDrop(entry, $event)"
      >
        <div v-if="batchMode && !entry.is_dir" class="absolute left-2 top-2 z-10">
          <Checkbox
            :model-value="selectedPaths.has(entry.path)"
            binary
            :aria-label="'选择工作流 ' + entry.name"
            @update:model-value="toggleBatchSelect(entry.path)"
          />
        </div>
        <button
          type="button"
          class="flex min-w-0 flex-1 flex-col text-left"
          :aria-label="(entry.is_dir ? '打开目录 ' : '预览 ') + entry.name"
          :disabled="!!removing || importing"
          @click="batchMode && !entry.is_dir ? toggleBatchSelect(entry.path) : open(entry)"
        >
          <div
            class="relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden bg-surface-subtle"
          >
            <img
              v-if="!entry.is_dir && coverThumbUrl(entry)"
              :src="coverThumbUrl(entry)"
              alt=""
              class="size-full object-cover"
            />
            <KanoIcon
              v-else-if="entry.is_dir"
              name="i-lucide-folder"
              size="lg"
              class="text-text-muted"
            />
            <div v-else class="relative flex size-full flex-col items-center justify-center p-3">
              <!-- 微缩节点拓扑骨架图 -->
              <svg
                viewBox="0 0 180 90"
                class="h-16 w-40 text-border-control"
                aria-hidden="true"
                fill="none"
              >
                <path
                  d="M46 28 C66 28, 64 46, 78 46 M46 62 C64 62, 64 52, 78 52 M116 49 C130 49, 130 46, 140 46"
                  stroke="currentColor"
                  stroke-width="1.5"
                />
                <rect
                  x="10"
                  y="16"
                  width="36"
                  height="24"
                  rx="5"
                  fill="var(--kano-surface-workspace)"
                  stroke="currentColor"
                />
                <rect
                  x="10"
                  y="50"
                  width="36"
                  height="24"
                  rx="5"
                  fill="var(--kano-surface-workspace)"
                  stroke="currentColor"
                />
                <rect
                  x="78"
                  y="34"
                  width="38"
                  height="30"
                  rx="5"
                  fill="var(--kano-surface-workspace)"
                  stroke="var(--kano-accent)"
                  stroke-opacity="0.65"
                />
                <rect
                  x="140"
                  y="34"
                  width="30"
                  height="24"
                  rx="5"
                  fill="var(--kano-surface-workspace)"
                  stroke="currentColor"
                />
              </svg>
              <div
                v-if="entryMeta(entry).nodeCount || entryMeta(entry).modelSummary"
                class="mt-1 flex max-w-full flex-wrap items-center justify-center gap-1"
              >
                <KanoBadge
                  v-if="entryMeta(entry).nodeCount"
                  :label="`${entryMeta(entry).nodeCount} 节点`"
                  size="xs"
                />
                <KanoBadge
                  v-if="entryMeta(entry).modelSummary"
                  :label="entryMeta(entry).modelSummary!"
                  size="xs"
                />
              </div>
            </div>
          </div>
          <div class="space-y-1 p-3">
            <p class="kano-field-label truncate" :title="entry.name">{{ entry.name }}</p>
            <p class="kano-field-hint truncate tabular-nums">
              {{ entry.is_dir ? '文件夹' : formatFileSize(entry.size) }}
              <template v-if="entry.mod_time"> · {{ modified(entry.mod_time) }}</template>
            </p>
            <div
              v-if="!entry.is_dir && entryMeta(entry).tags?.length"
              class="flex flex-wrap gap-1 pt-0.5"
            >
              <KanoBadge v-for="tag in entryMeta(entry).tags" :key="tag" :label="tag" />
            </div>
          </div>
        </button>
        <div class="flex items-center justify-end gap-0.5 border-t border-border-light px-2 py-1">
          <Button
            v-if="!entry.is_dir && app.status === 'running'"
            icon="i-lucide-play"
            size="small"
            text
            severity="secondary"
            title="表单运行"
            :aria-label="'表单运行 ' + entry.name"
            :disabled="!!removing || !!opening || importing"
            @click="open(entry, 'run')"
          />
          <Button
            v-if="!entry.is_dir"
            icon="i-lucide-star"
            size="small"
            text
            severity="secondary"
            :class="entryMeta(entry).favorite ? 'text-warning' : ''"
            :aria-label="(entryMeta(entry).favorite ? '取消收藏 ' : '收藏 ') + entry.name"
            @click="toggleFavorite(entry)"
          />
          <ActionMenu
            :items="entryMenuItems(entry)"
            :label="entry.name + '的更多操作'"
            icon="i-lucide-ellipsis"
            icon-only
            text
            severity="secondary"
            size="xs"
            @select="runEntryMenu(entry, $event.id)"
          />
          <Button
            v-if="!entry.is_dir"
            icon="i-lucide-trash-2"
            size="small"
            text
            severity="danger"
            :aria-label="'移至回收站 ' + entry.name"
            :loading="removing === entry.path"
            :disabled="!!removing || !!opening || importing"
            @click="target = entry"
          />
        </div>
      </li>
    </ul>

    <EmptyState
      v-else-if="!error"
      :title="hasFilter ? '没有匹配的工作流' : '此目录暂无工作流'"
      :description="
        hasFilter ? undefined : '支持导入 JSON 或包含工作流元数据的 PNG 图片，也可直接拖入此页面'
      "
      icon="i-lucide-workflow"
    >
      <Button
        v-if="hasFilter"
        text
        severity="secondary"
        label="清空搜索"
        @click="clearAllFilters"
      />
      <Button
        v-else
        severity="secondary"
        label="导入工作流文件"
        icon="i-lucide-file-input"
        :disabled="importing"
        :loading="importing"
        @click="picker?.click()"
      />
    </EmptyState>

    <WorkflowPreviewDialog
      :api="api"
      :workflow="preview"
      :initial-app-id="app.id"
      :workflow-key="previewKey"
      :initial-mode="previewMode"
      @set-cover="handleSetCover"
      @close="preview = undefined"
    />

    <ConfirmDialog
      v-if="target"
      visible
      title="移至回收站"
      :message="target.path + '\n\n可从执行机器的回收站恢复。'"
      confirm-text="移至回收站"
      type="danger"
      @confirm="remove"
      @update:visible="!$event && (target = undefined)"
    />

    <!-- 新建文件夹 -->
    <Dialog
      v-model:visible="folderDialogOpen"
      modal
      header="新建文件夹"
      class="w-[min(26rem,92vw)]"
    >
      <form class="space-y-3" @submit.prevent="submitNewFolder">
        <label for="wf-new-folder" class="kano-field-label block">文件夹名称</label>
        <InputText
          id="wf-new-folder"
          v-model="newFolderName"
          class="w-full"
          placeholder="例如：SDXL 常用"
          autofocus
        />
      </form>
      <template #footer>
        <Button severity="secondary" label="取消" @click="folderDialogOpen = false" />
        <Button
          label="创建"
          :loading="busyAction === 'mkdir'"
          :disabled="!newFolderName.trim()"
          @click="submitNewFolder"
        />
      </template>
    </Dialog>

    <!-- 重命名 -->
    <Dialog
      :visible="!!renameTarget"
      modal
      header="重命名"
      class="w-[min(26rem,92vw)]"
      @update:visible="!$event && (renameTarget = undefined)"
    >
      <form class="space-y-3" @submit.prevent="submitRename">
        <label for="wf-rename-input" class="kano-field-label block">新名称</label>
        <InputText id="wf-rename-input" v-model="renameInput" class="w-full" autofocus />
      </form>
      <template #footer>
        <Button severity="secondary" label="取消" @click="renameTarget = undefined" />
        <Button
          label="保存"
          :loading="busyAction === 'rename'"
          :disabled="!renameInput.trim()"
          @click="submitRename"
        />
      </template>
    </Dialog>

    <!-- 编辑标签与备注 -->
    <Dialog
      :visible="!!metaDialogTarget"
      modal
      header="编辑标签与备注"
      class="w-[min(28rem,92vw)]"
      @update:visible="!$event && (metaDialogTarget = undefined)"
    >
      <form class="space-y-3" @submit.prevent="submitEditMeta">
        <div class="space-y-1.5">
          <label for="wf-tags-input" class="kano-field-label block">标签（逗号分隔）</label>
          <InputText
            id="wf-tags-input"
            v-model="metaTagsInput"
            class="w-full"
            placeholder="例如：人像, Flux, 高清修复"
          />
        </div>
        <div class="space-y-1.5">
          <label for="wf-note-input" class="kano-field-label block">备注说明</label>
          <Textarea
            id="wf-note-input"
            v-model="metaNoteInput"
            :rows="3"
            class="w-full"
            placeholder="记录推荐模型、提示词技巧或分辨率建议"
          />
        </div>
      </form>
      <template #footer>
        <Button severity="secondary" label="取消" @click="metaDialogTarget = undefined" />
        <Button label="保存" @click="submitEditMeta" />
      </template>
    </Dialog>
  </PageShell>
</template>
