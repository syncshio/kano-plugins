<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { VueFlow, useVueFlow, type Node } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { MiniMap } from '@vue-flow/minimap'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/minimap/dist/style.css'
import { Button, KanoIcon } from '@syncshio/kano-plugin-sdk/host'
import type { Workflow } from './workflow'
import { buildVueFlowElements, FLOW_NODE_WIDTH, type ComfyFlowNodeData } from './workflow-layout'
import WorkflowFlowNode from './WorkflowFlowNode.vue'
import WorkflowGroupNode from './WorkflowGroupNode.vue'

const props = defineProps<{
  workflow: Workflow
  missing: string[]
  selected?: string
  executingNodeId?: string
}>()
const emit = defineEmits<{ select: [id: string] }>()

const canRenderFlow =
  typeof window !== 'undefined' &&
  typeof document !== 'undefined' &&
  typeof ResizeObserver !== 'undefined'

const flowId = 'comfy-wf-' + crypto.randomUUID().slice(0, 8)
const { fitView, zoomIn, zoomOut, setCenter, viewport, findNode } = useVueFlow(flowId)

const missingTypes = computed(() => new Set(props.missing))
const allMissing = computed(() =>
  props.workflow.nodes.filter((node) => missingTypes.value.has(node.type))
)
const locatedId = ref('')
const showMinimap = ref(true)
const showAllNodes = ref(false)
const autoLayout = ref(props.workflow.format === 'prompt')
const searchQuery = ref('')
const searchFocused = ref(false)
let lastCanvasSelectedId = ''

watch(
  () => props.workflow,
  (wf) => {
    locatedId.value = ''
    searchQuery.value = ''
    showAllNodes.value = false
    lastCanvasSelectedId = ''
    autoLayout.value = wf.format === 'prompt'
    if (canRenderFlow) {
      void nextTick(() => fitView({ padding: 0.16, duration: 220 }))
    }
  }
)

const built = computed(() =>
  buildVueFlowElements(props.workflow, {
    missingTypes: missingTypes.value,
    selectedId: props.selected,
    executingNodeId: props.executingNodeId,
    autoLayout: autoLayout.value,
    maxNodes: showAllNodes.value ? Number.POSITIVE_INFINITY : 800
  })
)

const zoomPercent = computed(() => Math.round((viewport.value?.zoom ?? 1) * 100))

const searchResults = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return []
  return props.workflow.nodes
    .filter(
      (node) =>
        node.title.toLowerCase().includes(q) ||
        node.type.toLowerCase().includes(q) ||
        node.id.toLowerCase() === q
    )
    .slice(0, 8)
})

function selectFromCanvas(id: string) {
  lastCanvasSelectedId = id
  emit('select', id)
}

function onFlowNodeClick({ node }: { node: Node }) {
  if (node.type === 'comfy-node') {
    searchFocused.value = false
    selectFromCanvas(node.id)
  }
}

function focusNodeById(id: string) {
  lastCanvasSelectedId = ''
  emit('select', id)
  if (!canRenderFlow) return
  void nextTick(() => {
    const flowNode = findNode(id)
    if (!flowNode) return
    const width = flowNode.dimensions?.width || FLOW_NODE_WIDTH
    const height = flowNode.dimensions?.height || 120
    void setCenter(flowNode.position.x + width / 2, flowNode.position.y + height / 2, {
      zoom: Math.max(0.85, Math.min(1.15, viewport.value?.zoom ?? 1)),
      duration: 240
    })
  })
}

watch(
  () => props.selected,
  (id) => {
    if (!id) return
    if (id === lastCanvasSelectedId) {
      lastCanvasSelectedId = ''
      return
    }
    if (!canRenderFlow) return
    const flowNode = findNode(id)
    if (!flowNode) return
    const width = flowNode.dimensions?.width || FLOW_NODE_WIDTH
    const height = flowNode.dimensions?.height || 120
    void setCenter(flowNode.position.x + width / 2, flowNode.position.y + height / 2, {
      zoom: Math.max(0.75, viewport.value?.zoom ?? 0.9),
      duration: 220
    })
  }
)

function handleFit() {
  if (canRenderFlow) void fitView({ padding: 0.16, duration: 240 })
}

function handleZoomIn() {
  if (canRenderFlow) void zoomIn({ duration: 160 })
}

function handleZoomOut() {
  if (canRenderFlow) void zoomOut({ duration: 160 })
}

function toggleAutoLayout() {
  autoLayout.value = !autoLayout.value
  if (canRenderFlow) {
    void nextTick(() => fitView({ padding: 0.16, duration: 260 }))
  }
}

function nextMissing() {
  const list = allMissing.value
  if (!list.length) return
  const index = list.findIndex((node) => node.id === locatedId.value)
  const node = list[(index + 1) % list.length]
  locatedId.value = node.id
  focusNodeById(node.id)
}

function pickSearchMatch(id: string) {
  searchQuery.value = ''
  searchFocused.value = false
  focusNodeById(id)
}

function minimapNodeColor(node: Node): string {
  if (node.type === 'comfy-group') return 'transparent'
  const data = node.data as ComfyFlowNodeData | undefined
  if (!data) return 'var(--kano-border)'
  if (data.missing) return 'var(--kano-danger)'
  if (data.selected) return 'var(--kano-text-link)'
  if (data.executing) return 'var(--kano-success)'
  return data.accentColor || 'var(--kano-text-description)'
}
</script>

<template>
  <div
    class="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface-subtle"
  >
    <div class="comfy-flow-shell relative min-h-0 flex-1" role="region" aria-label="工作流节点画布">
      <!-- 左上角悬浮：节点快速搜索与缺失跳转 -->
      <div
        class="absolute left-3 top-3 z-20 flex max-w-[min(22rem,calc(100%-1.5rem))] flex-col gap-1.5"
      >
        <div class="flex items-center gap-1.5">
          <div
            class="relative flex h-8 flex-1 items-center rounded-full border border-border bg-surface-overlay/90 px-2.5 shadow-sm backdrop-blur-md focus-within:border-[var(--kano-focus-ring)]"
          >
            <KanoIcon name="i-lucide-search" size="xs" class="mr-1.5 shrink-0 text-text-muted" />
            <input
              v-model="searchQuery"
              type="text"
              aria-label="在画布中搜索节点"
              placeholder="定位节点名称、类型或 #ID…"
              class="w-full min-w-0 bg-transparent text-xs text-text-base placeholder:text-text-muted focus:outline-none"
              @focus="searchFocused = true"
              @blur="searchFocused = false"
              @keydown.enter.prevent="searchResults[0] && pickSearchMatch(searchResults[0].id)"
              @keydown.esc="searchQuery = ''"
            />
            <button
              v-if="searchQuery"
              type="button"
              aria-label="清空节点搜索"
              class="ml-1 text-text-muted hover:text-text-base"
              @mousedown.prevent="searchQuery = ''"
            >
              <KanoIcon name="i-lucide-x" size="xs" />
            </button>
          </div>
          <button
            v-if="allMissing.length"
            type="button"
            class="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-danger/40 bg-surface-overlay/95 px-2.5 text-xs font-medium text-danger shadow-sm backdrop-blur-md transition-colors hover:bg-danger/10"
            title="定位下一个缺失节点"
            @click="nextMissing"
          >
            <KanoIcon name="i-lucide-triangle-alert" size="xs" />
            <span class="tabular-nums">缺失 {{ allMissing.length }}</span>
          </button>
        </div>

        <ul
          v-if="searchFocused && searchResults.length"
          role="listbox"
          aria-label="匹配的画布节点"
          class="max-h-56 overflow-y-auto rounded-xl border border-border bg-surface-overlay/95 p-1 shadow-md backdrop-blur-md"
        >
          <li v-for="match in searchResults" :key="match.id">
            <button
              type="button"
              class="kano-nav-item flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs"
              @mousedown.prevent="pickSearchMatch(match.id)"
            >
              <span class="min-w-0 truncate font-medium text-text-base">{{ match.title }}</span>
              <span class="shrink-0 font-mono text-[10px] text-text-muted"> #{{ match.id }} </span>
            </button>
          </li>
        </ul>
      </div>

      <!-- 右下角悬浮：画布缩放、自动布局与小地图工具条 -->
      <div
        role="group"
        aria-label="画布控制"
        class="absolute bottom-3 right-3 z-20 flex items-center gap-0.5 rounded-full border border-border bg-surface-overlay/90 p-1 shadow-sm backdrop-blur-md"
      >
        <Button
          size="small"
          icon="i-lucide-zoom-out"
          aria-label="缩小"
          title="缩小"
          text
          rounded
          severity="secondary"
          @click="handleZoomOut"
        />
        <span
          v-if="canRenderFlow"
          class="min-w-[2.6rem] select-none text-center text-[11px] tabular-nums text-text-secondary"
          title="当前缩放比例"
        >
          {{ zoomPercent }}%
        </span>
        <Button
          size="small"
          icon="i-lucide-zoom-in"
          aria-label="放大"
          title="放大"
          text
          rounded
          severity="secondary"
          @click="handleZoomIn"
        />
        <Button
          size="small"
          icon="i-lucide-scan"
          aria-label="适应画布"
          title="适应画布"
          text
          rounded
          severity="secondary"
          @click="handleFit"
        />
        <Button
          size="small"
          :icon="autoLayout ? 'i-lucide-undo-2' : 'i-lucide-layout-grid'"
          :aria-label="autoLayout ? '恢复原始布局' : '自动整理布局'"
          :title="autoLayout ? '恢复原始布局' : '自动整理布局（Dagre 从左到右）'"
          text
          rounded
          severity="secondary"
          :disabled="workflow.format === 'prompt'"
          @click="toggleAutoLayout"
        />
        <Button
          v-if="canRenderFlow"
          size="small"
          icon="i-lucide-map"
          :aria-label="showMinimap ? '隐藏小地图' : '显示小地图'"
          :title="showMinimap ? '隐藏小地图' : '显示小地图'"
          :aria-pressed="showMinimap"
          text
          rounded
          severity="secondary"
          @click="showMinimap = !showMinimap"
        />
        <Button
          v-if="allMissing.length"
          size="small"
          icon="i-lucide-locate"
          aria-label="定位下一个缺失节点"
          title="定位下一个缺失节点"
          text
          rounded
          severity="secondary"
          @click="nextMissing"
        />
      </div>

      <!-- 浏览器 / Electron 环境：完整 Vue Flow 交互式节点画布 -->
      <VueFlow
        v-if="canRenderFlow"
        :id="flowId"
        :nodes="built.nodes"
        :edges="built.edges"
        :min-zoom="0.15"
        :max-zoom="2.2"
        :fit-view-on-init="true"
        :only-render-visible-elements="true"
        :nodes-connectable="false"
        :edges-updatable="false"
        :delete-key-code="null"
        class="h-full w-full"
        @node-click="onFlowNodeClick"
        @pane-click="searchFocused = false"
      >
        <Background pattern-color="var(--kano-border)" :gap="18" :size="1.2" />
        <template #node-comfy-node="nodeProps">
          <WorkflowFlowNode
            :data="nodeProps.data"
            :selected="nodeProps.selected"
            @select="selectFromCanvas"
          />
        </template>
        <template #node-comfy-group="groupProps">
          <WorkflowGroupNode :data="groupProps.data" />
        </template>
        <MiniMap
          v-if="showMinimap"
          position="bottom-left"
          pannable
          zoomable
          :node-color="minimapNodeColor"
          mask-color="var(--kano-minimap-mask, rgba(0, 0, 0, 0.08))"
          class="comfy-minimap"
        />
      </VueFlow>

      <!-- 非 DOM / SSR 环境降级语义视图（保证单元测试与服务端渲染稳定） -->
      <div
        v-else
        class="flex h-full flex-wrap content-start gap-2.5 overflow-auto p-4 pt-14"
        role="group"
        aria-label="工作流节点连接预览"
      >
        <div
          v-for="node in built.nodes.filter((n) => n.type === 'comfy-node')"
          :key="node.id"
          role="button"
          tabindex="0"
          :data-node-id="node.id"
          :aria-label="`查看 ${(node.data as ComfyFlowNodeData).title} 的参数`"
          :aria-pressed="selected === node.id"
          class="kano-card min-w-[13rem] max-w-[16rem] p-2.5 text-left text-xs"
          :class="(node.data as ComfyFlowNodeData).missing && 'border-dashed border-danger'"
          @click="emit('select', node.id)"
          @keydown.enter.prevent="emit('select', node.id)"
          @keydown.space.prevent="emit('select', node.id)"
        >
          <p class="font-medium text-text-base">{{ (node.data as ComfyFlowNodeData).title }}</p>
          <p v-if="(node.data as ComfyFlowNodeData).missing" class="text-danger">
            {{ (node.data as ComfyFlowNodeData).type }} · 缺失节点
          </p>
          <p
            v-else-if="
              (node.data as ComfyFlowNodeData).type !== (node.data as ComfyFlowNodeData).title
            "
            class="text-text-muted"
          >
            {{ (node.data as ComfyFlowNodeData).type }}
          </p>
        </div>
      </div>
    </div>

    <div
      v-if="built.truncated"
      class="flex flex-wrap items-center justify-between gap-2 border-t border-border-light px-3 py-2 kano-field-hint"
    >
      <span> 已优先渲染 800 个节点与末端输出节点（共 {{ built.totalNodes }} 个）。 </span>
      <Button
        size="small"
        text
        severity="secondary"
        :label="`显示全部 ${built.totalNodes} 个节点`"
        @click="showAllNodes = true"
      />
    </div>
  </div>
</template>

<style scoped>
.comfy-flow-shell :deep(.vue-flow__pane) {
  cursor: grab;
}
.comfy-flow-shell :deep(.vue-flow__pane:active) {
  cursor: grabbing;
}
.comfy-flow-shell :deep(.vue-flow__minimap) {
  border-radius: 10px;
  border: 1px solid var(--kano-border);
  background: var(--kano-surface-overlay);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.08);
  margin: 0 0 12px 12px;
  overflow: hidden;
}
.comfy-flow-shell :deep(.vue-flow__edge-path) {
  transition:
    opacity 140ms ease,
    stroke-width 140ms ease;
}
</style>
