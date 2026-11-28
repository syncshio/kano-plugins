<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { PluginApi } from '@syncshio/kano-plugin-sdk'
import { Button, Dialog, KanoBadge, SegmentedControl } from '@syncshio/kano-plugin-sdk/host'
import type { GalleryDetails, GallerySource } from './connect'
import { galleryGetDetail, hasGalleryRpc } from './gallery-rpc'
import { computeMetadataDiff, fromRpcMetadata, type OutputFile } from './output-gallery'

const props = defineProps<{
  api: PluginApi
  leftItem: OutputFile
  rightItem: OutputFile
  sourceFor: (item: OutputFile) => GallerySource
}>()

const emit = defineEmits<{ close: [] }>()

const swapped = ref(false)
const mode = ref<'slider' | 'side-by-side'>('slider')
const modeOptions = [
  { value: 'slider', label: '滑块对比' },
  { value: 'side-by-side', label: '并排对比' }
]
const splitPercent = ref(50)
const onlyChanges = ref(true)
const sliderHost = ref<HTMLElement>()

// Synchronized zoom & pan state shared across A and B
const zoom = ref(1)
const pan = ref({ x: 0, y: 0 })
const blinkB = ref(false)

let draggingSplit = false
let draggingPan = false
let panStart = { x: 0, y: 0, originX: 0, originY: 0 }

const itemA = computed(() => (swapped.value ? props.rightItem : props.leftItem))
const itemB = computed(() => (swapped.value ? props.leftItem : props.rightItem))
const urlA = computed(() => props.api.fs.mediaFileUrl(itemA.value.path, itemA.value.modified))
const urlB = computed(() => props.api.fs.mediaFileUrl(itemB.value.path, itemB.value.modified))

const transformStyle = computed(() => ({
  transform: `translate(${pan.value.x}px, ${pan.value.y}px) scale(${zoom.value})`,
  transformOrigin: 'center center'
}))

const zoomPercent = computed(() => Math.round(zoom.value * 100))

function resetView() {
  zoom.value = 1
  pan.value = { x: 0, y: 0 }
}

function stepZoom(delta: number) {
  const next = Math.max(1, Math.min(8, Math.round((zoom.value + delta) * 100) / 100))
  zoom.value = next
  if (next === 1) pan.value = { x: 0, y: 0 }
}

function onWheelZoom(event: WheelEvent) {
  event.preventDefault()
  const factor = event.deltaY < 0 ? 1.18 : 1 / 1.18
  const next = Math.max(1, Math.min(8, Math.round(zoom.value * factor * 100) / 100))
  if (next === zoom.value) return
  const host = event.currentTarget as HTMLElement | null
  if (host && next > 1) {
    const rect = host.getBoundingClientRect()
    const cx = event.clientX - (rect.left + rect.width / 2)
    const cy = event.clientY - (rect.top + rect.height / 2)
    const ratio = next / zoom.value
    pan.value = {
      x: Math.round(cx - (cx - pan.value.x) * ratio),
      y: Math.round(cy - (cy - pan.value.y) * ratio)
    }
  } else if (next === 1) {
    pan.value = { x: 0, y: 0 }
  }
  zoom.value = next
}

const detailsA = shallowRef<GalleryDetails>()
const detailsB = shallowRef<GalleryDetails>()
const loadingMeta = ref(false)

async function loadDetails(
  item: OutputFile,
  signal: AbortSignal
): Promise<GalleryDetails | undefined> {
  if (item.kind !== 'image') return undefined
  if (hasGalleryRpc(props.api)) {
    try {
      const detail = await galleryGetDetail(props.api, item.path)
      if (signal.aborted) return undefined
      return fromRpcMetadata(detail.metadata)
    } catch {
      /* Fall back to direct PNG metadata read. */
    }
  }
  if (/\.png$/i.test(item.name) && typeof props.api.fs.readPngMetadata === 'function') {
    try {
      const raw = await props.api.fs.readPngMetadata(item.path, item.modified, signal)
      if (!signal.aborted) return props.sourceFor(item).describe(raw, item.name)
    } catch {
      return undefined
    }
  }
  return undefined
}

watch(
  [itemA, itemB],
  async ([a, b], _, onCleanup) => {
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    detailsA.value = undefined
    detailsB.value = undefined
    loadingMeta.value = true
    try {
      const [da, db] = await Promise.all([
        loadDetails(a, controller.signal),
        loadDetails(b, controller.signal)
      ])
      if (!controller.signal.aborted) {
        detailsA.value = da
        detailsB.value = db
      }
    } finally {
      if (!controller.signal.aborted) loadingMeta.value = false
    }
  },
  { immediate: true }
)

const diff = computed(() =>
  computeMetadataDiff(itemA.value, detailsA.value, itemB.value, detailsB.value)
)

const visibleParams = computed(() =>
  onlyChanges.value ? diff.value.params.filter((p) => p.changed) : diff.value.params
)

function updateSplitFromPointer(clientX: number) {
  const el = sliderHost.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return
  const pct = ((clientX - rect.left) / rect.width) * 100
  splitPercent.value = Math.max(2, Math.min(98, Math.round(pct * 10) / 10))
}

function isNearSplitHandle(clientX: number): boolean {
  const el = sliderHost.value
  if (!el) return true
  const rect = el.getBoundingClientRect()
  const handleX = rect.left + (rect.width * splitPercent.value) / 100
  return Math.abs(clientX - handleX) <= 24
}

function onSliderPointerDown(event: PointerEvent) {
  if (!event.isPrimary) return
  const wantsPan =
    event.button === 1 ||
    (event.button === 0 && (event.altKey || (zoom.value > 1 && !isNearSplitHandle(event.clientX))))
  if (wantsPan) {
    event.preventDefault()
    draggingPan = true
    panStart = {
      x: event.clientX,
      y: event.clientY,
      originX: pan.value.x,
      originY: pan.value.y
    }
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    return
  }
  if (event.button !== 0) return
  draggingSplit = true
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  updateSplitFromPointer(event.clientX)
}

function onSidePointerDown(event: PointerEvent) {
  if (!event.isPrimary || (event.button !== 0 && event.button !== 1)) return
  if (zoom.value <= 1) return
  event.preventDefault()
  draggingPan = true
  panStart = {
    x: event.clientX,
    y: event.clientY,
    originX: pan.value.x,
    originY: pan.value.y
  }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent) {
  if (draggingPan) {
    pan.value = {
      x: panStart.originX + (event.clientX - panStart.x),
      y: panStart.originY + (event.clientY - panStart.y)
    }
    return
  }
  if (draggingSplit) {
    updateSplitFromPointer(event.clientX)
  }
}

function onPointerUp() {
  draggingSplit = false
  draggingPan = false
}

// Hold Space for instant A/B Blink Compare (Onion/Blink)
function onKeyDown(event: KeyboardEvent) {
  const tag = (event.target as HTMLElement | null)?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA') return
  if (event.code === 'Space' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault()
    blinkB.value = true
  } else if (event.key === '0' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    resetView()
  }
}

function onKeyUp(event: KeyboardEvent) {
  if (event.code === 'Space') {
    blinkB.value = false
  }
}

onMounted(() => {
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
  }
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
  }
})
</script>

<template>
  <Dialog
    visible
    modal
    maximizable
    header="图片对比"
    class="w-[min(88rem,96vw)]"
    @update:visible="!$event && emit('close')"
  >
    <div class="space-y-4">
      <!-- 顶部模式与同步缩放控制 -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex min-w-0 flex-wrap items-center gap-2 text-xs">
          <KanoBadge label="A" />
          <span class="max-w-44 truncate font-medium" :title="itemA.name">{{ itemA.name }}</span>
          <span class="text-text-muted">vs</span>
          <KanoBadge label="B" />
          <span class="max-w-44 truncate font-medium" :title="itemB.name">{{ itemB.name }}</span>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <div
            class="inline-flex items-center gap-0.5 rounded-lg border border-border-light bg-surface-subtle px-1 py-0.5"
            role="group"
            aria-label="双图同步缩放"
          >
            <Button
              size="small"
              text
              severity="secondary"
              icon="i-lucide-zoom-out"
              aria-label="同步缩小"
              title="同步缩小"
              :disabled="zoom <= 1"
              @click="stepZoom(-0.5)"
            />
            <Button
              size="small"
              text
              severity="secondary"
              class="min-w-12 tabular-nums"
              :label="`${zoomPercent}%`"
              title="重置为 100% 适应视图"
              @click="resetView"
            />
            <Button
              size="small"
              text
              severity="secondary"
              icon="i-lucide-zoom-in"
              aria-label="同步放大"
              title="同步放大"
              :disabled="zoom >= 8"
              @click="stepZoom(0.5)"
            />
          </div>
          <Button
            size="small"
            severity="secondary"
            :outlined="!blinkB"
            icon="i-lucide-eye"
            :label="blinkB ? '正在显示 B' : '按住空格闪切'"
            title="按住空格键或按住此按钮瞬间切换对比 B 图"
            @pointerdown="blinkB = true"
            @pointerup="blinkB = false"
            @pointerleave="blinkB = false"
          />
          <Button
            size="small"
            severity="secondary"
            icon="i-lucide-arrow-left-right"
            label="交换 A / B"
            @click="swapped = !swapped"
          />
          <SegmentedControl
            v-model="mode"
            :options="modeOptions"
            label="对比模式"
            variant="inline"
            size="xs"
          />
        </div>
      </div>

      <!-- 滑块对比视图（支持同步缩放、平移与空格闪切） -->
      <div v-if="mode === 'slider'" class="space-y-2">
        <div
          ref="sliderHost"
          class="kano-media-checkerboard relative h-[54vh] min-h-[18rem] w-full select-none overflow-hidden rounded-lg border border-border-light bg-surface-subtle"
          :class="zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-ew-resize'"
          @wheel.prevent="onWheelZoom"
          @dblclick="zoom > 1 ? resetView() : stepZoom(1.5)"
          @pointerdown="onSliderPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
        >
          <!-- 底层 B 图 -->
          <img
            :src="urlB"
            :alt="itemB.name"
            draggable="false"
            class="pointer-events-none absolute inset-0 size-full object-contain will-change-transform"
            :style="transformStyle"
          />
          <!-- 上层 A 图（按住空格闪切时临时隐藏 A 以全屏查看 B） -->
          <div
            v-if="!blinkB"
            class="pointer-events-none absolute inset-0 overflow-hidden"
            :style="{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }"
          >
            <img
              :src="urlA"
              :alt="itemA.name"
              draggable="false"
              class="size-full object-contain will-change-transform"
              :style="transformStyle"
            />
          </div>
          <!-- 中线把手 -->
          <div
            v-if="!blinkB"
            class="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.6)]"
            :style="{ left: `${splitPercent}%` }"
          >
            <span
              class="absolute left-1/2 top-1/2 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-border bg-surface-overlay/95 text-text-base shadow"
            >
              <span class="i-lucide-move-horizontal size-3.5" aria-hidden="true" />
            </span>
          </div>
          <span
            v-if="!blinkB"
            class="pointer-events-none absolute left-3 top-3 rounded-md bg-black/60 px-2 py-0.5 text-xs text-white backdrop-blur-sm"
          >
            A · {{ itemA.name }}
          </span>
          <span
            class="pointer-events-none absolute right-3 top-3 rounded-md bg-black/60 px-2 py-0.5 text-xs text-white backdrop-blur-sm"
          >
            {{ blinkB ? '闪切中 · B · ' : 'B · ' }}{{ itemB.name }}
          </span>
        </div>
        <div class="flex items-center gap-3">
          <input
            v-model.number="splitPercent"
            type="range"
            min="2"
            max="98"
            step="1"
            aria-label="对比分割位置"
            class="min-w-0 flex-1 accent-[var(--kano-action-bg)]"
          />
          <span class="shrink-0 text-xs text-text-muted">
            滚轮同步缩放 · 放大后拖拽画布平移 / 拖中线调分割 · 按住空格闪切
          </span>
        </div>
      </div>

      <!-- 并排对比视图（双图同步滚轮缩放与拖拽平移） -->
      <div v-else class="grid grid-cols-1 gap-3 md:grid-cols-2">
        <figure class="space-y-1.5">
          <div
            class="kano-media-checkerboard relative flex h-[52vh] min-h-[16rem] select-none items-center justify-center overflow-hidden rounded-lg border border-border-light bg-surface-subtle"
            :class="zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''"
            @wheel.prevent="onWheelZoom"
            @dblclick="zoom > 1 ? resetView() : stepZoom(1.5)"
            @pointerdown="onSidePointerDown"
            @pointermove="onPointerMove"
            @pointerup="onPointerUp"
            @pointercancel="onPointerUp"
          >
            <img
              :src="blinkB ? urlB : urlA"
              :alt="blinkB ? itemB.name : itemA.name"
              draggable="false"
              class="max-h-full max-w-full object-contain will-change-transform"
              :style="transformStyle"
            />
          </div>
          <figcaption class="truncate text-xs text-text-secondary">
            {{ blinkB ? '闪切 B · ' + itemB.name : 'A · ' + itemA.name }}
          </figcaption>
        </figure>
        <figure class="space-y-1.5">
          <div
            class="kano-media-checkerboard relative flex h-[52vh] min-h-[16rem] select-none items-center justify-center overflow-hidden rounded-lg border border-border-light bg-surface-subtle"
            :class="zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''"
            @wheel.prevent="onWheelZoom"
            @dblclick="zoom > 1 ? resetView() : stepZoom(1.5)"
            @pointerdown="onSidePointerDown"
            @pointermove="onPointerMove"
            @pointerup="onPointerUp"
            @pointercancel="onPointerUp"
          >
            <img
              :src="blinkB ? urlA : urlB"
              :alt="blinkB ? itemA.name : itemB.name"
              draggable="false"
              class="max-h-full max-w-full object-contain will-change-transform"
              :style="transformStyle"
            />
          </div>
          <figcaption class="truncate text-xs text-text-secondary">
            {{ blinkB ? '闪切 A · ' + itemA.name : 'B · ' + itemB.name }}
          </figcaption>
        </figure>
      </div>

      <!-- 参数与提示词差异 -->
      <section class="rounded-xl border border-border-light bg-surface-subtle/60 p-3.5">
        <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <h3 class="kano-field-label">参数与提示词差异</h3>
          <Button
            size="small"
            text
            severity="secondary"
            :label="onlyChanges ? '显示全部参数' : '仅看差异项'"
            @click="onlyChanges = !onlyChanges"
          />
        </div>

        <p v-if="loadingMeta" class="kano-field-hint">正在比对生成参数…</p>
        <div v-else class="space-y-3">
          <div v-if="visibleParams.length" class="overflow-x-auto">
            <table class="w-full border-collapse text-left text-xs">
              <thead>
                <tr class="border-b border-border-light text-text-secondary">
                  <th class="py-1.5 pr-3 font-medium">参数</th>
                  <th class="py-1.5 pr-3 font-medium">图片 A</th>
                  <th class="py-1.5 font-medium">图片 B</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="row in visibleParams"
                  :key="row.label"
                  class="border-b border-border-light/50 last:border-b-0"
                >
                  <td class="py-1.5 pr-3 text-text-secondary">{{ row.label }}</td>
                  <td
                    class="py-1.5 pr-3 font-mono tabular-nums"
                    :class="row.changed ? 'text-text-base font-medium' : 'text-text-secondary'"
                  >
                    {{ row.left }}
                  </td>
                  <td
                    class="py-1.5 font-mono tabular-nums"
                    :class="row.changed ? 'text-accent font-medium' : 'text-text-secondary'"
                  >
                    {{ row.right }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="kano-field-hint">
            {{ diff.params.length ? '采样参数完全一致。' : '未读取到可比对的采样参数。' }}
          </p>

          <div
            v-if="diff.addedPositive.length || diff.removedPositive.length"
            class="space-y-1.5 text-xs"
          >
            <p class="font-medium text-text-secondary">正向提示词变化（A → B）</p>
            <div class="flex flex-wrap gap-1.5">
              <span
                v-for="tok in diff.removedPositive"
                :key="'rem-' + tok"
                class="rounded-md bg-danger/10 px-2 py-0.5 text-danger line-through"
              >
                - {{ tok }}
              </span>
              <span
                v-for="tok in diff.addedPositive"
                :key="'add-' + tok"
                class="rounded-md bg-success/10 px-2 py-0.5 text-success"
              >
                + {{ tok }}
              </span>
            </div>
          </div>

          <div
            v-if="
              diff.addedModels.length ||
              diff.removedModels.length ||
              diff.addedLoras.length ||
              diff.removedLoras.length
            "
            class="space-y-1.5 text-xs"
          >
            <p class="font-medium text-text-secondary">模型 / LoRA 变化（A → B）</p>
            <div class="flex flex-wrap gap-1.5">
              <span
                v-for="m in [...diff.removedModels, ...diff.removedLoras]"
                :key="'rm-' + m"
                class="rounded-md bg-danger/10 px-2 py-0.5 font-mono text-danger line-through"
              >
                - {{ m }}
              </span>
              <span
                v-for="m in [...diff.addedModels, ...diff.addedLoras]"
                :key="'am-' + m"
                class="rounded-md bg-success/10 px-2 py-0.5 font-mono text-success"
              >
                + {{ m }}
              </span>
            </div>
          </div>
        </div>
      </section>
    </div>
  </Dialog>
</template>
