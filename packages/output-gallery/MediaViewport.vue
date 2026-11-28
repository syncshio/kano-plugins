<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
const props = withDefaults(
  defineProps<{
    source: string
    label: string
    kind?: 'image' | 'video'
  }>(),
  { kind: 'image' }
)
const viewport = ref<HTMLDivElement>()
const media = ref<HTMLImageElement | HTMLVideoElement>()
const viewportSize = ref({ width: 0, height: 0 })
const dimensions = ref({ width: 0, height: 0 })
const failed = ref(false)
const ready = computed(
  () =>
    dimensions.value.width > 0 &&
    dimensions.value.height > 0 &&
    viewportSize.value.width > 0 &&
    viewportSize.value.height > 0 &&
    !failed.value
)
const fit = computed(() =>
  ready.value
    ? Math.min(
        viewportSize.value.width / dimensions.value.width,
        viewportSize.value.height / dimensions.value.height
      )
    : 1
)
const manualZoom = ref<number>()
const zoom = computed(() => manualZoom.value ?? fit.value)
const minZoom = computed(() => Math.min(fit.value, 0.25))
const maxZoom = computed(() => Math.max(fit.value, 4))
const canPan = computed(() => ready.value && zoom.value > fit.value)
const mediaSize = computed(() =>
  ready.value
    ? {
        width: dimensions.value.width * zoom.value + 'px',
        height: dimensions.value.height * zoom.value + 'px'
      }
    : undefined
)
let observer: ResizeObserver | undefined
onMounted(() => {
  const canvas = viewport.value!
  const resize = () => {
    viewportSize.value = { width: canvas.clientWidth, height: canvas.clientHeight }
  }
  resize()
  if (typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(resize)
  observer.observe(canvas)
})
onBeforeUnmount(() => observer?.disconnect())

function readDimensions() {
  const element = media.value
  if (!element) return
  dimensions.value =
    'naturalWidth' in element
      ? { width: element.naturalWidth, height: element.naturalHeight }
      : { width: element.videoWidth, height: element.videoHeight }
}

watch(
  () => props.source,
  () => {
    dimensions.value = { width: 0, height: 0 }
    failed.value = false
    manualZoom.value = undefined
    drag = undefined
  }
)

// Keep the same pixel under the pointer, including along a centered, letterboxed edge.
async function setZoom(value?: number, pointer?: MouseEvent) {
  const canvas = viewport.value
  const element = media.value
  if (!canvas || !element || !ready.value) return
  const frame = canvas.getBoundingClientRect()
  const before = element.getBoundingClientRect()
  const x = pointer?.clientX ?? frame.left + frame.width / 2
  const y = pointer?.clientY ?? frame.top + frame.height / 2
  const u = (x - before.left) / before.width
  const v = (y - before.top) / before.height
  manualZoom.value =
    value === undefined ? undefined : Math.max(minZoom.value, Math.min(maxZoom.value, value))
  await nextTick()
  if (element !== media.value) return
  const after = element.getBoundingClientRect()
  canvas.scrollLeft += after.left + u * after.width - x
  canvas.scrollTop += after.top + v * after.height - y
}

function wheel(event: WheelEvent) {
  const pixels =
    event.deltaY *
    (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewportSize.value.height : 1)
  void setZoom(zoom.value * Math.exp(-Math.min(300, Math.max(-300, pixels)) * 0.002), event)
}
let drag: { id: number; x: number; y: number; left: number; top: number } | undefined
function startPan(event: PointerEvent) {
  const canvas = viewport.value
  if (!canvas || !canPan.value || !event.isPrimary || event.button !== 0) return
  // Keep the video's native seek, volume and fullscreen controls interactive.
  if (
    props.kind === 'video' &&
    media.value &&
    event.clientY >= media.value.getBoundingClientRect().bottom - 48
  )
    return
  drag = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    left: canvas.scrollLeft,
    top: canvas.scrollTop
  }
  canvas.setPointerCapture(event.pointerId)
}
function pan(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId || !viewport.value) return
  viewport.value.scrollLeft = drag.left + drag.x - event.clientX
  viewport.value.scrollTop = drag.top + drag.y - event.clientY
}

function panWithKeyboard(event: KeyboardEvent) {
  const canvas = viewport.value
  if (!canPan.value || !canvas) return
  const step = 48
  switch (event.key) {
    case 'ArrowLeft':
      canvas.scrollLeft -= step
      break
    case 'ArrowRight':
      canvas.scrollLeft += step
      break
    case 'ArrowUp':
      canvas.scrollTop -= step
      break
    case 'ArrowDown':
      canvas.scrollTop += step
      break
    default:
      return
  }
  event.preventDefault()
}
</script>
<template>
  <div class="flex min-h-0 min-w-0 flex-col gap-2">
    <div class="flex shrink-0 flex-wrap items-center gap-1" role="group" aria-label="媒体预览工具">
      <button
        type="button"
        class="kano-btn kano-btn-ghost kano-btn-xs kano-icon-button"
        aria-label="缩小"
        title="缩小"
        :disabled="!ready || zoom <= minZoom"
        @click="setZoom(zoom / 1.25)"
      >
        <span class="i-lucide-zoom-out size-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label="适应画布"
        title="适应画布"
        class="kano-btn kano-btn-ghost kano-btn-xs min-w-[3.5rem] justify-center tabular-nums"
        :disabled="!ready"
        @click="setZoom()"
      >
        {{ ready ? Math.round(zoom * 100) + '%' : '适应' }}
      </button>
      <button
        type="button"
        class="kano-btn kano-btn-ghost kano-btn-xs kano-icon-button"
        aria-label="放大"
        title="放大"
        :disabled="!ready || zoom >= maxZoom"
        @click="setZoom(zoom * 1.25)"
      >
        <span class="i-lucide-zoom-in size-4" aria-hidden="true" />
      </button>
      <span
        class="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-text-secondary"
      >
        <span v-if="dimensions.width">{{ dimensions.width }} × {{ dimensions.height }}</span>
        <slot name="metadata" />
      </span>
    </div>
    <div
      class="media-viewport-frame relative min-h-0 overflow-hidden rounded-lg border border-border-light bg-surface-subtle"
    >
      <div
        ref="viewport"
        class="absolute inset-0 overflow-hidden"
        :tabindex="canPan ? 0 : undefined"
        role="group"
        :aria-label="label + ' 预览画布'"
        :class="{ 'touch-none cursor-grab active:cursor-grabbing': canPan }"
        @keydown.self="panWithKeyboard"
        @wheel.prevent="wheel"
        @dblclick.prevent="setZoom(zoom === 1 ? undefined : 1, $event)"
        @pointerdown="startPan"
        @pointermove="pan"
        @pointerup="drag = undefined"
        @pointercancel="drag = undefined"
        @lostpointercapture="drag = undefined"
      >
        <div class="grid h-max min-h-full w-max min-w-full place-items-center">
          <img
            v-if="kind === 'image'"
            :key="source"
            ref="media"
            :src="source"
            :alt="label"
            draggable="false"
            class="kano-media-checkerboard block max-w-none select-none"
            :style="mediaSize"
            @load="readDimensions"
            @error="$event.currentTarget === media && (failed = true)"
          />
          <video
            v-else
            :key="source"
            ref="media"
            :src="source"
            controls
            preload="metadata"
            :aria-label="label"
            class="block max-w-none"
            :style="mediaSize"
            @loadedmetadata="readDimensions"
            @error="$event.currentTarget === media && (failed = true)"
          />
        </div>
      </div>
      <slot name="overlay" />
    </div>
    <p v-if="failed" role="alert" class="text-danger">无法载入媒体，请检查文件或编码。</p>
  </div>
</template>

<style scoped>
.media-viewport-frame {
  height: var(--media-viewport-height, 64vh);
  flex: var(--media-viewport-flex, auto);
  min-height: 12rem;
}
</style>
