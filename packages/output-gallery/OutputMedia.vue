<script setup lang="ts">
import { computed } from 'vue'
import { Button, KanoBadge } from '@syncshio/kano-plugin-sdk/host'
import MediaViewport from './MediaViewport.vue'
import { aspectRatioLabel, sourceFormatLabel, type OutputFile } from './output-gallery'
import { formatFileSize } from '@syncshio/kano-plugin-sdk'

const props = defineProps<{
  item: OutputFile
  source: string
  hasPrevious: boolean
  hasNext: boolean
  busy: boolean
  sourceFormat?: string
}>()
const emit = defineEmits<{ move: [delta: number] }>()

const ratio = computed(() => aspectRatioLabel(props.item.width, props.item.height))
const formatLabel = computed(() => sourceFormatLabel(props.sourceFormat ?? props.item.sourceFormat))
</script>
<template>
  <MediaViewport class="output-media" :source="source" :kind="item.kind" :label="item.name">
    <template #metadata>
      <span v-if="ratio">{{ ratio }}</span>
      <span>{{ formatFileSize(item.size) }}</span>
      <KanoBadge v-if="formatLabel" :label="formatLabel" size="xs" />
      <slot name="toolbar" />
    </template>
    <template #overlay>
      <Button
        v-if="hasPrevious"
        rounded
        severity="secondary"
        icon="i-lucide-chevron-left"
        class="!absolute left-2 top-1/2 -translate-y-1/2 rounded-full !border !border-border/80 !bg-surface-overlay/90 shadow-sm backdrop-blur-md"
        aria-label="上一项"
        title="上一项（←）"
        :disabled="busy"
        @click="emit('move', -1)"
      />
      <Button
        v-if="hasNext"
        rounded
        severity="secondary"
        icon="i-lucide-chevron-right"
        class="!absolute right-2 top-1/2 -translate-y-1/2 rounded-full !border !border-border/80 !bg-surface-overlay/90 shadow-sm backdrop-blur-md"
        aria-label="下一项"
        title="下一项（→）"
        :disabled="busy"
        @click="emit('move', 1)"
      />
    </template>
  </MediaViewport>
</template>
<style scoped>
.output-media {
  --media-viewport-height: 54vh;
}
@media (min-width: 64rem) {
  :global(.p-dialog-maximized) .output-media {
    height: 100%;
    --media-viewport-height: 0px;
    --media-viewport-flex: 1 1 0;
  }
}
</style>
