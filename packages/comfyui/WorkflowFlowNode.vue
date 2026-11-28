<script setup lang="ts">
import { computed } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { KanoIcon } from '@syncshio/kano-plugin-sdk/host'
import { FLOW_NODE_WIDTH, socketTypeColor, type ComfyFlowNodeData } from './workflow-layout'

const props = defineProps<{
  data: ComfyFlowNodeData
  selected?: boolean
}>()
const emit = defineEmits<{ select: [id: string] }>()

const isSelected = computed(() => Boolean(props.selected || props.data.selected))
const portRowCount = computed(() =>
  Math.max(props.data.inputSlots.length, props.data.outputSlots.length)
)
const portRows = computed(() =>
  Array.from({ length: portRowCount.value }, (_, index) => ({
    index,
    input: props.data.inputSlots[index],
    output: props.data.outputSlots[index]
  }))
)
</script>

<template>
  <div
    role="button"
    tabindex="0"
    :data-node-id="data.id"
    :aria-label="`查看 ${data.title} 的参数`"
    :aria-pressed="isSelected"
    :title="`${data.id} · ${data.title} · ${data.type}${data.missing ? ' · 缺失节点' : ''}`"
    class="comfy-flow-node group relative overflow-visible rounded-lg border bg-surface-group text-left transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kano-focus-ring)]"
    :class="[
      data.missing
        ? 'border-dashed border-danger bg-surface-group'
        : isSelected
          ? 'border-text-link shadow-md ring-2 ring-text-link/30'
          : data.executing
            ? 'border-success shadow-md ring-2 ring-success/30'
            : 'border-border shadow-sm hover:border-border-control-hover',
      (data.muted || data.bypassed) && 'opacity-60'
    ]"
    :style="{ width: FLOW_NODE_WIDTH + 'px' }"
    @keydown.enter.stop.prevent="emit('select', data.id)"
    @keydown.space.stop.prevent="emit('select', data.id)"
  >
    <!-- 顶部语义色条 -->
    <div
      aria-hidden="true"
      class="h-1 w-full rounded-t-[7px]"
      :style="{ backgroundColor: data.missing ? 'var(--kano-danger)' : data.accentColor }"
    />

    <!-- 节点标题栏 -->
    <header class="flex items-start gap-2 px-2.5 pb-1.5 pt-2">
      <span
        class="mt-0.5 grid size-5 shrink-0 place-items-center rounded-md text-xs"
        :class="data.missing ? 'bg-danger/10 text-danger' : 'bg-surface-subtle text-text-secondary'"
      >
        <KanoIcon :name="data.missing ? 'i-lucide-triangle-alert' : data.icon" size="xs" />
      </span>
      <div class="min-w-0 flex-1">
        <div class="flex items-center justify-between gap-1.5">
          <p class="truncate text-[13px] font-medium leading-tight text-text-base">
            {{ data.title }}
          </p>
          <span class="shrink-0 font-mono text-[10px] tabular-nums text-text-muted">
            #{{ data.id }}
          </span>
        </div>
        <p
          v-if="data.type !== data.title"
          class="mt-0.5 truncate font-mono text-[10px] text-text-description"
        >
          {{ data.type }}
        </p>
      </div>
    </header>

    <!-- 缺失 / 静音 / 旁路 / 运行状态提示条 -->
    <div
      v-if="data.missing || data.muted || data.bypassed || data.executing"
      class="flex flex-wrap gap-1 px-2.5 pb-1.5 text-[10px]"
    >
      <span v-if="data.missing" class="rounded bg-danger/10 px-1.5 py-0.5 font-medium text-danger">
        缺失节点
      </span>
      <span v-if="data.muted" class="rounded bg-surface-subtle px-1.5 py-0.5 text-text-muted">
        已静音
      </span>
      <span v-if="data.bypassed" class="rounded bg-surface-subtle px-1.5 py-0.5 text-text-muted">
        已旁路
      </span>
      <span
        v-if="data.executing"
        class="inline-flex items-center gap-1 rounded bg-success/10 px-1.5 py-0.5 font-medium text-success"
      >
        <span class="size-1.5 rounded-full bg-success-dot animate-pulse" />正在执行
      </span>
    </div>

    <!-- 输入/输出端口区 -->
    <div
      v-if="portRows.length"
      class="space-y-0.5 border-t border-border-light/70 py-1.5 text-[11px]"
    >
      <div
        v-for="row in portRows"
        :key="row.index"
        class="relative flex min-h-[20px] items-center justify-between gap-2 px-2.5"
      >
        <Handle
          v-if="row.input"
          :id="'in-' + row.index"
          type="target"
          :position="Position.Left"
          class="comfy-handle"
          :style="{
            backgroundColor: row.input.linked
              ? socketTypeColor(row.input.type)
              : 'var(--kano-surface-workspace)',
            borderColor: socketTypeColor(row.input.type)
          }"
        />
        <span
          v-if="row.input"
          class="min-w-0 flex-1 truncate text-text-secondary"
          :title="row.input.type ? `${row.input.name} (${row.input.type})` : row.input.name"
        >
          {{ row.input.name || row.input.type || '输入' }}
        </span>
        <span v-else class="flex-1" />

        <span
          v-if="row.output"
          class="min-w-0 flex-1 truncate text-right text-text-secondary"
          :title="row.output.type ? `${row.output.name} (${row.output.type})` : row.output.name"
        >
          {{ row.output.name || row.output.type || '输出' }}
        </span>
        <Handle
          v-if="row.output"
          :id="'out-' + row.index"
          type="source"
          :position="Position.Right"
          class="comfy-handle"
          :style="{
            backgroundColor: row.output.linked
              ? socketTypeColor(row.output.type)
              : 'var(--kano-surface-workspace)',
            borderColor: socketTypeColor(row.output.type)
          }"
        />
      </div>
    </div>
    <!-- 无端口声明时的兜底隐式锚点 -->
    <template v-else>
      <Handle id="in-0" type="target" :position="Position.Left" class="comfy-handle-hidden" />
      <Handle id="out-0" type="source" :position="Position.Right" class="comfy-handle-hidden" />
    </template>

    <!-- 关键参数摘要 -->
    <div
      v-if="data.summaryRows.length"
      class="space-y-1 rounded-b-[7px] border-t border-border-light/70 bg-surface-subtle/60 px-2.5 py-1.5 text-[11px]"
    >
      <div
        v-for="row in data.summaryRows"
        :key="row.label + row.value"
        class="flex items-baseline justify-between gap-2"
      >
        <span class="shrink-0 text-text-muted">{{ row.label }}</span>
        <span
          class="min-w-0 truncate font-mono text-text-secondary tabular-nums"
          :title="row.value"
        >
          {{ row.value }}
        </span>
      </div>
    </div>

    <!-- 注释节点正文 -->
    <p
      v-else-if="data.noteText"
      class="line-clamp-3 rounded-b-[7px] border-t border-border-light/70 bg-surface-subtle/60 px-2.5 py-1.5 text-[11px] leading-relaxed text-text-secondary"
    >
      {{ data.noteText }}
    </p>
  </div>
</template>

<style scoped>
.comfy-handle {
  width: 9px;
  height: 9px;
  border-width: 1.5px;
  border-style: solid;
  border-radius: 9999px;
  pointer-events: none;
}
.comfy-handle-hidden {
  width: 6px;
  height: 6px;
  opacity: 0;
  pointer-events: none;
}
</style>
