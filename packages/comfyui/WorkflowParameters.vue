<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button, CopyButton, Disclosure } from '@syncshio/kano-plugin-sdk/host'
import { parameterRows } from './workflow-presentation'
const props = defineProps<{
  values: Record<string, unknown> | unknown[]
  nodeType?: string
  nodeNames?: Record<string, string>
}>()
const limit = ref(50)
const open = ref<Record<string, boolean>>({})
const rows = computed(() =>
  parameterRows(props.values, props.nodeType).map((row) => {
    const link = row.group
    if (
      Array.isArray(link) &&
      link.length === 2 &&
      Number.isInteger(link[1]) &&
      props.nodeNames?.[String(link[0])]
    )
      return {
        ...row,
        group: undefined,
        text: props.nodeNames[String(link[0])] + ' · 输出 ' + (Number(link[1]) + 1)
      }
    return row
  })
)
</script>
<template>
  <dl class="min-w-0 divide-y divide-border-light">
    <div v-for="row in rows.slice(0, limit)" :key="row.key" class="group py-2">
      <template v-if="row.group">
        <dt class="sr-only">{{ row.label }}</dt>
        <dd>
          <Disclosure v-model:open="open[row.key]" variant="subtle" :title="row.label"
            ><WorkflowParameters v-if="open[row.key]" :values="row.group" :node-names="nodeNames"
          /></Disclosure>
        </dd>
      </template>
      <template v-else>
        <dt class="text-xs text-text-muted">{{ row.label }}</dt>
        <dd class="mt-0.5 flex min-w-0 items-start justify-between gap-2">
          <span
            class="min-w-0 flex-1 max-h-44 overflow-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm leading-6 tabular-nums"
            >{{ row.text }}</span
          >
          <CopyButton
            v-if="row.copy"
            :text="row.text"
            :label="'复制 ' + row.label"
            class="-mt-0.5 shrink-0"
            :class="{ 'kano-row-actions': row.text.length < 80 && !row.text.includes('\n') }"
          /></dd
      ></template>
    </div>
  </dl>
  <Button
    v-if="rows.length > limit"
    label="显示更多参数"
    size="small"
    class="mt-2"
    text
    severity="secondary"
    @click="limit += 50"
  />
</template>
