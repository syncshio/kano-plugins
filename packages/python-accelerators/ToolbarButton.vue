<script setup lang="ts">
import { onScopeDispose } from 'vue'
import type { AppInstance, PublicAppInstance } from '@syncshio/kano-plugin-sdk'
import { Button } from '@syncshio/kano-plugin-sdk/host'
import type { AcceleratorsController } from './state'

const props = defineProps<{
  app?: AppInstance | PublicAppInstance
  controller: AcceleratorsController
}>()

const emit = defineEmits<{
  changed: []
}>()

if (props.app?.id) {
  onScopeDispose(
    props.controller.onInstalledForApp(props.app.id, () => {
      emit('changed')
    })
  )
}

function handleClick() {
  if (!props.app) return
  void props.controller.open({
    appId: props.app.id,
    appName: props.app.name
  })
}
</script>

<template>
  <Button
    v-if="app"
    label="加速与常用组件"
    severity="secondary"
    outlined
    size="small"
    @click="handleClick"
  />
</template>
