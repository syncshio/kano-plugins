<script setup lang="ts">
import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  shallowRef,
  watch
} from 'vue'
import type { PluginApi } from '@syncshio/kano-plugin-sdk'
import {
  BreadcrumbBar,
  Button,
  ContextMenu,
  EmptyState,
  FilterBar,
  FilterChip,
  PageShell,
  SearchInput,
  SegmentedControl,
  Select,
  SkeletonCard,
  VirtualModelGrid,
  resolvePath,
  type HostMenuItem
} from '@syncshio/kano-plugin-sdk/host'
import type { GalleryRoot, GallerySource, RegisteredGalleryInstance } from './connect'
import {
  galleryCreateTag,
  galleryDeleteTag,
  galleryFacets,
  galleryGetDetail,
  galleryListTags,
  galleryMoveFiles,
  galleryQuery,
  galleryRenameFile,
  galleryScan,
  gallerySetFavorite,
  galleryTagFiles,
  galleryTrashFiles,
  galleryTree,
  galleryUpdateTag,
  hasGalleryRpc,
  type GalleryRpcFacetCount,
  type GalleryRpcFolderSummary,
  type GalleryRpcTag
} from './gallery-rpc'
import {
  copyImageToClipboard,
  fromRpcFileItem,
  listOutputs,
  loadCustomFolders,
  mapRpcSort,
  normalizePathKey,
  resolveRevealLocation,
  saveCustomFolders,
  sortOutputs,
  type GalleryRevealRequest,
  type OutputFile,
  type OutputSort
} from './output-gallery'
import GallerySidebar from './GallerySidebar.vue'
import GalleryCard from './GalleryCard.vue'
import GalleryDialogs, { type ActiveGalleryDialog } from './GalleryDialogs.vue'
import OutputPreview from './OutputPreview.vue'
import ImageCompareDialog from './ImageCompareDialog.vue'

const OutputGrid = VirtualModelGrid<OutputFile>
const PAGE_SIZE = 120

const props = withDefaults(
  defineProps<{
    instanceId: string
    source: GallerySource
    api: PluginApi
    instances?: readonly RegisteredGalleryInstance[]
    globalMode?: boolean
    revealRequest?: GalleryRevealRequest | null
  }>(),
  { globalMode: false }
)

const emit = defineEmits<{ consumeReveal: [seq: number] }>()

const rpcAvailable = computed(() => hasGalleryRpc(props.api))
const isRemote = computed(() => props.api.meta?.isRemoteServer?.() ?? false)
const toast = computed(() => props.api.ui?.toast)

// ==================== Roots & Custom Folders ====================
const extraRoots = shallowRef<GalleryRoot[]>([])
const customRoots = shallowRef<GalleryRoot[]>([])
const rootsError = ref('')
let rootsRequest = 0

const roots = computed<GalleryRoot[]>(() => {
  const list: GalleryRoot[] = []
  const seen = new Set<string>()
  const add = (item: GalleryRoot) => {
    if (!item.path) return
    const key = normalizePathKey(item.path)
    if (seen.has(key)) return
    seen.add(key)
    list.push(item)
  }

  if (props.globalMode) {
    for (const inst of props.instances ?? []) {
      add({
        label: inst.appName,
        path: inst.source.root,
        kind: 'app',
        appId: inst.appId,
        appName: inst.appName,
        pluginId: inst.pluginId
      })
    }
    for (const extra of extraRoots.value) add(extra)
  } else {
    if (props.source.root) {
      add({
        label: '输出目录',
        path: props.source.root,
        kind: 'app',
        appId: props.source.appId,
        appName: props.source.appName,
        pluginId: props.source.pluginId
      })
    }
    for (const extra of extraRoots.value) add(extra)
  }

  for (const custom of customRoots.value) add(custom)
  return list
})

const selectedRoot = ref('')
const allRootsSelected = ref(false)
const root = computed(() => selectedRoot.value || roots.value[0]?.path || props.source.root)
const activeScanRoots = computed(() => {
  if (allRootsSelected.value) return roots.value.map((r) => r.path)
  return root.value ? [root.value] : []
})

// ==================== Browse & View State ====================
const sidebarOpen = ref(true)
const browseMode = ref<'folder' | 'walk'>('folder')
const browseModes = [
  { value: 'folder', label: '目录' },
  { value: 'walk', label: '无限平铺' }
]
const parts = ref<string[]>([])
const directory = computed(() =>
  parts.value.reduce((parent, name) => resolvePath(parent, name), root.value)
)

const names = ref('')
const kind = ref<'all' | 'image' | 'video'>('all')
const kinds = [
  { value: 'all', label: '全部' },
  { value: 'image', label: '图片' },
  { value: 'video', label: '视频' }
]
const sourceFormat = ref<'all' | 'comfyui' | 'sd-webui' | 'novelai' | 'with-workflow' | 'none'>(
  'all'
)
const sourceFormats = [
  { value: 'all', label: '全部来源' },
  { value: 'comfyui', label: 'ComfyUI' },
  { value: 'sd-webui', label: 'SD WebUI' },
  { value: 'novelai', label: 'NovelAI' },
  { value: 'with-workflow', label: '含工作流' },
  { value: 'none', label: '无参数' }
]
const orientation = ref<'all' | 'portrait' | 'landscape' | 'square'>('all')
const orientations = [
  { value: 'all', label: '全部方向' },
  { value: 'portrait', label: '竖图' },
  { value: 'landscape', label: '横图' },
  { value: 'square', label: '方图' }
]
const dateRange = ref<'all' | 'today' | '7d' | '30d'>('all')
const dateRanges = [
  { value: 'all', label: '全部时间' },
  { value: 'today', label: '今天' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' }
]
const ALL_FILTER = '__all__'
const modelFilter = ref(ALL_FILTER)
const samplerFilter = ref(ALL_FILTER)
const favoriteOnly = ref(false)
const selectedTagIds = ref<number[]>([])
const advancedOpen = ref(false)

const density = ref<'compact' | 'comfortable' | 'large'>('comfortable')
const densities = [
  { value: 'compact', label: '紧凑' },
  { value: 'comfortable', label: '舒适' },
  { value: 'large', label: '大图' }
]
const fitMode = ref<'cover' | 'contain'>('cover')
const fitModes = [
  { value: 'cover', label: '裁切', icon: 'i-lucide-crop' },
  { value: 'contain', label: '适应', icon: 'i-lucide-maximize-2' }
]
const sort = ref<OutputSort>('latest')
const sorts = [
  { label: '最新修改', value: 'latest' },
  { label: '最早修改', value: 'oldest' },
  { label: '文件大小（大→小）', value: 'size' },
  { label: '文件大小（小→大）', value: 'size-asc' },
  { label: '文件名（A→Z）', value: 'name' },
  { label: '文件名（Z→A）', value: 'name-desc' },
  { label: '分辨率（高→低）', value: 'pixels-desc' }
]

const crumbs = computed(() => {
  const rootItem = roots.value.find((item) => item.path === root.value) ?? {
    label: '输出目录',
    path: root.value
  }
  return [
    rootItem,
    ...parts.value.map((label, i) => ({
      label,
      path: parts.value.slice(0, i + 1).reduce((p, part) => resolvePath(p, part), root.value)
    }))
  ]
})

const gridBlock = ref<HTMLElement>()
const gridRef = ref<{
  scrollToIndex?: (index: number, align?: 'auto' | 'center' | 'start' | 'end') => void
}>()
const scrollElement = computed(() => {
  const el = gridBlock.value
  if (!el) return undefined
  return (
    (typeof el.closest === 'function'
      ? el.closest<HTMLElement>('.overflow-auto, .overflow-y-auto')
      : null) ??
    el.parentElement ??
    undefined
  )
})

// ==================== Data State ====================
const folders = shallowRef<GalleryRpcFolderSummary[]>([])
const treeFolders = shallowRef<GalleryRpcFolderSummary[]>([])
const files = shallowRef<OutputFile[]>([])
const totalMatched = ref(0)
const hasMore = ref(false)
const loading = ref(false)
const loadingMore = ref(false)
const scanning = ref(false)
const loaded = ref(false)
const showInitialSkeleton = ref(false)
const error = ref('')
const pageError = ref('')

// Facets & tags
const facetTotal = ref(0)
const favoriteCount = ref(0)
const workflowCount = ref(0)
const modelFacets = shallowRef<GalleryRpcFacetCount[]>([])
const loraFacets = shallowRef<GalleryRpcFacetCount[]>([])
const samplerFacets = shallowRef<GalleryRpcFacetCount[]>([])
const tags = shallowRef<GalleryRpcTag[]>([])
const tagLookup = computed(() => new Map(tags.value.map((t) => [t.id, t])))

const modelSelectOptions = computed(() => {
  const list: Array<{ label: string; value: string }> = [
    { label: '全部模型 / LoRA', value: ALL_FILTER }
  ]
  for (const m of modelFacets.value) {
    list.push({ label: `${m.value} (${m.count})`, value: m.value })
  }
  for (const l of loraFacets.value) {
    list.push({ label: `LoRA: ${l.value} (${l.count})`, value: l.value })
  }
  if (modelFilter.value !== ALL_FILTER && !list.some((item) => item.value === modelFilter.value)) {
    list.splice(1, 0, { label: modelFilter.value, value: modelFilter.value })
  }
  return list
})

const samplerSelectOptions = computed(() => {
  const list: Array<{ label: string; value: string }> = [{ label: '全部采样器', value: ALL_FILTER }]
  for (const s of samplerFacets.value) {
    list.push({ label: `${s.value} (${s.count})`, value: s.value })
  }
  if (
    samplerFilter.value !== ALL_FILTER &&
    !list.some((item) => item.value === samplerFilter.value)
  ) {
    list.splice(1, 0, { label: samplerFilter.value, value: samplerFilter.value })
  }
  return list
})

// ==================== Filtering (Fallback + RPC Active Count) ====================
const advancedFilterCount = computed(() => {
  let n = 0
  if (sourceFormat.value !== 'all') n++
  if (orientation.value !== 'all') n++
  if (dateRange.value !== 'all') n++
  if (modelFilter.value !== ALL_FILTER) n++
  if (samplerFilter.value !== ALL_FILTER) n++
  if (favoriteOnly.value) n++
  n += selectedTagIds.value.length
  return n
})

const filtered = computed(
  () => Boolean(names.value.trim()) || kind.value !== 'all' || advancedFilterCount.value > 0
)

// In fallback FS mode we sort and filter in-memory; in RPC mode SQLite returns sorted & filtered pages.
const sortedFiles = computed(() =>
  rpcAvailable.value ? files.value : sortOutputs(files.value, sort.value)
)

const visibleFiles = computed(() => {
  if (rpcAvailable.value) return files.value
  if (!names.value.trim() && kind.value === 'all') return sortedFiles.value
  const query = names.value.trim().toLowerCase()
  return sortedFiles.value.filter(
    (file) =>
      (kind.value === 'all' || kind.value === file.kind) && file.name.toLowerCase().includes(query)
  )
})

// ==================== Selection, Batch & Compare ====================
const batch = ref(false)
const chosen = ref(new Set<string>())
const lastSelectedIndex = ref<number | null>(null)
const removing = ref(false)
const dialogBusy = ref(false)
const activeDialog = shallowRef<ActiveGalleryDialog | null>(null)

const comparePin = shallowRef<OutputFile | null>(null)
const comparePair = shallowRef<[OutputFile, OutputFile] | null>(null)

const chosenImageItems = computed(() =>
  visibleFiles.value.filter((f) => chosen.value.has(f.path) && f.kind === 'image')
)

watch(visibleFiles, (rows) => {
  if (!chosen.value.size) return
  const visible = new Set(rows.map((row) => row.path))
  chosen.value = new Set([...chosen.value].filter((path) => visible.has(path)))
})

function toggleBatch() {
  batch.value = !batch.value
  chosen.value = new Set()
  lastSelectedIndex.value = null
}

function toggleSelectFile(item: OutputFile, event?: MouseEvent) {
  if (removing.value) return
  if (!batch.value) batch.value = true
  const rows = visibleFiles.value
  const idx = rows.findIndex((f) => f.path === item.path)
  const next = new Set(chosen.value)
  if (event?.shiftKey && lastSelectedIndex.value !== null && idx >= 0) {
    const start = Math.min(lastSelectedIndex.value, idx)
    const end = Math.max(lastSelectedIndex.value, idx)
    for (let i = start; i <= end; i++) next.add(rows[i].path)
  } else {
    if (next.has(item.path)) next.delete(item.path)
    else next.add(item.path)
    lastSelectedIndex.value = idx
  }
  chosen.value = next
}

function openFile(item: OutputFile, event?: MouseEvent) {
  if (removing.value) return
  if (batch.value || event?.ctrlKey || event?.metaKey || event?.shiftKey) {
    toggleSelectFile(item, event)
    return
  }
  selected.value = item.path
}

function invertSelection() {
  const next = new Set<string>()
  for (const f of visibleFiles.value) {
    if (!chosen.value.has(f.path)) next.add(f.path)
  }
  chosen.value = next
}

// ==================== Marquee Drag Selection & Grid Arrow Navigation ====================
const marquee = shallowRef<{
  startX: number
  startY: number
  x: number
  y: number
  width: number
  height: number
  additive: boolean
  baseSelection: Set<string>
} | null>(null)

function onGridPointerDown(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary) return
  const target = event.target as HTMLElement | null
  // Start marquee only when clicking empty grid space or holding Shift/Alt on the grid.
  if (target?.closest('button, input, a, [role="menu"]')) return
  const host = gridBlock.value
  if (!host) return
  const rect = host.getBoundingClientRect()
  const sx = event.clientX - rect.left
  const sy = event.clientY - rect.top
  marquee.value = {
    startX: sx,
    startY: sy,
    x: sx,
    y: sy,
    width: 0,
    height: 0,
    additive: event.shiftKey || event.ctrlKey || event.metaKey,
    baseSelection: new Set(chosen.value)
  }
  const onMove = (moveEvent: PointerEvent) => {
    const state = marquee.value
    if (!state || !gridBlock.value) return
    const box = gridBlock.value.getBoundingClientRect()
    const cx = Math.max(0, Math.min(box.width, moveEvent.clientX - box.left))
    const cy = Math.max(0, Math.min(box.height, moveEvent.clientY - box.top))
    const left = Math.min(state.startX, cx)
    const top = Math.min(state.startY, cy)
    const width = Math.abs(cx - state.startX)
    const height = Math.abs(cy - state.startY)
    marquee.value = { ...state, x: left, y: top, width, height }
    if (width < 6 && height < 6) return
    const selRect = {
      left: box.left + left,
      right: box.left + left + width,
      top: box.top + top,
      bottom: box.top + top + height
    }
    const next = state.additive ? new Set(state.baseSelection) : new Set<string>()
    const cards = gridBlock.value.querySelectorAll<HTMLElement>('[data-gallery-path]')
    for (const card of cards) {
      const cardRect = card.getBoundingClientRect()
      const intersects =
        cardRect.right >= selRect.left &&
        cardRect.left <= selRect.right &&
        cardRect.bottom >= selRect.top &&
        cardRect.top <= selRect.bottom
      const path = card.dataset.galleryPath
      if (intersects && path) next.add(path)
    }
    chosen.value = next
    if (next.size > 0) batch.value = true
  }
  const onUp = () => {
    marquee.value = null
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
}

function onGridKeydown(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
  const host = gridBlock.value
  const activeEl = document.activeElement as HTMLElement | null
  const currentCard = activeEl?.closest<HTMLElement>('[data-virtual-index]')
  if (!host || !currentCard) return
  const currentIdx = Number(currentCard.dataset.virtualIndex)
  if (!Number.isFinite(currentIdx)) return
  const width = host.clientWidth || 1
  const cols = Math.max(1, Math.floor((width + 12) / (minCardWidth.value + 12)))
  let nextIdx = currentIdx
  if (event.key === 'ArrowRight') nextIdx = Math.min(visibleFiles.value.length - 1, currentIdx + 1)
  else if (event.key === 'ArrowLeft') nextIdx = Math.max(0, currentIdx - 1)
  else if (event.key === 'ArrowDown')
    nextIdx = Math.min(visibleFiles.value.length - 1, currentIdx + cols)
  else if (event.key === 'ArrowUp') nextIdx = Math.max(0, currentIdx - cols)
  if (nextIdx === currentIdx) return
  event.preventDefault()
  const target = host.querySelector<HTMLElement>(
    `[data-virtual-index="${nextIdx}"] button:not(:disabled)`
  )
  target?.focus({ preventScroll: false })
  target?.scrollIntoView({ block: 'nearest' })
}

// ==================== Right-Click Context Menu ====================
const contextMenu = shallowRef<{ x: number; y: number; item: OutputFile } | null>(null)

function openContextMenu(item: OutputFile, event: MouseEvent) {
  contextMenu.value = { x: event.clientX, y: event.clientY, item }
}

function closeContextMenu() {
  contextMenu.value = null
}

const contextMenuItems = computed<HostMenuItem[]>(() => {
  const item = contextMenu.value?.item
  if (!item) return []
  const items: HostMenuItem[] = [{ id: 'view', label: '查看大图', icon: 'i-lucide-eye' }]
  if (rpcAvailable.value) {
    items.push(
      {
        id: 'favorite',
        label: item.favorite ? '取消收藏' : '收藏',
        icon: 'i-lucide-star'
      },
      { id: 'tags', label: '管理标签…', icon: 'i-lucide-tag' }
    )
  }
  const copyOrCompare: HostMenuItem[] = []
  if (item.kind === 'image') {
    copyOrCompare.push({ id: 'copy-image', label: '复制图片', icon: 'i-lucide-clipboard-copy' })
  }
  if (item.positive) {
    copyOrCompare.push({ id: 'copy-prompt', label: '复制正向提示词', icon: 'i-lucide-copy' })
  }
  if (item.kind === 'image') {
    copyOrCompare.push({
      id: 'compare',
      label:
        comparePin.value && comparePin.value.path !== item.path ? '与对比 A 比对' : '设为对比 A',
      icon: 'i-lucide-columns-2'
    })
  }
  if (copyOrCompare.length) {
    copyOrCompare[0] = { ...copyOrCompare[0], divider: true }
    items.push(...copyOrCompare)
  }
  const fileOps: HostMenuItem[] = []
  if (rpcAvailable.value) {
    fileOps.push(
      { id: 'move', label: '移动到目录…', icon: 'i-lucide-folder-input' },
      { id: 'copy', label: '复制到目录…', icon: 'i-lucide-folder-plus' },
      { id: 'rename', label: '重命名…', icon: 'i-lucide-pencil' }
    )
  }
  if (!isRemote.value && Boolean(props.api.shell)) {
    fileOps.push({ id: 'reveal', label: '在文件夹中显示', icon: 'i-lucide-folder-open' })
  }
  if (fileOps.length) {
    fileOps[0] = { ...fileOps[0], divider: true }
    items.push(...fileOps)
  }
  items.push({
    id: 'trash',
    label: '移至回收站',
    icon: 'i-lucide-trash-2',
    danger: true,
    divider: true
  })
  return items
})

function handleContextMenuSelect(menuItem: HostMenuItem) {
  const target = contextMenu.value?.item
  if (!target) return
  switch (menuItem.id) {
    case 'view':
      selected.value = target.path
      break
    case 'favorite':
      void toggleFavoriteItem(target)
      break
    case 'tags':
      openAssignTagsDialog([target])
      break
    case 'copy-image':
      void contextCopyImage(target)
      break
    case 'copy-prompt':
      void contextCopyPrompt(target)
      break
    case 'compare':
      pinOrCompare(target)
      break
    case 'move':
      openMoveDialog([target.path], false)
      break
    case 'copy':
      openMoveDialog([target.path], true)
      break
    case 'rename':
      activeDialog.value = { kind: 'rename-file', path: target.path, name: target.name }
      break
    case 'reveal':
      void props.api.shell?.showItemInFolder(target.path)
      break
    case 'trash':
      void contextTrashOne(target)
      break
  }
}

// ==================== Preview & Source Matching ====================
const selected = ref('')
const revealedFallbackFile = shallowRef<OutputFile | null>(null)
const highlightedPath = ref('')
const index = computed(() =>
  selected.value ? visibleFiles.value.findIndex((file) => file.path === selected.value) : -1
)
const file = computed(
  () =>
    visibleFiles.value[index.value] ??
    (revealedFallbackFile.value &&
    selected.value &&
    normalizePathKey(revealedFallbackFile.value.path) === normalizePathKey(selected.value)
      ? revealedFallbackFile.value
      : undefined)
)

watch(selected, (next) => {
  if (
    revealedFallbackFile.value &&
    (!next || normalizePathKey(next) !== normalizePathKey(revealedFallbackFile.value.path))
  ) {
    revealedFallbackFile.value = null
  }
})

function sourceForFile(target: OutputFile): GallerySource {
  if (!props.globalMode) return props.source
  const targetKey = normalizePathKey(target.path)
  for (const inst of props.instances ?? []) {
    const rootKey = normalizePathKey(inst.source.root)
    if (rootKey && (targetKey === rootKey || targetKey.startsWith(rootKey + '/'))) {
      return inst.source
    }
  }
  if (target.hasWorkflow || target.sourceFormat === 'comfyui') {
    const comfy = (props.instances ?? []).find((inst) => inst.pluginId === 'comfyui')
    if (comfy) return comfy.source
  }
  return props.source
}

// ==================== Lifecycle & Request Generation ====================
const INITIAL_SKELETON_DELAY_MS = 180
const isActive = ref(true)
const rootsReady = ref(false)
const pendingReveal = shallowRef<GalleryRevealRequest | null>(null)
let generation = 0
let searchTimer: ReturnType<typeof setTimeout> | undefined
let skeletonTimer: ReturnType<typeof setTimeout> | undefined
let highlightTimer: ReturnType<typeof setTimeout> | undefined
let listenersAttached = false
let savedScrollTop = 0
let lastLoadedInstanceId = ''
let lastRevealSeq = 0
let revealNavigatedSeq = 0
let revealNeedsScan = false
let revealLoadMoreAttempts = 0
const scannedRoots = new Set<string>()

function clearInitialSkeleton() {
  if (skeletonTimer !== undefined) {
    clearTimeout(skeletonTimer)
    skeletonTimer = undefined
  }
  showInitialSkeleton.value = false
}

function scheduleInitialSkeleton() {
  clearInitialSkeleton()
  skeletonTimer = setTimeout(() => {
    skeletonTimer = undefined
    if (loading.value && !loaded.value) {
      showInitialSkeleton.value = true
    }
  }, INITIAL_SKELETON_DELAY_MS)
}

function attachGlobalListeners() {
  if (listenersAttached || typeof window === 'undefined') return
  window.addEventListener('keydown', onGlobalKeydown)
  window.addEventListener('click', closeContextMenu)
  listenersAttached = true
}

function detachGlobalListeners() {
  if (!listenersAttached || typeof window === 'undefined') return
  window.removeEventListener('keydown', onGlobalKeydown)
  window.removeEventListener('click', closeContextMenu)
  listenersAttached = false
}

function sameFileList(prev: readonly OutputFile[], next: readonly OutputFile[]): boolean {
  if (prev.length !== next.length) return false
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i]
    const b = next[i]
    if (
      a.path !== b.path ||
      a.modified !== b.modified ||
      a.size !== b.size ||
      a.favorite !== b.favorite ||
      a.name !== b.name ||
      (a.tagIds?.join(',') ?? '') !== (b.tagIds?.join(',') ?? '')
    ) {
      return false
    }
  }
  return true
}

function sameFolderList(
  prev: readonly GalleryRpcFolderSummary[],
  next: readonly GalleryRpcFolderSummary[]
): boolean {
  if (prev.length !== next.length) return false
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i]
    const b = next[i]
    if (
      a.path !== b.path ||
      a.name !== b.name ||
      a.direct_count !== b.direct_count ||
      a.recursive_count !== b.recursive_count
    ) {
      return false
    }
  }
  return true
}

onBeforeUnmount(() => {
  generation++
  rootsRequest++
  if (searchTimer) clearTimeout(searchTimer)
  if (highlightTimer) clearTimeout(highlightTimer)
  clearInitialSkeleton()
  detachGlobalListeners()
})

function onGlobalKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && contextMenu.value) {
    closeContextMenu()
    return
  }
  if (selected.value || activeDialog.value || comparePair.value) return
  if (
    event.target instanceof Element &&
    event.target.closest('input,textarea,select,[contenteditable=true]')
  )
    return
  if ((event.ctrlKey || event.metaKey) && (event.key === 'a' || event.key === 'A') && batch.value) {
    event.preventDefault()
    chosen.value = new Set(visibleFiles.value.map((f) => f.path))
  } else if (event.key === 'Escape' && batch.value) {
    toggleBatch()
  }
}

onMounted(() => {
  attachGlobalListeners()
})

onDeactivated(() => {
  isActive.value = false
  savedScrollTop = scrollElement.value?.scrollTop ?? 0
  closeContextMenu()
  if (searchTimer) {
    clearTimeout(searchTimer)
    searchTimer = undefined
  }
  if (highlightTimer) {
    clearTimeout(highlightTimer)
    highlightTimer = undefined
  }
  clearInitialSkeleton()
  detachGlobalListeners()
})

onActivated(() => {
  isActive.value = true
  attachGlobalListeners()
  const hasRevealPending =
    Boolean(pendingReveal.value) ||
    Boolean(props.revealRequest && matchesRevealTarget(props.revealRequest))
  if (!hasRevealPending) {
    if (scrollElement.value && savedScrollTop > 0) {
      scrollElement.value.scrollTop = savedScrollTop
    }
    if (loaded.value && rpcAvailable.value) {
      void refresh({ keepData: true, silent: true, incrementalScan: true })
    }
  }
})

function matchesRevealTarget(req: GalleryRevealRequest): boolean {
  if (props.globalMode) return !req.appId || req.appId === 'global'
  return req.appId === props.instanceId
}

function revealMatchedFile(match: OutputFile, matchedIndex: number) {
  pendingReveal.value = null
  revealNeedsScan = false
  revealLoadMoreAttempts = 0
  batch.value = false
  selected.value = match.path
  highlightedPath.value = match.path
  if (highlightTimer) clearTimeout(highlightTimer)
  highlightTimer = setTimeout(() => {
    if (highlightedPath.value === match.path) highlightedPath.value = ''
  }, 4000)
  void nextTick(() => {
    if (matchedIndex >= 0) {
      gridRef.value?.scrollToIndex?.(matchedIndex, 'center')
    }
    const cards = gridBlock.value?.querySelectorAll?.<HTMLElement>('[data-gallery-path]')
    if (cards) {
      for (const card of cards) {
        if (card.dataset?.galleryPath === match.path) {
          card.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
          break
        }
      }
    }
  })
}

async function tryResolvePendingReveal(options?: {
  allowScan?: boolean
  waitingForScan?: boolean
}) {
  const req = pendingReveal.value
  if (!req || !isActive.value || req.seq !== revealNavigatedSeq) return
  const targetKey = normalizePathKey(req.path)
  const matchedIndex = visibleFiles.value.findIndex(
    (entry) => normalizePathKey(entry.path) === targetKey
  )
  if (matchedIndex >= 0) {
    revealMatchedFile(visibleFiles.value[matchedIndex], matchedIndex)
    return
  }

  if (options?.waitingForScan) return

  if (rpcAvailable.value && revealNeedsScan && options?.allowScan) {
    revealNeedsScan = false
    await refresh({ keepData: true, incrementalScan: true })
    return
  }

  if (rpcAvailable.value && hasMore.value && revealLoadMoreAttempts < 8) {
    revealLoadMoreAttempts++
    await loadMore()
    if (pendingReveal.value?.seq === req.seq) {
      await tryResolvePendingReveal({ allowScan: false, waitingForScan: false })
    }
    return
  }

  if (rpcAvailable.value) {
    try {
      const detail = await galleryGetDetail(props.api, req.path)
      if (pendingReveal.value?.seq !== req.seq) return
      if (detail?.file?.path) {
        const resolved = fromRpcFileItem(detail.file)
        revealedFallbackFile.value = resolved
        revealMatchedFile(resolved, -1)
        return
      }
    } catch {
      // File may have been moved or removed since the homepage snapshot.
    }
    if (pendingReveal.value?.seq === req.seq) {
      pendingReveal.value = null
      toast.value?.info('未找到目标图片', '文件可能已被移动或删除')
    }
    return
  }

  pendingReveal.value = null
}

function navigateForPendingReveal() {
  const req = pendingReveal.value
  if (!req || !isActive.value || !rootsReady.value || revealNavigatedSeq === req.seq) return
  revealNavigatedSeq = req.seq

  const location = resolveRevealLocation(req.path, roots.value, req.rootPath)
  let dirOrModeChanged = false

  if (location) {
    const rootChanged =
      allRootsSelected.value || normalizePathKey(root.value) !== normalizePathKey(location.rootPath)
    if (rootChanged) {
      allRootsSelected.value = false
      selectedRoot.value = location.rootPath
      dirOrModeChanged = true
    }
  } else if (props.globalMode && roots.value.length && !allRootsSelected.value) {
    allRootsSelected.value = true
    dirOrModeChanged = true
  }

  const hadSearch = Boolean(names.value.trim())
  const hadOtherFilters =
    kind.value !== 'all' ||
    sourceFormat.value !== 'all' ||
    orientation.value !== 'all' ||
    dateRange.value !== 'all' ||
    modelFilter.value !== ALL_FILTER ||
    samplerFilter.value !== ALL_FILTER ||
    favoriteOnly.value ||
    selectedTagIds.value.length > 0
  if (hadSearch || hadOtherFilters) {
    if (searchTimer) {
      clearTimeout(searchTimer)
      searchTimer = undefined
    }
    clearFilters()
  }
  const sortChanged = sort.value !== 'latest'
  if (sortChanged) {
    sort.value = 'latest'
  }

  if (location) {
    if (browseMode.value !== 'folder') {
      browseMode.value = 'folder'
      dirOrModeChanged = true
    }
    const sameParts =
      parts.value.length === location.parts.length &&
      parts.value.every((part, idx) => part === location.parts[idx])
    if (!sameParts) {
      parts.value = location.parts
      dirOrModeChanged = true
    }
  } else if (rpcAvailable.value && browseMode.value !== 'walk') {
    browseMode.value = 'walk'
    dirOrModeChanged = true
  }

  const reloadTriggered =
    dirOrModeChanged || (rpcAvailable.value && loaded.value && (hadOtherFilters || sortChanged))

  if (!reloadTriggered && loaded.value && !loading.value) {
    if (hadSearch && rpcAvailable.value) {
      void refresh({ keepData: true })
    } else {
      void tryResolvePendingReveal({ allowScan: true })
    }
  }
}

async function refreshRoots() {
  const request = ++rootsRequest
  rootsError.value = ''
  try {
    const custom = await loadCustomFolders(props.api)
    if (request !== rootsRequest) return
    customRoots.value = custom

    if (props.globalMode) {
      const gathered: GalleryRoot[] = []
      for (const inst of props.instances ?? []) {
        try {
          const extras = (await inst.source.extraRoots?.()) ?? []
          for (const item of extras) {
            gathered.push({
              ...item,
              label: `${inst.appName} · ${item.label}`,
              appId: inst.appId,
              appName: inst.appName,
              pluginId: inst.pluginId
            })
          }
        } catch {
          /* Non-fatal: continue loading other instances' roots. */
        }
      }
      if (request !== rootsRequest) return
      extraRoots.value = gathered
      if (props.instances?.length && !selectedRoot.value) {
        allRootsSelected.value = true
      }
    } else {
      const extras = (await props.source.extraRoots?.()) ?? []
      if (request !== rootsRequest) return
      extraRoots.value = extras
      const validPaths = new Set([
        props.source.root,
        ...extras.map((item) => item.path),
        ...custom.map((item) => item.path)
      ])
      if (selectedRoot.value && !validPaths.has(selectedRoot.value)) {
        selectedRoot.value = ''
      }
    }
  } catch (reason) {
    if (request === rootsRequest) rootsError.value = String(reason)
  } finally {
    if (request === rootsRequest) rootsReady.value = true
  }
}

async function ensureScanned(
  targetRoots: string[],
  force = false,
  currentGen = generation,
  options?: { silent?: boolean; incremental?: boolean }
) {
  if (!rpcAvailable.value || !targetRoots.length) return undefined
  const needsScan =
    force || options?.incremental || targetRoots.some((r) => !scannedRoots.has(normalizePathKey(r)))
  if (!needsScan) return undefined
  if (!options?.silent) scanning.value = true
  try {
    const result = await galleryScan(props.api, targetRoots, force)
    if (currentGen !== generation) return undefined
    for (const r of targetRoots) scannedRoots.add(normalizePathKey(r))
    return result
  } finally {
    if (!options?.silent && currentGen === generation) scanning.value = false
  }
}

async function refreshTreeAndFacets(currentGen: number) {
  if (!rpcAvailable.value) return
  const scanRoots = activeScanRoots.value
  if (!scanRoots.length) {
    treeFolders.value = []
    return
  }
  const recursive = allRootsSelected.value || browseMode.value === 'walk'
  const dir = allRootsSelected.value ? '' : directory.value
  try {
    const [facetsRes, treeRes] = await Promise.all([
      galleryFacets(props.api, { roots: scanRoots, dir: dir || undefined, recursive }),
      !allRootsSelected.value && root.value
        ? galleryTree(props.api, root.value)
        : Promise.resolve([])
    ])
    if (currentGen !== generation) return
    facetTotal.value = facetsRes.total
    favoriteCount.value = facetsRes.favorite_count
    workflowCount.value = facetsRes.workflow_count
    modelFacets.value = facetsRes.models ?? []
    loraFacets.value = facetsRes.loras ?? []
    samplerFacets.value = facetsRes.samplers ?? []
    tags.value = facetsRes.tags ?? []
    treeFolders.value = treeRes
  } catch {
    /* Non-fatal metadata facet failure; primary grid still displays. */
  }
}

function buildRpcQuery(offset = 0) {
  const recursive = allRootsSelected.value || browseMode.value === 'walk'
  return {
    roots: activeScanRoots.value,
    dir: allRootsSelected.value ? undefined : directory.value,
    recursive,
    search: names.value.trim() || undefined,
    kind: kind.value,
    source_format: sourceFormat.value,
    model: modelFilter.value !== ALL_FILTER ? modelFilter.value : undefined,
    sampler: samplerFilter.value !== ALL_FILTER ? samplerFilter.value : undefined,
    orientation: orientation.value,
    favorite_only: favoriteOnly.value,
    tag_ids: selectedTagIds.value.length ? selectedTagIds.value : undefined,
    date_range: dateRange.value,
    sort: mapRpcSort(sort.value),
    limit: PAGE_SIZE,
    offset
  }
}

async function refresh(options?: {
  forceScan?: boolean
  keepData?: boolean
  silent?: boolean
  incrementalScan?: boolean
  resetScroll?: boolean
}) {
  const request = ++generation
  const forceScan = options?.forceScan ?? false
  const silent = options?.silent ?? false
  if (!silent) loading.value = true
  error.value = ''
  pageError.value = ''
  if (!options?.keepData) {
    files.value = []
    folders.value = []
  }
  if (!silent && !loaded.value) {
    scheduleInitialSkeleton()
  }

  try {
    if (!rpcAvailable.value) {
      const path = directory.value
      if (!path) {
        files.value = []
        folders.value = []
        loaded.value = true
        clearInitialSkeleton()
        return
      }
      const data = await listOutputs(props.api.fs, path, !parts.value.length)
      if (request !== generation) return
      const nextFolders = data.folders.map((name) => ({
        name,
        path: resolvePath(path, name),
        rel_path: name,
        direct_count: 0,
        recursive_count: 0,
        has_children: false
      }))
      if (!sameFolderList(folders.value, nextFolders)) folders.value = nextFolders
      if (!sameFileList(files.value, data.files)) files.value = data.files
      totalMatched.value = data.files.length
      hasMore.value = false
      loaded.value = true
      clearInitialSkeleton()
      if (options?.resetScroll && scrollElement.value) scrollElement.value.scrollTop = 0
      if (pendingReveal.value) void tryResolvePendingReveal({ allowScan: false })
      return
    }

    const scanRoots = activeScanRoots.value
    if (!scanRoots.length) {
      files.value = []
      folders.value = []
      totalMatched.value = 0
      hasMore.value = false
      loaded.value = true
      clearInitialSkeleton()
      return
    }

    const needsInitialScan =
      !forceScan &&
      !options?.incrementalScan &&
      scanRoots.some((r) => !scannedRoots.has(normalizePathKey(r)))

    if (needsInitialScan && !loaded.value) {
      // Paint from existing SQLite index immediately while incremental disk scan runs in parallel
      // so already-indexed galleries open instantaneously without flashing skeletons.
      const scanPromise = ensureScanned(scanRoots, false, request, { silent: true })
      const cached = await galleryQuery(props.api, buildRpcQuery(0))
      if (request !== generation) return
      const hasCachedData = cached.items.length > 0 || (cached.folders?.length ?? 0) > 0
      if (hasCachedData) {
        const cachedFiles = cached.items.map(fromRpcFileItem)
        const cachedFolders = cached.folders ?? []
        if (!sameFileList(files.value, cachedFiles)) files.value = cachedFiles
        if (!sameFolderList(folders.value, cachedFolders)) folders.value = cachedFolders
        totalMatched.value = cached.total
        hasMore.value = cached.has_more
        loaded.value = true
        clearInitialSkeleton()
        if (!silent) loading.value = false
        if (options?.resetScroll && scrollElement.value) scrollElement.value.scrollTop = 0
        void refreshTreeAndFacets(request)
        if (pendingReveal.value) {
          void tryResolvePendingReveal({ allowScan: false, waitingForScan: true })
        }

        const scanRes = await scanPromise
        if (request !== generation) return
        if (scanRes && (scanRes.added > 0 || scanRes.updated > 0 || scanRes.removed > 0)) {
          const fresh = await galleryQuery(props.api, buildRpcQuery(0))
          if (request !== generation) return
          const freshFiles = fresh.items.map(fromRpcFileItem)
          const freshFolders = fresh.folders ?? []
          if (!sameFileList(files.value, freshFiles)) files.value = freshFiles
          if (!sameFolderList(folders.value, freshFolders)) folders.value = freshFolders
          totalMatched.value = fresh.total
          hasMore.value = fresh.has_more
          void refreshTreeAndFacets(request)
        }
        if (pendingReveal.value) {
          void tryResolvePendingReveal({ allowScan: false, waitingForScan: false })
        }
        return
      }

      // First-ever scan on an empty index: finish scanning before marking loaded.
      await scanPromise
      if (request !== generation) return
    } else {
      await ensureScanned(scanRoots, forceScan, request, {
        silent,
        incremental: options?.incrementalScan
      })
      if (request !== generation) return
    }

    const res = await galleryQuery(props.api, buildRpcQuery(0))
    if (request !== generation) return
    const nextFiles = res.items.map(fromRpcFileItem)
    const nextFolders = res.folders ?? []
    if (!sameFileList(files.value, nextFiles)) files.value = nextFiles
    if (!sameFolderList(folders.value, nextFolders)) folders.value = nextFolders
    totalMatched.value = res.total
    hasMore.value = res.has_more
    loaded.value = true
    clearInitialSkeleton()
    if (options?.resetScroll && scrollElement.value) scrollElement.value.scrollTop = 0
    void refreshTreeAndFacets(request)
    if (pendingReveal.value) {
      const didScan = Boolean(forceScan || options?.incrementalScan || needsInitialScan)
      void tryResolvePendingReveal({ allowScan: !didScan, waitingForScan: false })
    }
  } catch (reason) {
    if (request === generation && !silent) error.value = String(reason)
  } finally {
    if (request === generation) {
      clearInitialSkeleton()
      if (!silent) loading.value = false
    }
  }
}

async function loadMore() {
  if (!rpcAvailable.value || !hasMore.value || loadingMore.value || loading.value) return
  const request = generation
  loadingMore.value = true
  pageError.value = ''
  try {
    const res = await galleryQuery(props.api, buildRpcQuery(files.value.length))
    if (request !== generation) return
    const existing = new Set(files.value.map((f) => f.path))
    const appended = res.items.map(fromRpcFileItem).filter((f) => !existing.has(f.path))
    files.value = [...files.value, ...appended]
    totalMatched.value = res.total
    hasMore.value = res.has_more
  } catch (reason) {
    if (request === generation) pageError.value = String(reason)
  } finally {
    if (request === generation) loadingMore.value = false
  }
}

function refreshGallery(force = false) {
  void refreshRoots().then(() => refresh({ forceScan: force, keepData: true }))
}

// ==================== Watchers ====================
watch(
  [
    () => props.instanceId,
    () => props.source.root,
    () => props.source.configPath,
    () => props.instances?.map((i) => `${i.appId}:${i.source.root}`).join('|')
  ],
  () => {
    rootsReady.value = false
    extraRoots.value = []
    selectedRoot.value = ''
    allRootsSelected.value = Boolean(props.globalMode && (props.instances?.length ?? 0) > 0)
    comparePin.value = null
    comparePair.value = null
    if (pendingReveal.value && !matchesRevealTarget(pendingReveal.value)) {
      pendingReveal.value = null
    }
    void refreshRoots()
  },
  { immediate: true }
)

watch(
  [() => props.revealRequest, isActive],
  ([req, active]) => {
    if (!req || !active || req.seq <= lastRevealSeq) return
    if (!matchesRevealTarget(req)) return
    lastRevealSeq = req.seq
    pendingReveal.value = req
    revealNeedsScan = true
    revealLoadMoreAttempts = 0
    emit('consumeReveal', req.seq)
  },
  { immediate: true }
)

watch(
  [pendingReveal, rootsReady, isActive],
  () => {
    navigateForPendingReveal()
  },
  { immediate: true }
)

watch(
  [() => props.instanceId, root, allRootsSelected],
  () => {
    parts.value = []
    clearFilters()
    selected.value = ''
  },
  { flush: 'sync' }
)

watch(
  [() => props.instanceId, directory, allRootsSelected, browseMode],
  ([nextInstanceId]) => {
    selected.value = ''
    batch.value = false
    removing.value = false
    chosen.value = new Set()
    const instanceChanged = nextInstanceId !== lastLoadedInstanceId
    lastLoadedInstanceId = nextInstanceId
    if (!loaded.value || instanceChanged) {
      files.value = []
      folders.value = []
      loaded.value = false
      void refresh({ resetScroll: true })
    } else {
      // Keep the grid mounted when switching subfolders, roots, or browse mode so the view
      // swaps seamlessly without flashing skeleton placeholders or re-mounting thumbnails.
      void refresh({ keepData: true, resetScroll: true })
    }
  },
  { immediate: true }
)

watch(
  [kind, sourceFormat, orientation, dateRange, modelFilter, samplerFilter, favoriteOnly, sort],
  () => {
    if (rpcAvailable.value && loaded.value) void refresh({ keepData: true })
  }
)

watch(
  () => selectedTagIds.value.join(','),
  () => {
    if (rpcAvailable.value && loaded.value) void refresh({ keepData: true })
  }
)

watch(names, () => {
  if (!rpcAvailable.value || !loaded.value || pendingReveal.value) return
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    void refresh({ keepData: true })
  }, 180)
})

// ==================== Navigation Helpers ====================
function clearFilters() {
  names.value = ''
  kind.value = 'all'
  sourceFormat.value = 'all'
  orientation.value = 'all'
  dateRange.value = 'all'
  modelFilter.value = ALL_FILTER
  samplerFilter.value = ALL_FILTER
  favoriteOnly.value = false
  selectedTagIds.value = []
}

function selectRootPath(path: string) {
  allRootsSelected.value = false
  selectedRoot.value = path
  parts.value = []
  favoriteOnly.value = false
  if (sourceFormat.value === 'with-workflow') sourceFormat.value = 'all'
}

function selectAllRootsView() {
  allRootsSelected.value = true
  parts.value = []
  favoriteOnly.value = false
  if (sourceFormat.value === 'with-workflow') sourceFormat.value = 'all'
}

function selectFolderPath(folderPath: string) {
  allRootsSelected.value = false
  favoriteOnly.value = false
  if (sourceFormat.value === 'with-workflow') sourceFormat.value = 'all'
  const rootNorm = normalizePathKey(root.value)
  const folderNorm = normalizePathKey(folderPath)
  if (folderNorm === rootNorm) {
    parts.value = []
    return
  }
  const rel = folderPath
    .replaceAll('\\', '/')
    .slice(root.value.replaceAll('\\', '/').replace(/\/+$/, '').length)
    .replace(/^\/+/, '')
  parts.value = rel ? rel.split('/').filter(Boolean) : []
}

function toggleTagFilter(id: number) {
  if (selectedTagIds.value.includes(id)) {
    selectedTagIds.value = selectedTagIds.value.filter((item) => item !== id)
  } else {
    selectedTagIds.value = [...selectedTagIds.value, id]
  }
}

function applySearchToken(token: string) {
  selected.value = ''
  names.value = token
  if (browseMode.value === 'folder' && rpcAvailable.value) browseMode.value = 'walk'
}

function applyModelFilter(model: string) {
  selected.value = ''
  modelFilter.value = model
  advancedOpen.value = true
  if (browseMode.value === 'folder' && rpcAvailable.value) browseMode.value = 'walk'
}

// ==================== File & Tag Mutations ====================
async function toggleFavoriteItem(item: OutputFile) {
  if (!rpcAvailable.value) return
  const next = !item.favorite
  try {
    await gallerySetFavorite(props.api, [item.path], next)
    patchLocalFile({ path: item.path, favorite: next })
    favoriteCount.value = Math.max(0, favoriteCount.value + (next ? 1 : -1))
    if (favoriteOnly.value && !next) {
      files.value = files.value.filter((f) => f.path !== item.path)
      totalMatched.value = Math.max(0, totalMatched.value - 1)
    }
  } catch (reason) {
    toast.value?.exception('更新收藏失败', reason)
  }
}

async function batchSetFavorite(favorite: boolean) {
  if (!rpcAvailable.value || !chosen.value.size) return
  const paths = [...chosen.value]
  try {
    await gallerySetFavorite(props.api, paths, favorite)
    const set = new Set(paths)
    files.value = files.value.map((f) => (set.has(f.path) ? { ...f, favorite } : f))
    toast.value?.success(
      favorite ? `已收藏 ${paths.length} 个文件` : `已取消收藏 ${paths.length} 个文件`
    )
    void refreshTreeAndFacets(generation)
  } catch (reason) {
    toast.value?.exception('批量更新收藏失败', reason)
  }
}

function patchLocalFile(patch: Partial<OutputFile> & { path: string }) {
  files.value = files.value.map((f) => (f.path === patch.path ? { ...f, ...patch } : f))
}

async function handleAddCustomRoot(payload: { path: string; label: string }) {
  dialogBusy.value = true
  try {
    if (rpcAvailable.value) {
      const exists = await props.api.fs.isDir(payload.path)
      if (!exists) throw new Error('指定目录不存在或不是文件夹')
    }
    const key = normalizePathKey(payload.path)
    if (roots.value.some((r) => normalizePathKey(r.path) === key)) {
      throw new Error('该目录已在列表中')
    }
    const next: GalleryRoot[] = [
      ...customRoots.value,
      { path: payload.path, label: payload.label, kind: 'custom' }
    ]
    await saveCustomFolders(props.api, next)
    customRoots.value = next
    activeDialog.value = null
    selectRootPath(payload.path)
    toast.value?.success('已添加自定义目录', payload.label)
  } catch (reason) {
    toast.value?.exception('添加目录失败', reason)
  } finally {
    dialogBusy.value = false
  }
}

async function handleRemoveCustomRoot(path: string) {
  const key = normalizePathKey(path)
  const next = customRoots.value.filter((r) => normalizePathKey(r.path) !== key)
  await saveCustomFolders(props.api, next)
  customRoots.value = next
  if (normalizePathKey(root.value) === key) {
    selectedRoot.value = ''
    if (props.globalMode) allRootsSelected.value = true
  }
}

async function handleSaveTag(payload: {
  id?: number
  name: string
  color: GalleryRpcTag['color']
}) {
  dialogBusy.value = true
  try {
    if (payload.id) {
      await galleryUpdateTag(props.api, payload.id, payload.name, payload.color)
    } else {
      await galleryCreateTag(props.api, payload.name, payload.color)
    }
    tags.value = await galleryListTags(props.api, activeScanRoots.value)
    activeDialog.value = null
  } catch (reason) {
    toast.value?.exception('保存标签失败', reason)
  } finally {
    dialogBusy.value = false
  }
}

async function handleQuickCreateTag(payload: { name: string; color: GalleryRpcTag['color'] }) {
  try {
    await galleryCreateTag(props.api, payload.name, payload.color)
    tags.value = await galleryListTags(props.api, activeScanRoots.value)
  } catch (reason) {
    toast.value?.exception('新建标签失败', reason)
  }
}

async function handleDeleteTag(tag: GalleryRpcTag) {
  const confirmed = await props.api.ui.confirm({
    title: `删除标签「${tag.name}」？`,
    message: '仅移除该标签与图片的关联，不会删除任何图片文件。',
    type: 'danger',
    confirmText: '删除标签'
  })
  if (!confirmed) return
  try {
    await galleryDeleteTag(props.api, tag.id)
    selectedTagIds.value = selectedTagIds.value.filter((id) => id !== tag.id)
    tags.value = await galleryListTags(props.api, activeScanRoots.value)
    files.value = files.value.map((f) => ({
      ...f,
      tagIds: (f.tagIds ?? []).filter((id) => id !== tag.id)
    }))
  } catch (reason) {
    toast.value?.exception('删除标签失败', reason)
  }
}

function openAssignTagsDialog(targetItems: OutputFile[]) {
  if (!targetItems.length) return
  const common =
    targetItems.length === 1
      ? [...(targetItems[0].tagIds ?? [])]
      : [...new Set(targetItems[0].tagIds ?? [])].filter((id) =>
          targetItems.every((item) => item.tagIds?.includes(id))
        )
  activeDialog.value = {
    kind: 'assign-tags',
    paths: targetItems.map((item) => item.path),
    initialTagIds: common
  }
}

async function handleAssignTags(payload: {
  paths: string[]
  addTagIds: number[]
  removeTagIds: number[]
}) {
  dialogBusy.value = true
  try {
    await galleryTagFiles(props.api, payload.paths, payload.addTagIds, payload.removeTagIds)
    const pathSet = new Set(payload.paths)
    const removeSet = new Set(payload.removeTagIds)
    files.value = files.value.map((f) => {
      if (!pathSet.has(f.path)) return f
      const next = new Set((f.tagIds ?? []).filter((id) => !removeSet.has(id)))
      for (const id of payload.addTagIds) next.add(id)
      return { ...f, tagIds: [...next] }
    })
    tags.value = await galleryListTags(props.api, activeScanRoots.value)
    activeDialog.value = null
  } catch (reason) {
    toast.value?.exception('更新标签失败', reason)
  } finally {
    dialogBusy.value = false
  }
}

function openMoveDialog(paths: string[], copy = false) {
  if (!paths.length) return
  activeDialog.value = {
    kind: 'move-files',
    paths,
    copy,
    currentRoot: root.value || directory.value,
    currentDir: directory.value || root.value,
    folders: treeFolders.value
  }
}

async function handleMoveFiles(payload: { paths: string[]; targetDir: string; copy: boolean }) {
  dialogBusy.value = true
  try {
    const res = await galleryMoveFiles(
      props.api,
      payload.paths,
      payload.targetDir,
      payload.copy,
      root.value || undefined
    )
    activeDialog.value = null
    if (res.moved.length) {
      toast.value?.success(
        payload.copy ? `已复制 ${res.moved.length} 个文件` : `已移动 ${res.moved.length} 个文件`,
        payload.targetDir
      )
    }
    if (res.failed.length) {
      error.value = res.failed.map((f) => `${f.path}：${f.error}`).join('；')
    }
    batch.value = false
    chosen.value = new Set()
    if (selected.value && res.moved.some((m) => m.from === selected.value)) selected.value = ''
    await refresh({ forceScan: true, keepData: true })
  } catch (reason) {
    toast.value?.exception(payload.copy ? '复制文件失败' : '移动文件失败', reason)
  } finally {
    dialogBusy.value = false
  }
}

async function handleRenameFile(payload: { path: string; newName: string }) {
  dialogBusy.value = true
  try {
    const res = await galleryRenameFile(props.api, payload.path, payload.newName)
    activeDialog.value = null
    const wasSelected = selected.value === payload.path
    files.value = files.value.map((f) =>
      f.path === payload.path ? { ...f, id: res.path, path: res.path, name: payload.newName } : f
    )
    if (wasSelected) selected.value = res.path
    toast.value?.success('文件已重命名', payload.newName)
  } catch (reason) {
    toast.value?.exception('重命名失败', reason)
  } finally {
    dialogBusy.value = false
  }
}

async function trashSelected() {
  if (!chosen.value.size || removing.value || loading.value) return
  const paths = [...chosen.value]
  const current = generation
  const api = props.api
  removing.value = true
  try {
    if (
      !(await api.ui.confirm({
        title: '将选中的文件移至回收站？',
        message: '选中的 ' + paths.length + ' 个输出文件将从此目录移除。',
        type: 'danger',
        confirmText: '移至回收站'
      })) ||
      current !== generation
    )
      return
    error.value = ''
    const successful = new Set<string>()
    const failed: string[] = []
    if (rpcAvailable.value) {
      const res = await galleryTrashFiles(api, paths)
      if (current !== generation) return
      for (const p of res.succeeded) successful.add(p)
      for (const item of res.failed) {
        failed.push((item.path.split(/[\\/]/).pop() || item.path) + '：' + item.error)
      }
    } else {
      for (const path of paths) {
        if (current !== generation) return
        try {
          await api.fs.trash(path)
          successful.add(path)
        } catch (reason) {
          failed.push(path.split(/[\\/]/).pop() + '：' + String(reason))
        }
      }
    }
    if (current !== generation) return
    files.value = files.value.filter((f) => !successful.has(f.path))
    totalMatched.value = Math.max(0, totalMatched.value - successful.size)
    const remaining = new Set(chosen.value)
    for (const path of successful) remaining.delete(path)
    chosen.value = remaining
    if (failed.length) {
      error.value = '有 ' + failed.length + ' 个文件未移至回收站。' + failed.join('；')
    } else {
      batch.value = false
    }
    void refreshTreeAndFacets(current)
  } catch (reason) {
    if (current === generation) error.value = String(reason)
  } finally {
    if (current === generation) removing.value = false
  }
}

function pinOrCompare(item: OutputFile) {
  if (item.kind !== 'image') return
  if (comparePin.value && comparePin.value.path !== item.path) {
    comparePair.value = [comparePin.value, item]
    comparePin.value = null
  } else {
    comparePin.value = item
    toast.value?.info('已设为对比 A', '再右键或选择另一张图片即可开始对比')
  }
}

function compareSelectedPair() {
  if (chosenImageItems.value.length === 2) {
    comparePair.value = [chosenImageItems.value[0], chosenImageItems.value[1]]
  }
}

function compareCurrentWithNext() {
  const cur = file.value
  const next = visibleFiles.value[index.value + 1]
  if (cur?.kind === 'image' && next?.kind === 'image') {
    comparePair.value = [cur, next]
  }
}

function move(delta: number) {
  const nextIndex = index.value + delta
  const next = visibleFiles.value[nextIndex]
  if (next) {
    selected.value = next.path
    if (nextIndex >= visibleFiles.value.length - 6 && hasMore.value) {
      void loadMore()
    }
  }
}

function removed(path: string) {
  const curIdx = index.value
  files.value = files.value.filter((item) => item.path !== path)
  totalMatched.value = Math.max(0, totalMatched.value - 1)
  if (selected.value === path) {
    selected.value = visibleFiles.value[curIdx]?.path ?? visibleFiles.value[curIdx - 1]?.path ?? ''
  }
  void refreshTreeAndFacets(generation)
}

async function openCurrentFolder() {
  const dir = directory.value
  if (!dir || isRemote.value) return
  try {
    await props.api.shell?.openFolder(dir)
  } catch (reason) {
    toast.value?.exception('无法打开目录', reason)
  }
}

async function contextCopyImage(item: OutputFile) {
  closeContextMenu()
  try {
    await copyImageToClipboard(props.api.fs.mediaFileUrl(item.path, item.modified))
    toast.value?.success('图片已复制到剪贴板', item.name)
  } catch (reason) {
    toast.value?.exception('复制图片失败', reason)
  }
}

async function contextCopyPrompt(item: OutputFile) {
  closeContextMenu()
  if (!item.positive) return
  try {
    await navigator.clipboard.writeText(item.positive)
    toast.value?.success('已复制正向提示词')
  } catch (reason) {
    toast.value?.exception('复制失败', reason)
  }
}

async function contextTrashOne(item: OutputFile) {
  closeContextMenu()
  const ok = await props.api.ui.confirm({
    title: '移至回收站',
    message: item.name + '\n\n可从执行机器的回收站恢复。',
    type: 'danger',
    confirmText: '移至回收站'
  })
  if (!ok) return
  try {
    if (rpcAvailable.value) {
      const res = await galleryTrashFiles(props.api, [item.path])
      if (res.failed.length) throw new Error(res.failed[0].error)
    } else {
      await props.api.fs.trash(item.path)
    }
    toast.value?.success('已移至回收站', `${item.name}（可从系统回收站恢复）`, {
      action:
        !isRemote.value && props.api.shell
          ? {
              label: '打开所在目录',
              onClick: () => {
                const dir = item.path.replace(/[\\/][^\\/]+$/, '')
                if (dir) void props.api.shell?.openFolder(dir)
              }
            }
          : undefined
    })
    removed(item.path)
  } catch (reason) {
    toast.value?.exception('移至回收站失败', reason)
  }
}

const minCardWidth = computed(() =>
  density.value === 'compact' ? 144 : density.value === 'large' ? 300 : 220
)
const showSidebar = computed(
  () => sidebarOpen.value && (rpcAvailable.value || props.globalMode || roots.value.length > 1)
)
</script>

<template>
  <div class="flex h-full min-h-0 w-full min-w-0 overflow-hidden">
    <!-- 左侧固定导航栏（独立滚动，不随右侧图库网格滚动） -->
    <GallerySidebar
      v-if="showSidebar"
      class="hidden md:flex"
      :global-mode="globalMode"
      :roots="roots"
      :custom-roots="customRoots"
      :active-root="root"
      :all-roots-selected="allRootsSelected"
      :active-dir="directory"
      :tree-folders="treeFolders"
      :total-count="facetTotal"
      :favorite-count="favoriteCount"
      :workflow-count="workflowCount"
      :favorite-only="favoriteOnly"
      :workflow-only="sourceFormat === 'with-workflow'"
      :tags="tags"
      :selected-tag-ids="selectedTagIds"
      :rpc-available="rpcAvailable"
      :busy="removing"
      @select-all-roots="selectAllRootsView"
      @select-root="selectRootPath"
      @select-folder="selectFolderPath"
      @toggle-favorite-view="favoriteOnly = !favoriteOnly"
      @toggle-workflow-view="
        sourceFormat = sourceFormat === 'with-workflow' ? 'all' : 'with-workflow'
      "
      @toggle-tag="toggleTagFilter"
      @create-tag="activeDialog = { kind: 'edit-tag' }"
      @edit-tag="activeDialog = { kind: 'edit-tag', tag: $event }"
      @delete-tag="handleDeleteTag"
      @add-custom-root="activeDialog = { kind: 'add-root' }"
      @remove-custom-root="handleRemoveCustomRoot"
    />

    <!-- 右侧主工作区：页头与筛选工具栏固定，仅内容网格区独立滚动 -->
    <PageShell class="min-w-0 flex-1" :title="globalMode ? '图库' : '输出图库'" max-width="fluid">
      <template #actions>
        <Button
          v-if="rpcAvailable || globalMode || roots.length > 1"
          :icon="sidebarOpen ? 'i-lucide-panel-left-close' : 'i-lucide-panel-left-open'"
          severity="secondary"
          text
          :aria-label="sidebarOpen ? '收起导航栏' : '展开导航栏'"
          :title="sidebarOpen ? '收起导航栏' : '展开导航栏'"
          @click="sidebarOpen = !sidebarOpen"
        />
        <Button
          v-if="comparePin"
          size="small"
          severity="secondary"
          icon="i-lucide-x"
          :label="'取消对比 A：' + comparePin.name"
          @click="comparePin = null"
        />
        <Button
          v-if="chosenImageItems.length === 2"
          label="对比选中图片"
          icon="i-lucide-columns-2"
          @click="compareSelectedPair"
        />
        <Button
          v-if="files.length"
          :label="batch ? '退出选择' : '批量选择'"
          severity="secondary"
          :aria-pressed="batch"
          :disabled="removing"
          @click="toggleBatch"
        />
        <Button
          :label="error || rootsError ? '重新读取目录' : scanning ? '索引中…' : '刷新'"
          icon="i-lucide-refresh-cw"
          severity="secondary"
          :disabled="removing"
          :loading="loading || scanning"
          @click="refreshGallery(true)"
        />
      </template>

      <template #toolbar>
        <!-- 路径与浏览模式条 -->
        <div class="flex flex-wrap items-center gap-2">
          <Select
            v-if="extraRoots.length || customRoots.length || (globalMode && roots.length > 1)"
            :model-value="allRootsSelected ? '__all__' : root"
            :options="
              globalMode && roots.length > 1
                ? [{ label: '全部应用输出', path: '__all__' }, ...roots]
                : roots
            "
            option-label="label"
            option-value="path"
            aria-label="选择输出目录"
            class="kano-select-adaptive"
            :disabled="removing"
            @update:model-value="
              String($event) === '__all__' ? selectAllRootsView() : selectRootPath(String($event))
            "
          />
          <BreadcrumbBar
            v-if="!allRootsSelected && root"
            :items="crumbs"
            label="输出子目录"
            :disabled="removing"
            class="min-w-0 flex-1"
            @navigate="
              parts = parts.slice(
                0,
                crumbs.findIndex((c) => c.path === $event.path)
              )
            "
          />
          <span v-else-if="allRootsSelected" class="min-w-0 flex-1 text-sm font-medium">
            全部输出（{{ totalMatched }}）
          </span>
          <div class="ml-auto flex items-center gap-1.5">
            <SegmentedControl
              v-if="rpcAvailable && !allRootsSelected"
              v-model="browseMode"
              :options="browseModes"
              label="浏览模式"
              variant="inline"
              size="xs"
              :disabled="removing"
            />
            <Button
              v-if="!allRootsSelected && directory && !isRemote && Boolean(api.shell)"
              icon="i-lucide-folder-open"
              size="small"
              text
              severity="secondary"
              aria-label="在系统文件管理器中打开当前目录"
              title="在系统文件管理器中打开当前目录"
              @click="openCurrentFolder"
            />
          </div>
        </div>

        <!-- 主筛选与视图工具栏 -->
        <FilterBar>
          <template #leading>
            <SearchInput
              v-model="names"
              width="w-72 max-w-full"
              :placeholder="rpcAvailable ? '搜索提示词、模型、文件名' : '搜索文件名'"
              aria-label="搜索输出文件名"
              :disabled="removing"
            />
          </template>
          <SegmentedControl
            v-model="kind"
            :options="kinds"
            label="媒体类型"
            variant="inline"
            :disabled="removing"
          />
          <Button
            v-if="rpcAvailable"
            size="small"
            :severity="advancedOpen || advancedFilterCount ? undefined : 'secondary'"
            :outlined="!advancedOpen && !advancedFilterCount"
            icon="i-lucide-sliders-horizontal"
            :label="advancedFilterCount ? `筛选 (${advancedFilterCount})` : '筛选'"
            :aria-expanded="advancedOpen"
            @click="advancedOpen = !advancedOpen"
          />
          <template #trailing>
            <Select
              v-model="sort"
              :options="sorts"
              option-label="label"
              option-value="value"
              aria-label="排序方式"
              class="kano-select-adaptive"
            />
            <SegmentedControl
              v-model="fitMode"
              :options="fitModes"
              size="xs"
              label="缩放适应方式"
            />
            <SegmentedControl v-model="density" :options="densities" size="xs" label="图库密度" />
          </template>
        </FilterBar>

        <!-- 可展开的高级筛选条 (IIB 参数/来源/模型/方向/时间筛选) -->
        <div
          v-if="rpcAvailable && (advancedOpen || advancedFilterCount > 0)"
          class="flex flex-wrap items-center gap-2 rounded-xl border border-border-light bg-surface-subtle/60 p-2.5"
        >
          <Select
            v-model="sourceFormat"
            :options="sourceFormats"
            option-label="label"
            option-value="value"
            aria-label="来源格式"
            class="kano-select-adaptive"
          />
          <Select
            v-model="orientation"
            :options="orientations"
            option-label="label"
            option-value="value"
            aria-label="画面方向"
            class="kano-select-adaptive"
          />
          <Select
            v-model="dateRange"
            :options="dateRanges"
            option-label="label"
            option-value="value"
            aria-label="时间范围"
            class="kano-select-adaptive"
          />
          <Select
            v-if="modelSelectOptions.length > 1"
            v-model="modelFilter"
            :options="modelSelectOptions"
            option-label="label"
            option-value="value"
            placeholder="全部模型 / LoRA"
            filter
            aria-label="按模型或 LoRA 筛选"
            class="kano-select-adaptive"
          />
          <Select
            v-if="samplerSelectOptions.length > 1"
            v-model="samplerFilter"
            :options="samplerSelectOptions"
            option-label="label"
            option-value="value"
            placeholder="全部采样器"
            aria-label="按采样器筛选"
            class="kano-select-adaptive"
          />
          <FilterChip
            label="仅收藏"
            icon="i-lucide-star"
            :count="favoriteCount || undefined"
            :active="favoriteOnly"
            size="xs"
            @click="favoriteOnly = !favoriteOnly"
          />
          <FilterChip
            v-for="tagId in selectedTagIds"
            :key="tagId"
            :label="tagLookup.get(tagId)?.name ?? '标签'"
            icon="i-lucide-tag"
            active
            size="xs"
            @click="toggleTagFilter(tagId)"
          />
          <Button
            v-if="filtered"
            size="small"
            text
            severity="secondary"
            label="清空筛选"
            class="ml-auto"
            @click="clearFilters"
          />
        </div>
      </template>

      <!-- 主列表与网格区（仅此区域在 PageShell 内部滚动，支持拖拽框选与方向键导航） -->
      <div
        ref="gridBlock"
        class="relative space-y-3 select-none"
        @pointerdown="onGridPointerDown"
        @keydown="onGridKeydown"
      >
        <div
          v-if="marquee && (marquee.width > 4 || marquee.height > 4)"
          aria-hidden="true"
          class="pointer-events-none absolute z-30 rounded border border-[var(--kano-accent)] bg-[var(--kano-accent)]/15"
          :style="{
            left: `${marquee.x}px`,
            top: `${marquee.y}px`,
            width: `${marquee.width}px`,
            height: `${marquee.height}px`
          }"
        />
        <!-- 目录模式下直接子目录快捷入口 -->
        <div
          v-if="browseMode === 'folder' && !allRootsSelected && folders.length"
          class="flex flex-wrap gap-2"
        >
          <Button
            v-for="folder in folders"
            :key="folder.path"
            :label="
              folder.recursive_count > 0
                ? `${folder.name} (${folder.recursive_count})`
                : folder.name
            "
            icon="i-lucide-folder"
            severity="secondary"
            class="max-w-full"
            :pt="{ label: { class: 'truncate' } }"
            :disabled="removing"
            @click="parts = [...parts, folder.name]"
          />
        </div>

        <p v-if="error" role="alert" class="break-words text-danger">{{ error }}</p>
        <p v-if="rootsError" role="alert" class="break-words text-danger">{{ rootsError }}</p>

        <div
          v-if="loading && !loaded"
          role="status"
          aria-label="正在读取输出目录"
          :aria-busy="true"
          class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] gap-3"
        >
          <template v-if="showInitialSkeleton">
            <SkeletonCard v-for="n in 6" :key="n" cover decorative :lines="0" />
          </template>
        </div>

        <template v-else-if="visibleFiles.length">
          <div class="flex items-center justify-between text-xs tabular-nums text-text-secondary">
            <span>
              共 {{ rpcAvailable ? totalMatched : visibleFiles.length }} 项
              <template v-if="rpcAvailable && visibleFiles.length < totalMatched">
                （已加载 {{ visibleFiles.length }}）
              </template>
            </span>
            <span v-if="browseMode === 'walk' && rpcAvailable">无限平铺 · 包含全部子目录</span>
          </div>

          <OutputGrid
            ref="gridRef"
            :items="visibleFiles"
            :scroll-element="scrollElement"
            :min-card-width="minCardWidth"
            :aspect-ratio="5 / 4"
            active
            :loading-more="loadingMore"
            :has-more="hasMore"
            :page-error="pageError"
            aria-label="输出文件"
            @load-more="loadMore"
          >
            <template #default="{ item }">
              <div :data-gallery-path="item.path">
                <GalleryCard
                  :item="item"
                  :thumbnail-url="api.fs.mediaFileUrl(item.path, item.modified, 'thumbnail')"
                  :fit-mode="fitMode"
                  :batch="batch"
                  :selected="chosen.has(item.path)"
                  :highlighted="highlightedPath === item.path"
                  :compare-pinned="comparePin?.path === item.path"
                  :show-rel-dir="browseMode === 'walk' || allRootsSelected"
                  :rpc-available="rpcAvailable"
                  :tag-lookup="tagLookup"
                  :disabled="removing"
                  @open="openFile(item, $event)"
                  @toggle-select="toggleSelectFile(item, $event)"
                  @toggle-favorite="toggleFavoriteItem(item)"
                  @contextmenu="openContextMenu(item, $event)"
                />
              </div>
            </template>
          </OutputGrid>

          <div v-if="hasMore || pageError" class="flex items-center justify-center gap-3 pt-2">
            <p v-if="pageError" role="alert" class="text-xs text-danger">{{ pageError }}</p>
            <Button
              severity="secondary"
              :label="pageError ? '重试加载更多' : '加载更多'"
              :loading="loadingMore"
              @click="loadMore"
            />
          </div>
        </template>

        <EmptyState
          v-else-if="!loading && !error && (filtered || !folders.length)"
          icon="i-lucide-images"
          :title="
            filtered
              ? '没有匹配的文件'
              : globalMode && !roots.length
                ? '暂无可浏览的图库目录'
                : '此目录暂无图片或视频'
          "
        >
          <Button
            v-if="filtered"
            text
            severity="secondary"
            label="清空筛选"
            @click="clearFilters"
          />
          <Button
            v-else-if="globalMode && !roots.length && rpcAvailable"
            severity="secondary"
            icon="i-lucide-folder-plus"
            label="添加自定义目录"
            @click="activeDialog = { kind: 'add-root' }"
          />
        </EmptyState>
      </div>

      <!-- 批量操作底栏 -->
      <template v-if="batch" #footer>
        <span class="mr-auto text-sm tabular-nums">已选 {{ chosen.size }} 个文件</span>
        <Button
          severity="secondary"
          label="全选当前结果"
          :disabled="removing || !visibleFiles.length"
          @click="chosen = new Set(visibleFiles.map((f) => f.path))"
        />
        <Button
          severity="secondary"
          label="反选"
          :disabled="removing || !visibleFiles.length"
          @click="invertSelection"
        />
        <Button
          v-if="rpcAvailable"
          severity="secondary"
          icon="i-lucide-star"
          label="收藏"
          :disabled="removing || !chosen.size"
          @click="batchSetFavorite(true)"
        />
        <Button
          v-if="rpcAvailable"
          severity="secondary"
          icon="i-lucide-tag"
          label="打标签"
          :disabled="removing || !chosen.size"
          @click="openAssignTagsDialog(visibleFiles.filter((f) => chosen.has(f.path)))"
        />
        <Button
          v-if="rpcAvailable"
          severity="secondary"
          icon="i-lucide-folder-input"
          label="移动"
          :disabled="removing || !chosen.size"
          @click="openMoveDialog([...chosen], false)"
        />
        <Button
          v-if="chosenImageItems.length === 2"
          icon="i-lucide-columns-2"
          label="对比 (2)"
          :disabled="removing"
          @click="compareSelectedPair"
        />
        <Button
          severity="danger"
          label="移至回收站"
          :loading="removing"
          :disabled="removing || loading || !chosen.size"
          @click="trashSelected"
        />
      </template>
    </PageShell>

    <!-- 右键快捷菜单（复用宿主共享 ContextMenu，带 Teleport、碰撞避边与键盘导航） -->
    <ContextMenu
      :visible="Boolean(contextMenu)"
      :position="contextMenu ? { x: contextMenu.x, y: contextMenu.y } : undefined"
      :items="contextMenuItems"
      label="图片操作菜单"
      @select="handleContextMenuSelect"
      @close="closeContextMenu"
    />

    <!-- 增强大图灯箱预览 -->
    <OutputPreview
      v-if="file"
      :api="api"
      :instance-id="instanceId"
      :gallery-source="sourceForFile(file)"
      :item="file"
      :items="visibleFiles"
      :current-index="index"
      :has-previous="index > 0"
      :has-next="index + 1 < visibleFiles.length"
      :tags="tags"
      :rpc-available="rpcAvailable"
      @move="move"
      @jump="selected = $event"
      @close="selected = ''"
      @removed="removed"
      @updated="patchLocalFile"
      @search-token="applySearchToken"
      @filter-model="applyModelFilter"
      @compare-next="compareCurrentWithNext"
      @pin-compare="pinOrCompare"
      @manage-tags="openAssignTagsDialog([$event])"
      @rename="activeDialog = { kind: 'rename-file', path: $event.path, name: $event.name }"
      @move-to-folder="openMoveDialog([$event.path], false)"
    />

    <!-- A/B 图片对比弹窗 -->
    <ImageCompareDialog
      v-if="comparePair"
      :api="api"
      :left-item="comparePair[0]"
      :right-item="comparePair[1]"
      :source-for="sourceForFile"
      @close="comparePair = null"
    />

    <!-- 组织整理弹窗（添加自定义目录、标签、移动/复制、重命名） -->
    <GalleryDialogs
      v-if="activeDialog"
      :api="api"
      :dialog="activeDialog"
      :tags="tags"
      :busy="dialogBusy"
      @close="activeDialog = null"
      @add-root="handleAddCustomRoot"
      @save-tag="handleSaveTag"
      @quick-create-tag="handleQuickCreateTag"
      @assign-tags="handleAssignTags"
      @move-files="handleMoveFiles"
      @rename-file="handleRenameFile"
    />
  </div>
</template>
