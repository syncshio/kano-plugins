<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { KanoBadge } from '@syncshio/kano-plugin-sdk/host'
import type { OutputFile } from './output-gallery'
import type { GalleryRpcTag } from './gallery-rpc'

const props = defineProps<{
  item: OutputFile
  thumbnailUrl: string
  fitMode: 'cover' | 'contain'
  batch: boolean
  selected: boolean
  highlighted?: boolean
  comparePinned: boolean
  showRelDir: boolean
  rpcAvailable: boolean
  tagLookup: ReadonlyMap<number, GalleryRpcTag>
  disabled: boolean
}>()

const emit = defineEmits<{
  open: [event: MouseEvent]
  toggleSelect: [event: MouseEvent]
  toggleFavorite: []
  contextmenu: [event: MouseEvent]
}>()

const videoThumbFailed = ref(false)
watch(
  () => props.thumbnailUrl,
  () => {
    videoThumbFailed.value = false
  }
)

const itemTags = computed(() => {
  const result: GalleryRpcTag[] = []
  for (const id of props.item.tagIds ?? []) {
    const found = props.tagLookup.get(id)
    if (found) result.push(found)
    if (result.length >= 3) break
  }
  return result
})

const resolution = computed(() =>
  props.item.width && props.item.height ? `${props.item.width}×${props.item.height}` : ''
)

const tagDotClass: Record<GalleryRpcTag['color'], string> = {
  neutral: 'bg-text-muted',
  info: 'bg-accent',
  success: 'bg-success-dot',
  warning: 'bg-warning-dot',
  danger: 'bg-danger-dot'
}
</script>

<template>
  <div
    class="kano-card kano-card-hover group relative overflow-hidden transition-colors"
    :class="
      highlighted
        ? 'border-[color:var(--kano-accent)] ring-2 ring-[color:var(--kano-accent)]/60'
        : (batch && selected) || comparePinned
          ? 'border-[color:var(--kano-border-control-hover)] ring-2 ring-[color:var(--kano-border-control-hover)]'
          : ''
    "
    @contextmenu.prevent="emit('contextmenu', $event)"
  >
    <button
      type="button"
      :aria-label="item.name"
      :title="item.name"
      :aria-pressed="batch ? selected : undefined"
      :disabled="disabled"
      class="block w-full text-left focus-visible:outline-none"
      @click="emit('open', $event)"
    >
      <span
        class="output-card-content relative block aspect-[4/5] overflow-hidden bg-surface-subtle"
      >
        <img
          v-if="item.kind === 'image'"
          :src="thumbnailUrl"
          alt=""
          loading="lazy"
          decoding="async"
          class="absolute inset-0 size-full"
          :class="fitMode === 'contain' ? 'object-contain p-1 pb-8' : 'object-cover'"
        />
        <span v-else class="absolute inset-0 grid place-items-center bg-surface-subtle">
          <img
            v-if="thumbnailUrl && !videoThumbFailed"
            :src="thumbnailUrl"
            alt=""
            loading="lazy"
            decoding="async"
            class="absolute inset-0 size-full"
            :class="fitMode === 'contain' ? 'object-contain p-1 pb-8' : 'object-cover'"
            @error="videoThumbFailed = true"
          />
          <span v-else class="i-lucide-film size-9 text-text-muted" aria-hidden="true" />
          <KanoBadge label="视频" variant="overlay" class="absolute left-2 top-2" />
        </span>

        <!-- 左下轻角标：工作流 / 标签点 / 对比标记 -->
        <span
          v-if="item.hasWorkflow || itemTags.length || comparePinned"
          class="pointer-events-none absolute bottom-8 left-2 flex items-center gap-1"
        >
          <span
            v-if="comparePinned"
            class="rounded-full bg-action-bg/90 px-1.5 py-0.5 text-[10px] font-medium text-action-fg backdrop-blur-sm"
          >
            对比 A
          </span>
          <span
            v-if="item.hasWorkflow"
            title="包含 ComfyUI 工作流"
            class="grid size-5 place-items-center rounded-md border border-white/15 bg-black/55 text-white backdrop-blur-sm"
          >
            <span class="i-lucide-workflow size-3" aria-hidden="true" />
          </span>
          <span
            v-if="itemTags.length"
            class="flex items-center gap-1 rounded-full border border-white/15 bg-black/55 px-1.5 py-1 backdrop-blur-sm"
          >
            <span
              v-for="tag in itemTags"
              :key="tag.id"
              :title="tag.name"
              class="size-2 rounded-full"
              :class="tagDotClass[tag.color] ?? tagDotClass.neutral"
            />
          </span>
        </span>

        <!-- 底栏：文件名 + 分辨率/子目录 -->
        <span
          class="absolute inset-x-0 bottom-0 flex items-center gap-1.5 border-t border-border-light/60 bg-surface-workspace/92 px-2.5 py-1.5 text-xs text-text-base backdrop-blur-sm"
        >
          <span class="min-w-0 flex-1 truncate">{{ item.name }}</span>
          <span v-if="resolution" class="shrink-0 text-[11px] tabular-nums text-text-muted">
            {{ resolution }}
          </span>
          <span
            v-else-if="showRelDir && item.relDir"
            class="max-w-[40%] shrink-0 truncate text-[11px] text-text-muted"
            :title="item.relDir"
          >
            {{ item.relDir }}
          </span>
        </span>
      </span>
    </button>

    <!-- 左上角快捷收藏按钮（已收藏时常显，未收藏时悬停/聚焦显现） -->
    <button
      v-if="rpcAvailable"
      type="button"
      class="absolute left-2 top-2 grid size-6 place-items-center rounded-md border border-white/15 bg-black/50 text-white backdrop-blur-sm transition-opacity"
      :class="
        item.favorite
          ? 'opacity-100 text-warning'
          : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100'
      "
      :aria-label="(item.favorite ? '取消收藏 ' : '收藏 ') + item.name"
      :title="item.favorite ? '取消收藏' : '收藏'"
      :disabled="disabled"
      @click.stop="emit('toggleFavorite')"
    >
      <span
        class="size-3.5"
        :class="item.favorite ? 'i-lucide-star fill-current' : 'i-lucide-star'"
        aria-hidden="true"
      />
    </button>

    <!-- 右上角选择复选框（批量模式常显，非批量模式悬停显现可一键进入多选） -->
    <button
      type="button"
      class="absolute right-2 top-2 grid size-5 place-items-center rounded-md border shadow-sm transition-opacity"
      :class="[
        selected
          ? 'border-transparent bg-action-bg text-action-fg opacity-100'
          : 'border-border-control bg-surface-overlay/90 text-transparent',
        batch || selected
          ? 'opacity-100'
          : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100'
      ]"
      :aria-label="(selected ? '取消选中 ' : '选中 ') + item.name"
      :aria-pressed="selected"
      :disabled="disabled"
      @click.stop="emit('toggleSelect', $event)"
    >
      <span v-if="selected" class="i-lucide-check size-3.5" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.output-card-content {
  border-radius: calc(var(--kano-radius-lg) - 1px);
}
</style>
