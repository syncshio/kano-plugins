<script setup lang="ts">
import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import { Dialog } from '@syncshio/kano-plugin-sdk/host'
import type { Workflow } from './workflow'
import WorkflowPreview from './WorkflowPreview.vue'

defineProps<{
  api: PluginApi
  workflow?: Workflow
  initialAppId: string
  fixedApp?: AppInstance
  workflowKey?: string
  initialMode?: 'preview' | 'run'
}>()
const emit = defineEmits<{ close: []; setCover: [fullPath: string] }>()
</script>
<template>
  <Dialog
    :visible="!!workflow"
    header="ComfyUI 工作流预览"
    modal
    maximizable
    class="w-[min(84rem,95vw)]"
    @update:visible="!$event && emit('close')"
  >
    <WorkflowPreview
      v-if="workflow"
      :api="api"
      :workflow="workflow"
      :initial-app-id="initialAppId"
      :fixed-app="fixedApp"
      :workflow-key="workflowKey"
      :initial-mode="initialMode"
      @set-cover="emit('setCover', $event)"
      @close="emit('close')"
    />
  </Dialog>
</template>
