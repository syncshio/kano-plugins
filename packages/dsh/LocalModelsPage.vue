<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import {
  LlmEndpoints,
  type AppInstance,
  type AppPluginApi,
  type InferenceEndpoint,
  type InferenceEndpointsService
} from '@syncshio/kano-plugin-sdk'
import {
  PageShell,
  DataList,
  DataRow,
  EmptyState,
  Select,
  Button
} from '@syncshio/kano-plugin-sdk/host'

import { useEndpoint } from './local-models'
const props = defineProps<{ app: AppInstance; api: AppPluginApi }>()
const providers = shallowRef<readonly InferenceEndpointsService[]>([])
watch(
  () => props.api,
  (api, _, onCleanup) => {
    const token = api.services.watch(LlmEndpoints, (services) => {
      providers.value = services
    })
    onCleanup(token.dispose)
  },
  { immediate: true }
)
interface EndpointChoice extends InferenceEndpoint {
  key: string
  provider: InferenceEndpointsService
}
const endpoints = computed<EndpointChoice[]>(() =>
  providers.value.flatMap((provider) =>
    provider
      .list()
      .filter((endpoint) => endpoint.status === 'running')
      .map((endpoint) => ({
        ...endpoint,
        key: provider.providerId + ':' + endpoint.id,
        provider
      }))
  )
)
const busy = ref('')
const error = ref('')
const startable = computed(() =>
  props.api.apps
    .list('llamacpp')
    .filter((app) => app.status === 'stopped' || app.status === 'error')
)
const preferredId = ref('')
const selected = computed(
  () => startable.value.find((app) => app.id === preferredId.value) ?? startable.value[0]
)
const starting = ref(false)
async function startLlama() {
  const target = selected.value
  if (!target || starting.value) return
  const { api } = props
  starting.value = true
  try {
    await api.apps.openTab(target.id, 'launch-control')
    await api.apps.start(target.id)
  } catch (cause) {
    api.ui.toast.exception('启动 ' + target.name + ' 失败', cause)
  } finally {
    starting.value = false
  }
}
async function apply(item: EndpointChoice) {
  if (busy.value) return
  const { api, app } = props
  busy.value = item.key
  error.value = ''
  try {
    const apiKey = item.requiresApiKey ? await item.provider.getApiKey?.(item.id) : undefined
    const current = item.provider.list().find((entry) => entry.id === item.id)
    if (
      current?.status !== 'running' ||
      current.baseURL !== item.baseURL ||
      current.requiresApiKey !== item.requiresApiKey
    )
      throw new Error('端点配置已变化，请重新选择。')
    if (current.requiresApiKey && !apiKey)
      throw new Error('端点需要凭据，请在提供方配置 API 密钥。')
    await useEndpoint(api, app, { ...current, id: item.key, apiKey: apiKey ?? '' })
    api.ui.toast.success('已填入 dsh 模型设置')
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    busy.value = ''
  }
}
</script>
<template>
  <PageShell title="模型端点" max-width="prose">
    <p v-if="error" role="alert" class="mb-3 break-words text-sm text-danger">{{ error }}</p>
    <EmptyState
      v-if="!endpoints.length"
      icon="i-lucide-network"
      title="当前执行端没有运行中的模型端点"
    >
      <template v-if="selected">
        <Select
          v-if="startable.length > 1"
          :model-value="selected.id"
          :options="startable"
          option-label="name"
          option-value="id"
          aria-label="要启动的 llama.cpp 实例"
          class="kano-select-adaptive"
          :disabled="starting"
          @update:model-value="preferredId = String($event)"
        />
        <Button
          label="前往并启动 llama.cpp"
          icon="i-lucide-play"
          :loading="starting"
          :disabled="starting"
          @click="startLlama"
        />
      </template>
    </EmptyState>
    <DataList v-else aria-label="运行中的推理端点">
      <DataRow v-for="entry in endpoints" :key="entry.key" always-show-actions>
        <h2 class="kano-field-label break-words">{{ entry.name }}</h2>
        <p class="break-all font-mono text-xs text-text-secondary">{{ entry.baseURL }}</p>
        <p v-if="entry.requiresApiKey" class="kano-field-hint">
          API 密钥将保存到当前执行机器的 dsh 凭据库。
        </p>
        <template #actions>
          <Button
            size="small"
            class="shrink-0"
            :label="entry.requiresApiKey ? '保存凭据并填入' : '填入 dsh'"
            severity="secondary"
            :loading="busy === entry.key"
            :disabled="!!busy"
            @click="apply(entry)"
          />
        </template>
      </DataRow>
    </DataList>
  </PageShell>
</template>
