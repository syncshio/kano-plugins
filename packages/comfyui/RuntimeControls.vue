<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import {
  Button,
  CapacityMeter,
  ConfirmDialog,
  DataList,
  DataRow,
  EmptyState,
  InspectorDrawer,
  KanoBadge,
  KanoIcon,
  ProgressBar
} from '@syncshio/kano-plugin-sdk/host'
import { getWebViewUrl } from './configuration'
import {
  clearPendingQueue,
  createLiveExecutionMonitor,
  createRuntimeMonitor,
  deleteQueueItems,
  hasQueuedWork,
  readRuntimeSnapshot,
  sendRuntimeCommand,
  type LiveExecutionState,
  type QueueDetails,
  type RuntimeCommand,
  type RuntimeStatus
} from './runtime-control'

const props = defineProps<{ app: AppInstance; api: PluginApi }>()
const host = ref<HTMLElement>()
const inView = ref(false)
const visible = ref(false)
const status = ref<RuntimeStatus>()
const queue = shallowRef<QueueDetails>({ running: [], pending: [] })
const live = shallowRef<LiveExecutionState>({ connected: false })
const error = ref('')
const pending = ref<RuntimeCommand>()
const queueBusy = ref('')
const drawerOpen = ref(false)
const confirmClearOpen = ref(false)
const endpoint = computed(() =>
  (props.app.webUrl || getWebViewUrl(props.app.params)).replace(/\/$/, '')
)
const active = computed(
  () => visible.value && (inView.value || drawerOpen.value) && props.app.status === 'running'
)
let observer: IntersectionObserver | undefined
let monitor: ReturnType<typeof createRuntimeMonitor> | undefined
let wsMonitor: ReturnType<typeof createLiveExecutionMonitor> | undefined
let generation = 0
function visibilityChanged() {
  visible.value = document.visibilityState === 'visible'
}

function activeNodeNames(): Record<string, string> {
  const names: Record<string, string> = {}
  for (const item of queue.value.running) Object.assign(names, item.nodeNames)
  for (const item of queue.value.pending) Object.assign(names, item.nodeNames)
  return names
}

watch(
  [() => props.app.id, () => props.app.executionId, () => props.app.status, endpoint],
  () => {
    ++generation
    monitor?.setActive(false)
    wsMonitor?.setActive(false)
    status.value = undefined
    queue.value = { running: [], pending: [] }
    live.value = { connected: false }
    pending.value = undefined
    queueBusy.value = ''
    drawerOpen.value = false
    confirmClearOpen.value = false
    error.value = ''
    const currentEndpoint = endpoint.value
    const pollMonitor = createRuntimeMonitor(
      async () => {
        const snapshot = await readRuntimeSnapshot(props.api.http, currentEndpoint)
        queue.value = snapshot.queue
        return snapshot.status
      },
      (value) => {
        status.value = value
        error.value = ''
      },
      (cause) => {
        error.value = cause instanceof Error ? cause.message : String(cause)
      },
      () => props.api.ui.notifyDesktop('ComfyUI 生成已完成', props.app.name)
    )
    monitor = pollMonitor
    wsMonitor = createLiveExecutionMonitor({
      http: props.api.http,
      endpoint: currentEndpoint,
      getNodeNames: activeNodeNames,
      onState(next) {
        live.value = next
      },
      onQueueHint() {
        pollMonitor.triggerNow()
      },
      onExecutionError(detail) {
        const prefix = detail.nodeType ? `${detail.nodeType}：` : ''
        props.api.ui.notifyDesktop(
          'ComfyUI 生成出错',
          `${props.app.name} · ${prefix}${detail.message}`
        )
      }
    })
    pollMonitor.setActive(active.value)
    wsMonitor.setActive(active.value)
  },
  { immediate: true }
)
watch(active, (value) => {
  monitor?.setActive(value)
  wsMonitor?.setActive(value)
})
onMounted(() => {
  visibilityChanged()
  document.addEventListener('visibilitychange', visibilityChanged)
  observer = new IntersectionObserver(([entry]) => {
    inView.value = entry.isIntersecting
  })
  if (host.value) observer.observe(host.value)
})
onUnmounted(() => {
  generation++
  monitor?.setActive(false)
  wsMonitor?.setActive(false)
  observer?.disconnect()
  document.removeEventListener('visibilitychange', visibilityChanged)
})

const gib = (bytes: number) => (bytes / 1024 ** 3).toFixed(2)
const devices = computed(() =>
  (status.value?.devices ?? []).map((device) => {
    const used = device.used ?? device.reserved ?? 0
    return {
      ...device,
      percent: Math.min(100, (100 * used) / device.total),
      summary: gib(used) + ' / ' + gib(device.total) + ' GiB',
      detail:
        device.allocated !== undefined && device.reserved !== undefined
          ? 'PyTorch 已分配 ' +
            gib(device.allocated) +
            ' GiB，已保留 ' +
            gib(device.reserved) +
            ' GiB'
          : '设备显存占用 ' + gib(used) + ' GiB'
    }
  })
)
const canInterrupt = computed(() => hasQueuedWork(status.value))
const stepPercent = computed(() => {
  const { step, maxSteps } = live.value
  if (step === undefined || !maxSteps || maxSteps <= 0) return undefined
  return Math.max(0, Math.min(100, Math.round((step / maxSteps) * 100)))
})
const currentNodeTitle = computed(() => {
  const { nodeId, nodeLabel } = live.value
  if (!nodeId) return nodeLabel
  const names = activeNodeNames()
  return names[nodeId] || nodeLabel || `节点 #${nodeId}`
})
const isExecuting = computed(
  () =>
    (status.value?.running ?? 0) > 0 ||
    Boolean(live.value.nodeId) ||
    stepPercent.value !== undefined
)

async function send(command: RuntimeCommand) {
  if (pending.value || !active.value || (command === 'interrupt' && !canInterrupt.value)) return
  const current = generation
  pending.value = command
  try {
    await sendRuntimeCommand(props.api.http, endpoint.value, command)
    if (current === generation) {
      props.api.ui.toast.success(
        command === 'free' ? '已请求卸载模型并释放显存' : '已请求中断当前生成'
      )
      monitor?.triggerNow()
    }
  } catch (cause) {
    if (current === generation)
      props.api.ui.toast.exception(command === 'free' ? '释放显存失败' : '中断生成失败', cause)
  } finally {
    if (current === generation) pending.value = undefined
  }
}

async function removeQueued(promptId: string) {
  if (queueBusy.value || !active.value) return
  const current = generation
  queueBusy.value = promptId
  try {
    await deleteQueueItems(props.api.http, endpoint.value, [promptId])
    if (current === generation) {
      props.api.ui.toast.success('已从排队列表移除任务')
      monitor?.triggerNow()
    }
  } catch (cause) {
    if (current === generation) props.api.ui.toast.exception('移除排队任务失败', cause)
  } finally {
    if (current === generation) queueBusy.value = ''
  }
}

async function clearAllPending() {
  if (queueBusy.value || !active.value) return
  confirmClearOpen.value = false
  const current = generation
  queueBusy.value = 'clear-all'
  try {
    await clearPendingQueue(props.api.http, endpoint.value)
    if (current === generation) {
      props.api.ui.toast.success('已清空等待队列')
      monitor?.triggerNow()
    }
  } catch (cause) {
    if (current === generation) props.api.ui.toast.exception('清空队列失败', cause)
  } finally {
    if (current === generation) queueBusy.value = ''
  }
}
</script>

<template>
  <section ref="host" aria-label="ComfyUI 实时状态" class="kano-card space-y-3 p-4 text-sm">
    <div class="flex flex-wrap items-center gap-x-5 gap-y-2">
      <p v-if="error" role="status" class="min-w-0 max-w-full break-words text-warning">
        状态读取失败 · {{ error }}
      </p>
      <template v-else-if="status">
        <button
          type="button"
          class="kano-nav-item inline-flex h-7 items-center gap-2 rounded-md px-2 text-sm tabular-nums"
          aria-label="查看 ComfyUI 实时队列详情"
          @click="drawerOpen = true"
        >
          <span
            v-if="status.running > 0"
            aria-hidden="true"
            class="size-2 shrink-0 rounded-full bg-success-dot motion-safe:animate-pulse"
          />
          <span>运行中 {{ status.running }} · 排队 {{ status.pending }}</span>
          <KanoIcon name="i-lucide-chevron-right" size="sm" class="text-text-muted" />
        </button>
        <div
          v-for="(device, index) in devices"
          :key="index"
          class="min-w-0 max-w-full flex-[1_1_11rem] text-xs"
          :title="device.detail"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="min-w-0 truncate text-text-secondary">{{
              devices.length > 1
                ? device.name
                : device.used === undefined
                  ? '显存保留量'
                  : '显存占用'
            }}</span>
            <span class="shrink-0 tabular-nums">{{ device.summary }}</span>
          </div>
          <CapacityMeter
            class="mt-1"
            :label="device.name + ' 显存占用'"
            :percent="device.percent"
            :description="device.detail"
          />
        </div>
        <span v-if="!status.devices.length" class="text-xs text-text-muted"
          >当前设备未提供独立显存统计</span
        >
      </template>
      <span v-else role="status" class="text-text-muted">正在读取队列与显存…</span>
      <div class="ml-auto flex flex-wrap items-center gap-2">
        <Button
          v-if="canInterrupt || pending === 'interrupt'"
          size="small"
          severity="secondary"
          label="中断生成"
          icon="i-lucide-square"
          :disabled="!!pending || !canInterrupt"
          :loading="pending === 'interrupt'"
          @click="send('interrupt')"
        />
        <Button
          size="small"
          severity="secondary"
          label="释放显存"
          icon="i-lucide-memory-stick"
          :disabled="!!pending"
          :loading="pending === 'free'"
          @click="send('free')"
        />
      </div>
    </div>

    <!-- 实时采样步数与潜空间预览（仅执行中显示，健康空闲态保持静音） -->
    <div
      v-if="isExecuting && (currentNodeTitle || stepPercent !== undefined || live.previewUrl)"
      class="flex items-center gap-3 border-t border-border-light pt-3"
    >
      <button
        v-if="live.previewUrl"
        type="button"
        class="relative size-11 shrink-0 overflow-hidden rounded-md border border-border-light bg-surface-subtle"
        aria-label="在队列面板查看大图预览"
        @click="drawerOpen = true"
      >
        <img :src="live.previewUrl" alt="生成中预览" class="size-full object-cover" />
      </button>
      <div class="min-w-0 flex-1 space-y-1.5">
        <div class="flex items-center justify-between gap-2 text-xs">
          <span class="min-w-0 truncate font-medium text-text-base">{{
            currentNodeTitle || '正在执行工作流'
          }}</span>
          <span
            v-if="live.step !== undefined && live.maxSteps"
            class="shrink-0 tabular-nums text-text-secondary"
          >
            {{ live.step }} / {{ live.maxSteps }} 步（{{ stepPercent }}%）
          </span>
        </div>
        <ProgressBar
          v-if="stepPercent !== undefined"
          :value="stepPercent"
          :show-value="false"
          class="kano-progress !h-1.5"
          data-status="running"
        />
      </div>
    </div>

    <!-- 最近一次工作流执行错误 -->
    <div
      v-if="live.lastError"
      role="alert"
      class="flex flex-wrap items-start justify-between gap-2 border-t border-border-light pt-3 text-xs text-danger"
    >
      <p class="min-w-0 flex-1 break-words">
        <span v-if="live.lastError.nodeType" class="font-medium"
          >{{ live.lastError.nodeType }}：</span
        >
        <span>{{ live.lastError.message }}</span>
      </p>
      <Button
        size="small"
        text
        severity="secondary"
        icon="i-lucide-x"
        aria-label="关闭错误提示"
        @click="wsMonitor?.clearError()"
      />
    </div>
  </section>

  <InspectorDrawer v-model:visible="drawerOpen" title="实时队列">
    <template #header-actions>
      <Button
        v-if="queue.pending.length"
        size="small"
        text
        severity="danger"
        label="清空排队"
        :loading="queueBusy === 'clear-all'"
        :disabled="!!queueBusy || !!pending"
        @click="confirmClearOpen = true"
      />
    </template>

    <div class="space-y-5">
      <section
        v-if="live.previewUrl || (isExecuting && (currentNodeTitle || stepPercent !== undefined))"
        class="space-y-2.5"
      >
        <h3 class="kano-section-title">当前进度</h3>
        <div
          v-if="live.previewUrl"
          class="overflow-hidden rounded-xl border border-border-light bg-surface-subtle"
        >
          <img
            :src="live.previewUrl"
            alt="实时潜空间预览"
            class="mx-auto max-h-64 w-full object-contain"
          />
        </div>
        <div class="space-y-1.5 text-xs">
          <div class="flex items-center justify-between gap-2">
            <span class="min-w-0 truncate font-medium text-text-base">{{
              currentNodeTitle || '正在执行'
            }}</span>
            <span
              v-if="live.step !== undefined && live.maxSteps"
              class="shrink-0 tabular-nums text-text-secondary"
            >
              {{ live.step }} / {{ live.maxSteps }}
            </span>
          </div>
          <ProgressBar
            v-if="stepPercent !== undefined"
            :value="stepPercent"
            :show-value="false"
            class="kano-progress !h-1.5"
            data-status="running"
          />
        </div>
      </section>

      <section class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <h3 class="kano-section-title">正在运行</h3>
          <KanoBadge v-if="queue.running.length" :label="String(queue.running.length)" />
        </div>
        <DataList v-if="queue.running.length" aria-label="正在运行的生成任务">
          <DataRow v-for="item in queue.running" :key="item.promptId">
            <template #leading>
              <span class="size-2 shrink-0 rounded-full bg-success-dot motion-safe:animate-pulse" />
            </template>
            <div class="min-w-0">
              <p class="kano-field-label truncate" :title="item.summary || `任务 #${item.number}`">
                {{ item.summary || `任务 #${item.number}` }}
              </p>
              <p class="kano-field-hint tabular-nums">
                #{{ item.number }} · {{ item.nodeCount }} 个节点
              </p>
            </div>
            <template #actions>
              <Button
                size="small"
                severity="secondary"
                label="中断"
                :loading="pending === 'interrupt'"
                :disabled="!!pending"
                @click="send('interrupt')"
              />
            </template>
          </DataRow>
        </DataList>
        <p v-else class="kano-field-hint">当前没有正在执行的任务</p>
      </section>

      <section class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <h3 class="kano-section-title">等待排队</h3>
          <KanoBadge v-if="queue.pending.length" :label="String(queue.pending.length)" />
        </div>
        <DataList v-if="queue.pending.length" aria-label="排队中的生成任务">
          <DataRow v-for="item in queue.pending" :key="item.promptId">
            <div class="min-w-0">
              <p class="kano-field-label truncate" :title="item.summary || `任务 #${item.number}`">
                {{ item.summary || `任务 #${item.number}` }}
              </p>
              <p class="kano-field-hint tabular-nums">
                #{{ item.number }} · {{ item.nodeCount }} 个节点
              </p>
            </div>
            <template #actions>
              <Button
                size="small"
                text
                severity="danger"
                icon="i-lucide-x"
                aria-label="取消排队任务"
                title="取消排队任务"
                :loading="queueBusy === item.promptId"
                :disabled="!!queueBusy"
                @click="removeQueued(item.promptId)"
              />
            </template>
          </DataRow>
        </DataList>
        <EmptyState v-else icon="i-lucide-list-checks" title="等待队列为空" />
      </section>
    </div>
  </InspectorDrawer>

  <ConfirmDialog
    v-model:visible="confirmClearOpen"
    title="清空等待队列？"
    :message="`将取消 ${queue.pending.length} 个尚未开始执行的排队任务，正在生成的任务不受影响。`"
    type="danger"
    confirm-text="清空排队"
    @confirm="clearAllPending"
  />
</template>
