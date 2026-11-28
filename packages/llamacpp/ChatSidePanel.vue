<script setup lang="ts">
import { Drawer } from '@syncshio/kano-plugin-sdk/host'

defineProps<{
  title: string
  position: 'left' | 'right'
  visible: boolean
  narrow: boolean
}>()
defineEmits<{ 'update:visible': [value: boolean] }>()
</script>

<template>
  <Drawer
    v-if="narrow"
    :visible="visible"
    :position="position"
    :header="title"
    modal
    :class="position === 'left' ? '!w-[min(280px,90vw)]' : '!w-[min(320px,90vw)]'"
    @update:visible="$emit('update:visible', $event)"
  >
    <slot />
  </Drawer>
  <aside
    v-else-if="visible"
    :aria-label="title"
    class="flex min-h-0 shrink-0 flex-col gap-3 overflow-y-auto border-border-light bg-surface-nav/50 p-3"
    :class="position === 'left' ? 'w-[220px] border-r' : 'w-[260px] border-l'"
  >
    <h2 class="kano-field-label">{{ title }}</h2>
    <slot />
  </aside>
</template>
