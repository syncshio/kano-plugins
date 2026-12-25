<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { AppInstance, PluginApi, ExtensionMarketItem } from '@syncshio/kano-plugin-sdk'
import { Button, SegmentedControl, Select, SettingsSection } from '@syncshio/kano-plugin-sdk/host'
import type { ExtensionBatchResult } from '@syncshio/kano-plugin-sdk'

import type { Workflow } from './workflow'
import { installCandidates, type MissingNode } from './workflow-nodes'
import {
  checkWorkflowNodes,
  enableWorkflowExtension,
  fetchComfyObjectInfo,
  saveWorkflow,
  resolveWorkflowNodes
} from './workflow-service'
import WorkflowGraph from './WorkflowGraph.vue'
import WorkflowParameters from './WorkflowParameters.vue'
import WorkflowModels from './WorkflowModels.vue'
import WorkflowRunner from './WorkflowRunner.vue'
import type { ComfyObjectInfoMap } from './workflow-runner'
import { workflowModels } from './workflow-models'
import { offlineWorkflowNodes, type OfflineInspection } from './workflow-offline'

const props = defineProps<{
  api: PluginApi
  workflow: Workflow
  initialAppId?: string
  fixedApp?: AppInstance
  workflowKey?: string
  initialMode?: 'preview' | 'run'
}>()
const emit = defineEmits<{ close: []; setCover: [fullPath: string] }>()
const apps = computed(() => (props.fixedApp ? [props.fixedApp] : props.api.apps.list()))
const selectedId = ref(props.initialAppId || (apps.value.length === 1 ? apps.value[0].id : ''))
const app = computed(() => apps.value.find((item) => item.id === selectedId.value))
const mode = ref<'preview' | 'run'>(props.initialMode ?? 'preview')
const modeOptions = [
  { value: 'preview', label: '节点图与检查' },
  { value: 'run', label: '表单运行' }
]
const objectInfo = shallowRef<ComfyObjectInfoMap>()
const action = ref('')
const saved = ref('')
let actionGeneration = 0
const inspector = ref('nodes')
const modelCount = computed(() => workflowModels(props.workflow).length)
const sections = computed(() => [
  {
    value: 'nodes',
    label: missing.value.length ? `缺失节点 (${missing.value.length})` : '缺失节点'
  },
  { value: 'models', label: modelCount.value ? `引用模型 (${modelCount.value})` : '引用模型' },
  { value: 'parameters', label: '节点参数' }
])
const parameters = ref<HTMLElement>()
const selectedNode = ref('')
const currentNode = computed(() =>
  props.workflow.nodes.find((node) => node.id === selectedNode.value)
)
const connectedNeighbors = computed(() => {
  const id = selectedNode.value
  if (!id) return { upstream: [], downstream: [] }
  const nodeById = new Map(props.workflow.nodes.map((node) => [node.id, node]))
  const upIds = new Set<string>()
  const downIds = new Set<string>()
  for (const link of props.workflow.links) {
    if (link.to === id && link.from !== id) upIds.add(link.from)
    if (link.from === id && link.to !== id) downIds.add(link.to)
  }
  return {
    upstream: [...upIds].map((nid) => nodeById.get(nid)).filter(Boolean) as Workflow['nodes'],
    downstream: [...downIds].map((nid) => nodeById.get(nid)).filter(Boolean) as Workflow['nodes']
  }
})
function locateNodeByType(type: string) {
  const match = props.workflow.nodes.find((node) => node.type === type)
  if (match) void locateNode(match.id)
}
async function locateNode(id: string) {
  selectedNode.value = id
  inspector.value = 'parameters'
  await nextTick()
  parameters.value?.focus?.({ preventScroll: true })
}
watch([selectedId, () => props.workflow], () => {
  actionGeneration++
  saved.value = ''
})
async function act(command: 'save' | 'launch' | 'enable', node?: MissingNode) {
  const target = app.value
  if (!target || action.value || installing.value) return
  action.value = command
  const current = actionGeneration
  error.value = ''
  try {
    if (command === 'launch') {
      if (target.status === 'running') await props.api.apps.restart(target.id)
      else await props.api.apps.start(target.id)
    } else if (command === 'enable' && node?.installed) {
      const installed = node.installed
      await enableWorkflowExtension(props.api, target, installed)
      if (target.id === selectedId.value)
        missing.value = missing.value.map((item) =>
          item.installed?.id === installed.id
            ? { ...item, installed: { ...item.installed, enabled: true } }
            : item
        )
    } else if (command === 'save') {
      if (!saved.value) {
        const path = await saveWorkflow(props.api, target, props.workflow)
        if (current !== actionGeneration) return
        saved.value = path
      }
      await props.api.apps.openTab(target.id, 'webview')
      if (current === actionGeneration) emit('close')
    }
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    action.value = ''
  }
}
const missing = shallowRef<MissingNode[]>([])
const checked = ref(false)
const offline = shallowRef<OfflineInspection>()
const checking = ref(false)
const installing = ref(false)
const error = ref('')
const progress = ref('')
const choices = ref<Record<string, string>>({})
const result = shallowRef<ExtensionBatchResult>()
const lastPackages = shallowRef<ExtensionMarketItem[]>([])
const packages = computed(() => installCandidates(missing.value, choices.value))
const failed = computed(() => !!(result.value?.failures.length || result.value?.dependenciesError))
const retryInstall = computed(
  () => failed.value || (!!error.value && !result.value && lastPackages.value.length > 0)
)
const nodeNames = computed(() =>
  Object.fromEntries(props.workflow.nodes.map((node) => [node.id, node.title]))
)
const nodeTypes = computed(() => [...new Set(props.workflow.nodes.map((node) => node.type))])
const missingTypes = computed(() => missing.value.map((node) => node.type))
const fingerprint = computed(() =>
  JSON.stringify(
    app.value && [
      app.value.id,
      app.value.path,
      app.value.params,
      app.value.pythonPath,
      app.value.webUrl,
      app.value.processId,
      app.value.status
    ]
  )
)
let generation = 0
watch(
  [fingerprint, () => props.workflow],
  () => {
    generation++
    checking.value = false
    checked.value = false
    objectInfo.value = undefined
    missing.value = []
    choices.value = {}
    error.value = ''
    if (!installing.value) {
      result.value = undefined
      lastPackages.value = []
    }
    offline.value = undefined
    if (app.value && ['running', 'stopped', 'error'].includes(app.value.status)) void check()
  },
  { immediate: true }
)
onBeforeUnmount(() => {
  actionGeneration++
  generation++
})

async function check() {
  if (!app.value || checking.value || installing.value) return
  const current = ++generation
  const target = app.value
  checking.value = true
  checked.value = false
  missing.value = []
  choices.value = {}
  result.value = undefined
  lastPackages.value = []
  offline.value = undefined
  error.value = ''
  try {
    if (target.status !== 'running') {
      const report = await offlineWorkflowNodes(props.api, target, props.workflow)
      if (current === generation) offline.value = report
      return
    }
    const rawInfo = await fetchComfyObjectInfo(props.api, target)
    if (current !== generation) return
    objectInfo.value = rawInfo as ComfyObjectInfoMap
    const absent = await checkWorkflowNodes(props.api, target, props.workflow, rawInfo)
    if (current !== generation) return
    missing.value = absent
    checked.value = true
    const resolved = await resolveWorkflowNodes(props.api, target, props.workflow, absent)
    if (current === generation) missing.value = resolved
  } catch (reason) {
    if (current === generation)
      error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    if (current === generation) checking.value = false
  }
}
async function install(retry = false) {
  if (!app.value || installing.value || checking.value) return
  const target = app.value
  const selected = retry ? lastPackages.value : packages.value
  if (!selected.length) return
  lastPackages.value = [...selected]
  installing.value = true
  error.value = ''
  result.value = undefined
  try {
    result.value = await props.api.extensions.installBatch(target.id, selected, (text) => {
      progress.value = text
    })
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    installing.value = false
    progress.value = ''
  }
}
</script>

<template>
  <div class="workflow-preview flex flex-col gap-5">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <p class="kano-field-label break-all">{{ workflow.name }}</p>
        <p class="kano-field-hint tabular-nums">
          {{ workflow.nodes.length }} 个节点 · {{ nodeTypes.length }} 种类型 ·
          {{ workflow.links.length }} 条连接
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <SegmentedControl
          v-model="mode"
          :options="modeOptions"
          label="工作流视图模式"
          variant="inline"
          size="xs"
        />
        <Select
          v-if="!fixedApp"
          v-model="selectedId"
          :options="apps"
          option-label="name"
          option-value="id"
          placeholder="选择 ComfyUI 应用"
          aria-label="检查和安装节点的目标应用"
          class="kano-select-adaptive"
          :disabled="installing || !!action"
        />
      </div>
    </div>
    <p v-if="!apps.length" class="text-sm text-warning">
      请先在 Kano 中添加 ComfyUI 应用。当前仍可预览工作流。
    </p>
    <div class="flex flex-wrap items-center gap-2">
      <Button
        v-if="app"
        :label="
          app.status === 'running'
            ? saved
              ? '打开 WebUI'
              : '保存工作流并打开 WebUI'
            : '启动 ComfyUI'
        "
        :loading="action === (app.status === 'running' ? 'save' : 'launch')"
        :disabled="
          !!action ||
          installing ||
          (app.status !== 'running' && (checking || !['stopped', 'error'].includes(app.status)))
        "
        @click="act(app.status === 'running' ? 'save' : 'launch')"
      />
      <Button
        v-if="app?.status === 'running'"
        label="重启 ComfyUI"
        severity="secondary"
        :loading="action === 'launch'"
        :disabled="!!action || installing || checking"
        @click="act('launch')"
      />
      <Button
        :label="app?.status === 'running' ? '检查缺失节点' : '离线预检'"
        severity="secondary"
        text
        :loading="checking"
        :disabled="
          !app || !['running', 'stopped', 'error'].includes(app.status) || installing || !!action
        "
        @click="check"
      />
      <Button
        v-if="packages.length && !result && !retryInstall"
        severity="secondary"
        :label="`安装 ${packages.length} 个节点包`"
        :loading="installing"
        :disabled="checking || !!action"
        @click="install()"
      />
      <Button
        v-if="retryInstall"
        severity="secondary"
        label="重试安装"
        :disabled="installing || checking || !!action"
        @click="install(true)"
      />
    </div>
    <p v-if="error" role="alert" class="whitespace-pre-wrap break-words text-sm text-danger">
      {{ error }}
    </p>
    <p v-if="installing" role="status" class="break-words text-sm text-text-secondary">
      {{ progress || '正在准备安装…' }} 关闭预览后任务继续。
    </p>
    <div v-if="result" aria-live="polite" class="flex flex-col gap-2 text-sm">
      <p v-if="result.installed.length" class="text-text-secondary">
        已准备 {{ result.installed.length }} 个节点包。{{
          failed
            ? '请修复下方失败项后重启 ComfyUI。'
            : '请重启 ComfyUI，再重新检查；安装完成不代表节点已加载。'
        }}
      </p>
      <p
        v-if="result.dependenciesError"
        role="alert"
        class="whitespace-pre-wrap break-words text-danger"
      >
        节点源码已下载，但 Python 依赖未安装：{{ result.dependenciesError }}
      </p>
      <p
        v-for="failure in result.failures"
        :key="failure.name"
        role="alert"
        class="break-words text-danger"
      >
        {{ failure.name }}：{{ failure.error }}
      </p>
    </div>
    <WorkflowRunner
      v-if="mode === 'run'"
      :api="api"
      :app="app"
      :workflow="workflow"
      :object-info="objectInfo"
      :workflow-key="workflowKey"
      @launch="act('launch')"
      @save-and-open-webui="act('save')"
      @set-cover="emit('setCover', $event)"
      @close="emit('close')"
    />
    <div v-else class="workflow-layout">
      <WorkflowGraph
        :workflow="workflow"
        :missing="missingTypes"
        :selected="selectedNode"
        @select="locateNode"
      />
      <aside class="min-w-0 space-y-4 overflow-auto" aria-label="工作流检视栏">
        <SegmentedControl
          v-model="inspector"
          :options="sections"
          label="检视内容"
          size="xs"
          variant="inline"
        />
        <WorkflowModels
          v-show="inspector === 'models'"
          :api="api"
          :app="app"
          :workflow="workflow"
          @close="emit('close')"
        />
        <section v-if="inspector === 'parameters'" class="space-y-3">
          <Select
            v-model="selectedNode"
            :options="workflow.nodes"
            option-label="title"
            option-value="id"
            aria-label="选择工作流节点"
            placeholder="选择节点"
            class="w-full"
          />
          <div
            v-if="currentNode"
            ref="parameters"
            tabindex="-1"
            class="kano-settings-group kano-settings-row space-y-2.5"
          >
            <p class="kano-field-label break-all">{{ currentNode.id }} · {{ currentNode.title }}</p>
            <p v-if="currentNode.title !== currentNode.type" class="kano-field-hint break-all">
              {{ currentNode.type }}
            </p>
            <div
              v-if="connectedNeighbors.upstream.length || connectedNeighbors.downstream.length"
              class="space-y-1.5 border-y border-border-light py-2 text-xs"
            >
              <div
                v-if="connectedNeighbors.upstream.length"
                class="flex flex-wrap items-center gap-1"
              >
                <span class="text-text-muted">上游：</span>
                <button
                  v-for="up in connectedNeighbors.upstream"
                  :key="up.id"
                  type="button"
                  class="rounded-md bg-surface-subtle px-1.5 py-0.5 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-base"
                  @click="locateNode(up.id)"
                >
                  {{ up.title }}
                </button>
              </div>
              <div
                v-if="connectedNeighbors.downstream.length"
                class="flex flex-wrap items-center gap-1"
              >
                <span class="text-text-muted">下游：</span>
                <button
                  v-for="down in connectedNeighbors.downstream"
                  :key="down.id"
                  type="button"
                  class="rounded-md bg-surface-subtle px-1.5 py-0.5 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-base"
                  @click="locateNode(down.id)"
                >
                  {{ down.title }}
                </button>
              </div>
            </div>
            <WorkflowParameters
              v-if="
                currentNode.inputs
                  ? Object.keys(currentNode.inputs).length
                  : currentNode.widgets.length
              "
              :key="currentNode.id"
              :values="currentNode.inputs ?? currentNode.widgets"
              :node-type="currentNode.type"
              :node-names="nodeNames"
            />
            <p v-else class="kano-field-hint">此节点没有参数。</p>
          </div>
        </section>
        <section v-if="inspector === 'nodes'" class="space-y-3">
          <p v-if="!app && apps.length" class="kano-field-hint">请选择要检查的 ComfyUI 应用。</p>
          <p
            v-if="checked && !missing.length"
            role="status"
            class="flex items-center gap-1.5 text-sm text-text-secondary"
          >
            <span class="i-lucide-circle-check text-success" aria-hidden="true" />
            <span>所需节点均已加载。</span>
          </p>
          <div v-if="offline" class="space-y-2">
            <p class="kano-field-hint">
              {{
                `离线预检 · 已匹配 ${offline.installed} 种节点，${offline.unknown} 种需启动后确认。`
              }}
            </p>
            <div v-if="offline.issues.length" class="kano-settings-group">
              <div v-for="issue in offline.issues" :key="issue.type" class="kano-settings-row">
                <p class="kano-field-label break-all">{{ issue.type }}</p>
                <p class="kano-field-hint">{{ issue.reason }}</p>
              </div>
            </div>
          </div>
          <SettingsSection
            v-if="checked && missing.length"
            :title="`缺失节点（${missing.length} 种）`"
          >
            <div class="kano-settings-group">
              <div
                v-for="node in missing"
                :key="node.type"
                class="kano-settings-row flex flex-wrap items-center justify-between gap-3"
              >
                <div class="min-w-[min(12rem,100%)] flex-1">
                  <p class="kano-field-label break-all">
                    {{ node.type }}
                    <span class="tabular-nums text-text-description">× {{ node.count }}</span>
                  </p>
                  <p v-if="node.core" class="text-xs text-warning">
                    内置节点不可用，请检查 ComfyUI 版本和启动日志。
                  </p>
                  <p v-else-if="node.installed" class="text-xs text-warning">
                    {{
                      node.installed.enabled
                        ? '节点包已存在但未加载，请重启并检查依赖与日志。'
                        : '节点包已禁用。'
                    }}
                  </p>
                  <p v-else-if="!node.candidates.length" class="kano-field-hint">
                    {{ checking ? '正在匹配来源…' : '未找到可自动安装的来源。' }}
                  </p>
                  <p v-else-if="node.candidates.length === 1" class="kano-field-hint break-all">
                    {{ node.candidates[0].name }} · {{ node.candidates[0].gitUrl }}
                  </p>
                </div>
                <Button
                  size="small"
                  text
                  severity="secondary"
                  icon="i-lucide-locate"
                  :aria-label="`在画布中定位 ${node.type}`"
                  title="在画布中定位此节点"
                  @click="locateNodeByType(node.type)"
                />
                <Button
                  v-if="node.installed && !node.installed.enabled"
                  size="small"
                  class="ml-auto shrink-0"
                  label="启用节点包"
                  severity="secondary"
                  :disabled="!!action || installing || checking"
                  @click="act('enable', node)"
                />
                <Select
                  v-if="node.candidates.length > 1 && !node.installed"
                  v-model="choices[node.type]"
                  :options="node.candidates"
                  option-label="gitUrl"
                  option-value="gitUrl"
                  placeholder="选择节点来源"
                  :aria-label="`${node.type} 的安装来源`"
                  class="kano-select-adaptive ml-auto"
                  :disabled="installing"
                />
              </div>
            </div>
          </SettingsSection>
        </section>
      </aside>
    </div>
  </div>
</template>
<style scoped>
.workflow-preview {
  container: workflow-preview / inline-size;
}
.workflow-layout {
  display: grid;
  gap: 1rem;
  grid-template-columns: minmax(0, 1fr) minmax(19rem, 29%);
  height: clamp(24rem, 68vh, 54rem);
}
@media (min-width: 56.01rem) {
  :global(.p-dialog-maximized) .workflow-preview {
    height: 100%;
  }
  :global(.p-dialog-maximized) .workflow-layout {
    flex: 1 1 0;
    height: auto;
    min-height: 20rem;
  }
}
@container workflow-preview (max-width: 52rem) {
  .workflow-layout {
    height: auto;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(20rem, 45vh) auto;
  }
}
</style>
