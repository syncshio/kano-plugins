<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import { Button } from '@syncshio/kano-plugin-sdk/host'
import { getWebViewUrl } from './configuration'
import { setPendingReferenceImage } from './runner-bridge'
import WorkflowPreviewDialog from './WorkflowPreviewDialog.vue'
import type { Workflow } from './workflow'
import { uploadComfyImage } from './workflow-runner'
import { saveWorkflow } from './workflow-service'

const props = defineProps<{
  app: AppInstance
  api: PluginApi
  workflow: Workflow
  disabled: boolean
  imagePath?: string
  imageName?: string
}>()
const emit = defineEmits<{ active: [active: boolean]; close: [] }>()
const inspecting = ref(false)
const inspectMode = ref<'preview' | 'run'>('preview')
const saving = ref(false)
const sendingRef = ref(false)
const saved = ref(false)
let mounted = true

watch(
  () => inspecting.value || saving.value || sendingRef.value,
  (active) => emit('active', active),
  { flush: 'sync' }
)
onBeforeUnmount(() => {
  mounted = false
  emit('active', false)
})

function openWorkflow(mode: 'preview' | 'run') {
  inspectMode.value = mode
  inspecting.value = true
}

function exportWorkflowJson() {
  const stem =
    (props.workflow.name.split(/[\\/]/).pop() || 'workflow').replace(
      /\.(png|webp|jpe?g|json)$/i,
      ''
    ) || 'workflow'
  props.api.ui.downloadTextFile(
    `${stem}.json`,
    JSON.stringify(props.workflow.source, null, 2) + '\n',
    'application/json;charset=utf-8'
  )
  props.api.ui.toast.success('已导出工作流 JSON', `${stem}.json`)
}

async function sendAsReferenceImage() {
  if (sendingRef.value || props.disabled || !props.imagePath) return
  const endpoint = (props.app.webUrl || getWebViewUrl(props.app.params)).replace(/\/+$/, '')
  if (!endpoint) return
  sendingRef.value = true
  try {
    const mediaUrl = props.api.fs.mediaFileUrl(props.imagePath)
    const response = await fetch(mediaUrl)
    if (!response.ok) throw new Error(`读取图片失败（HTTP ${response.status}）`)
    const blob = await response.blob()
    const file = new File([blob], props.imageName || 'reference.png', {
      type: blob.type || 'image/png'
    })
    const uploadedName = await uploadComfyImage(props.api.http, endpoint, file)
    setPendingReferenceImage(props.app.id, uploadedName)
    if (!mounted) return
    props.api.ui.toast.success('已设为参考图', `上传至输入目录：${uploadedName}`, {
      action: {
        label: '前往工作流运行器',
        onClick: () => {
          void props.api.apps.openTab(props.app.id, 'comfyui-workflows')
          emit('close')
        }
      }
    })
  } catch (reason) {
    props.api.ui.toast.exception('发送参考图失败', reason)
  } finally {
    sendingRef.value = false
  }
}

async function saveAndOpen() {
  if (saving.value || props.disabled) return
  const { app, api, workflow } = props
  saving.value = true
  try {
    if (!saved.value) {
      const path = await saveWorkflow(api, app, workflow)
      saved.value = true
      api.ui.toast.success('工作流已保存', path)
    }
    if (!mounted) return
    await api.apps.openTab(app.id, 'webview')
    if (mounted) emit('close')
  } catch (reason) {
    api.ui.toast.exception(saved.value ? '打开 WebUI 失败' : '保存工作流失败', reason)
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <Button
    label="导出 JSON"
    icon="i-lucide-file-code"
    severity="secondary"
    :disabled="disabled || saving || sendingRef"
    @click="exportWorkflowJson"
  />
  <Button
    label="检查工作流"
    icon="i-lucide-workflow"
    severity="secondary"
    :disabled="disabled || saving || sendingRef"
    @click="openWorkflow('preview')"
  />
  <Button
    v-if="app.status === 'running' && imagePath"
    label="设为参考图"
    icon="i-lucide-image-plus"
    severity="secondary"
    title="上传到 ComfyUI 输入目录并发送到工作流运行器"
    :loading="sendingRef"
    :disabled="disabled || saving || sendingRef"
    @click="sendAsReferenceImage"
  />
  <Button
    v-if="app.status === 'running'"
    :label="saved ? '打开 WebUI' : '保存并打开 WebUI'"
    severity="secondary"
    :disabled="disabled || saving || sendingRef"
    :loading="saving"
    @click="saveAndOpen"
  />
  <Button
    label="用表单重跑此图"
    icon="i-lucide-play"
    title="带入此图完整工作流与参数打开表单运行器"
    :disabled="disabled || saving || sendingRef"
    @click="openWorkflow('run')"
  />
  <WorkflowPreviewDialog
    v-if="inspecting"
    :api="api"
    :initial-app-id="app.id"
    :fixed-app="app"
    :workflow="workflow"
    :initial-mode="inspectMode"
    @close="inspecting = false"
  />
</template>
