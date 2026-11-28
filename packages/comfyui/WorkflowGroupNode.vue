<script setup lang="ts">
import type { ComfyGroupNodeData } from './workflow-layout'

defineProps<{ data: ComfyGroupNodeData }>()
</script>

<template>
  <div
    class="pointer-events-none size-full rounded-2xl border border-border/70 bg-surface-group/30 p-3"
    :style="
      data.color
        ? {
            borderColor: `color-mix(in srgb, ${data.color} 42%, transparent)`,
            backgroundColor: `color-mix(in srgb, ${data.color} 10%, transparent)`
          }
        : undefined
    "
  >
    <span
      class="inline-block max-w-full truncate rounded-md bg-surface-overlay/85 px-2 py-0.5 text-xs font-medium text-text-secondary shadow-sm backdrop-blur-sm"
    >
      {{ data.title }}
    </span>
  </div>
</template>
