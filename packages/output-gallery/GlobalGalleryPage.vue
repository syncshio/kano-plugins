<script setup lang="ts">
import { computed, type Ref } from 'vue'
import type { PluginApi } from '@syncshio/kano-plugin-sdk'
import type { GallerySourceProvider, RegisteredGalleryInstance } from './connect'
import type { GalleryRevealRequest } from './output-gallery'
import OutputGallery from './OutputGallery.vue'

const props = defineProps<{
  api: PluginApi
  providers: readonly GallerySourceProvider[]
  revision: Ref<number>
  revealRequest?: GalleryRevealRequest | null
}>()

const emit = defineEmits<{ consumeReveal: [seq: number] }>()

const instances = computed<RegisteredGalleryInstance[]>(() => {
  void props.revision.value
  const list: RegisteredGalleryInstance[] = []
  for (const provider of props.providers) {
    try {
      list.push(...provider.list())
    } catch {
      /* Skip disposed provider cleanly. */
    }
  }
  return list
})

const fallbackSource = {
  root: '',
  describe: () => ({})
}
</script>

<template>
  <OutputGallery
    instance-id="global"
    :source="instances[0]?.source ?? fallbackSource"
    :instances="instances"
    :api="api"
    :reveal-request="revealRequest"
    global-mode
    @consume-reveal="emit('consumeReveal', $event)"
  />
</template>
