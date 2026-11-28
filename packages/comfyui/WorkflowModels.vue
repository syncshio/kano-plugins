<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import type { PluginApi, AppInstance } from '@syncshio/kano-plugin-sdk'
import { Button, SettingsSection } from '@syncshio/kano-plugin-sdk/host'

import {
  workflowModels,
  modelDestinations,
  matchWorkflowModels,
  similarModelName,
  type WorkflowModel
} from './workflow-models'
import { comfyModelRoot, workflowModelCategory } from './models'
import { sharedModelDirectories } from './shared-models'
import type { Workflow } from './workflow'
const props = defineProps<{ api: PluginApi; app?: AppInstance; workflow: Workflow }>()
const emit = defineEmits<{ close: [] }>()
const models = computed(() => workflowModels(props.workflow))
const root = computed(() => props.app && comfyModelRoot(props.app))
const present = ref<boolean[]>([])
const similar = ref<Array<string | undefined>>([])
const queued = ref(new Set<number>())
const pending = ref(new Set<number>())
const batch = ref(false)
const downloadable = computed(() =>
  models.value.flatMap((model, index) =>
    model.url && present.value[index] === false && !queued.value.has(index) ? [index] : []
  )
)
const error = ref('')
const checking = ref(false)
let generation = 0
onBeforeUnmount(() => generation++)
watch(
  [() => props.app?.id, () => JSON.stringify(props.app?.params), root, models],
  () => {
    generation++
    queued.value.clear()
    pending.value.clear()
    batch.value = false
    void check()
  },
  { immediate: true }
)

async function check() {
  const request = ++generation
  present.value = []
  similar.value = []
  error.value = ''
  checking.value = false
  const app = props.app,
    base = root.value,
    list = models.value
  if (!app || !base || !list.length) return
  checking.value = true
  try {
    const library = await props.api.models.list(app.id)
    const shared = (directory: string) => sharedModelDirectories(app, directory)
    const matches = matchWorkflowModels(list, library, base, shared)
    const hints: Array<string | undefined> = []
    // Configured external model roots and custom loaders may be outside the host's index.
    for (const [i, item] of list.entries()) {
      if (request !== generation) return
      if (!matches[i] && item.directory) {
        for (const path of modelDestinations(base, item, shared(item.directory))) {
          if ((await props.api.fs.exists(path)) && !(await props.api.fs.isDir(path))) {
            matches[i] = true
            break
          }
        }
      }
      if (!matches[i]) {
        const dirs = item.directory
          ? modelDestinations(base, item, shared(item.directory)).map((path) =>
              path.slice(0, -item.name.length - 1)
            )
          : [base, ...shared('')]
        hints[i] = similarModelName(item, library, dirs)
      }
    }
    if (request === generation) {
      present.value = matches
      similar.value = hints
    }
  } catch (reason) {
    if (request === generation) error.value = String(reason)
  } finally {
    if (request === generation) checking.value = false
  }
}
async function acquire(model: WorkflowModel, index: number) {
  const id = props.app?.id,
    base = root.value
  if (
    !id ||
    !base ||
    pending.value.has(index) ||
    queued.value.has(index) ||
    present.value[index] !== false
  )
    return
  const request = generation
  pending.value.add(index)
  if (!batch.value) error.value = ''
  try {
    if (model.url) {
      const path = modelDestinations(base, model)[0]
      const cut = path.lastIndexOf('/')
      await props.api.downloads.enqueue({
        appId: id,
        url: model.url,
        directory: path.slice(0, cut),
        filename: path.slice(cut + 1)
      })
      if (request === generation) queued.value.add(index)
    } else {
      await props.api.models.openMarket(
        model.name.split('/').at(-1)!,
        id,
        workflowModelCategory(model.directory)
      )
      if (request === generation) emit('close')
    }
  } catch (reason) {
    if (request === generation)
      error.value = [error.value, model.name + '：' + String(reason)].filter(Boolean).join('\n')
  } finally {
    if (request === generation) pending.value.delete(index)
  }
}
async function acquireAll() {
  if (batch.value || pending.value.size) return
  const request = generation
  const indices = downloadable.value
  batch.value = true
  error.value = ''
  try {
    for (const index of indices) {
      if (request !== generation) break
      await acquire(models.value[index], index)
    }
  } finally {
    if (request === generation) batch.value = false
  }
}
</script>
<template>
  <SettingsSection v-if="models.length" :title="`引用模型（${models.length}）`">
    <div class="flex flex-col gap-3">
      <div class="kano-settings-group">
        <div
          v-for="(model, i) in models"
          :key="model.directory + '/' + model.name"
          class="kano-settings-row flex flex-wrap items-center justify-between gap-2"
        >
          <span class="min-w-0 break-words [overflow-wrap:anywhere] text-sm">{{
            [model.directory, model.name].filter(Boolean).join('/')
          }}</span>
          <span
            v-if="present[i]"
            class="inline-flex shrink-0 items-center gap-1 text-xs text-text-secondary"
          >
            <span
              class="i-lucide-circle-check size-3.5 shrink-0 text-success"
              aria-hidden="true"
            />已安装
          </span>
          <span v-else-if="queued.has(i)" role="status" class="shrink-0 text-xs text-text-secondary"
            >已加入下载</span
          >
          <Button
            v-else-if="present[i] === false"
            size="small"
            class="shrink-0"
            :label="model.url ? '加入下载' : '在模型市场搜索'"
            severity="secondary"
            :loading="pending.has(i)"
            :disabled="batch"
            @click="acquire(model, i)"
          />
          <p v-if="similar[i] && !present[i]" class="kano-field-hint w-full break-all">
            本地有相似文件：{{ similar[i] }}
          </p>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <Button
          v-if="downloadable.length"
          size="small"
          label="全部加入下载"
          severity="secondary"
          :loading="batch"
          :disabled="pending.size > 0"
          @click="acquireAll"
        />
        <Button
          v-if="app"
          size="small"
          label="重新检查模型"
          severity="secondary"
          :loading="checking"
          :disabled="pending.size > 0 || batch"
          @click="check"
        />
      </div>
      <p v-if="error" role="alert" class="whitespace-pre-wrap break-words text-sm text-danger">
        {{ error }}
      </p>
    </div>
  </SettingsSection>
  <p v-else class="kano-field-hint">此工作流未引用可识别的模型文件。</p>
</template>
