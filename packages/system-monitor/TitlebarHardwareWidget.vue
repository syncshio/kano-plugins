<script setup lang="ts">
import { computed, nextTick, onMounted, onScopeDispose, ref, shallowRef, useId, watch } from 'vue'
import type {
  PluginApi,
  PluginHardwareGpuSnapshot,
  PluginHardwareSnapshot
} from '@syncshio/kano-plugin-sdk'
import { Button, CapacityMeter, Checkbox, KanoIcon } from '@syncshio/kano-plugin-sdk/host'
import manifest from './plugin.json'

defineOptions({ inheritAttrs: false })
const { api } = defineProps<{ api: PluginApi }>()
const panelId = useId()
const panel = ref<HTMLElement>()
const anchor = ref<HTMLElement>()
const open = ref(false)
const availableWidth = ref(0)
const position = ref({ top: '0px', left: '0px' })
let slotObserver: ResizeObserver | undefined
const snapshot = shallowRef<PluginHardwareSnapshot | null>(null)
const pinnedGpuId = ref<string | null>(null)
const defaults = Object.fromEntries(manifest.settings.map((field) => [field.id, field.default]))
const settings = ref({ ...defaults })
const refreshing = ref(false)
const saving = ref(false)
const error = ref('')
let settingsRevision = 0
let disposed = false

const VENDOR_PRIORITY: Record<string, number> = {
  nvidia: 4,
  apple: 3,
  amd: 2,
  intel: 1
}

function gpuVendor(card: PluginHardwareGpuSnapshot): string {
  if (card.vendor) return card.vendor
  const prefix = card.id.split('-')[0]?.toLowerCase()
  if (prefix && prefix in VENDOR_PRIORITY) return prefix
  const name = card.name.toLowerCase()
  if (
    name.includes('nvidia') ||
    name.includes('geforce') ||
    name.includes('rtx') ||
    name.includes('gtx')
  )
    return 'nvidia'
  if (name.includes('apple')) return 'apple'
  if (name.includes('amd') || name.includes('radeon')) return 'amd'
  if (name.includes('intel')) return 'intel'
  return 'unknown'
}

function hasLiveGpuReading(card: PluginHardwareGpuSnapshot): boolean {
  return (
    card.vramUsedPercent !== null ||
    (card.vramUsedBytes !== null && card.vramTotalBytes !== null) ||
    card.utilizationPercent != null ||
    card.temperatureC != null
  )
}

function compareGpuPriority(a: PluginHardwareGpuSnapshot, b: PluginHardwareGpuSnapshot): number {
  const vendorDiff = (VENDOR_PRIORITY[gpuVendor(b)] ?? 0) - (VENDOR_PRIORITY[gpuVendor(a)] ?? 0)
  if (vendorDiff !== 0) return vendorDiff
  const vramDiff = (b.vramTotalBytes ?? 0) - (a.vramTotalBytes ?? 0)
  if (vramDiff !== 0) return vramDiff
  const percentDiff = (b.vramUsedPercent ?? -1) - (a.vramUsedPercent ?? -1)
  if (percentDiff !== 0) return percentDiff
  return (b.utilizationPercent ?? -1) - (a.utilizationPercent ?? -1)
}

function applySettings(stored: Record<string, unknown>) {
  settings.value = Object.fromEntries(
    manifest.settings.map(({ id, default: fallback }) => [
      id,
      typeof stored[id] === 'boolean' ? stored[id] : fallback
    ])
  )
}

const hardwareObserver = api.system.observeHardware((sample) => {
  if (sample?.serverId !== snapshot.value?.serverId) pinnedGpuId.value = null
  snapshot.value = sample
})
onScopeDispose(() => hardwareObserver.dispose())
const settingsObserver = api.settings.onChange((stored) => {
  settingsRevision++
  applySettings(stored)
})
onScopeDispose(() => {
  disposed = true
  settingsObserver.dispose()
})
const initialRevision = settingsRevision
void api.settings
  .getAll()
  .then((stored) => {
    if (!disposed && initialRevision === settingsRevision) applySettings(stored)
  })
  .catch((reason) => {
    if (!disposed && initialRevision === settingsRevision)
      error.value = reason instanceof Error ? reason.message : '无法读取顶栏设置'
  })

function formatGiB(bytes: number) {
  return String(Number((bytes / 1024 ** 3).toFixed(1)))
}
function capacity(used: number | null, total: number | null, compact = false) {
  if (used === null || total === null) return ''
  return compact
    ? formatGiB(used) + '/' + formatGiB(total) + 'G'
    : formatGiB(used) + ' / ' + formatGiB(total) + ' GiB'
}
function totalCapacity(total: number | null) {
  return total === null ? '' : formatGiB(total) + ' GiB'
}
function percent(value: number | null | undefined) {
  return value == null ? '' : Math.round(value) + '%'
}

const measurableGpus = computed(() => snapshot.value?.gpus.filter(hasLiveGpuReading) ?? [])
const canSelectGpu = computed(() => measurableGpus.value.length > 1)
const gpu = computed(() => {
  const cards = snapshot.value?.gpus ?? []
  if (!cards.length) return undefined
  if (pinnedGpuId.value) {
    const pinned = cards.find((card) => card.id === pinnedGpuId.value && hasLiveGpuReading(card))
    if (pinned) return pinned
  }
  const pool = measurableGpus.value.length ? measurableGpus.value : cards
  return [...pool].sort(compareGpuPriority)[0]
})
function togglePinGpu(id: string) {
  pinnedGpuId.value = pinnedGpuId.value === id ? null : id
}
const pressure = computed(() => {
  const usage = snapshot.value?.connected ? (gpu.value?.vramUsedPercent ?? 0) : 0
  if (usage > 92) return { dot: 'bg-danger-dot', label: '显存即将用满' }
  if (usage > 80) return { dot: 'bg-warning-dot', label: '显存使用偏高' }
  return { dot: 'bg-text-muted', label: '' }
})
const metricParts = computed(() => {
  const sample = snapshot.value
  if (!sample) return ['等待读数']
  if (!sample.connected) return ['已断开']
  const { showVram, showGpuUtil, showTemp, showRam } = settings.value
  const card = gpu.value
  const hasGpuReading = !!card && hasLiveGpuReading(card)
  const parts: string[] = []
  if (card && hasGpuReading) {
    const vram =
      capacity(card.vramUsedBytes, card.vramTotalBytes, true) || percent(card.vramUsedPercent)
    if (showVram && vram) parts.push('VRAM ' + vram)
    if (showGpuUtil && card.utilizationPercent != null)
      parts.push('GPU ' + percent(card.utilizationPercent))
    if (showTemp && card.temperatureC != null) parts.push(Math.round(card.temperatureC) + '°C')
  }
  if (showRam || (!hasGpuReading && (showVram || showGpuUtil || showTemp))) {
    const ram =
      capacity(sample.memory.usedBytes, sample.memory.totalBytes, true) ||
      percent(sample.memory.usedPercent)
    if (ram) parts.push('RAM ' + ram)
    else if (!hasGpuReading && sample.cpuPercent !== null)
      parts.push('CPU ' + percent(sample.cpuPercent))
  }
  return parts
})
const label = computed(() => metricParts.value.join(' · '))
const iconOnly = computed(
  () => !label.value || (availableWidth.value > 0 && availableWidth.value < 88)
)
const displayLabel = computed(() => {
  if (iconOnly.value) return ''
  if (availableWidth.value > 0 && availableWidth.value < 168 && metricParts.value.length > 1) {
    return metricParts.value[0]
  }
  return label.value
})

function placePanel() {
  if (!open.value || !anchor.value || !panel.value) return
  const box = anchor.value.getBoundingClientRect()
  const width = panel.value.getBoundingClientRect().width
  position.value = {
    top: Math.round(box.bottom + 6) + 'px',
    left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)) + 'px'
  }
}
function toggled(event: Event) {
  open.value = (event as Event & { newState: string }).newState === 'open'
  if (open.value) placePanel()
}
watch(displayLabel, () => {
  if (open.value) void nextTick(placePanel)
})
function measureSlot() {
  const host = anchor.value?.parentElement
  if (host && typeof host.clientWidth === 'number' && host.clientWidth > 0) {
    availableWidth.value = host.clientWidth
  }
}
onMounted(() => {
  window.addEventListener('resize', placePanel)
  measureSlot()
  const host = anchor.value?.parentElement
  if (typeof ResizeObserver !== 'undefined' && host) {
    slotObserver = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) availableWidth.value = entry.contentRect.width
      if (open.value) placePanel()
    })
    slotObserver.observe(host)
  }
})
onScopeDispose(() => {
  window.removeEventListener('resize', placePanel)
  slotObserver?.disconnect()
})

async function refresh() {
  if (refreshing.value) return
  refreshing.value = true
  error.value = ''
  try {
    await api.system.refresh()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '刷新硬件状态失败'
  } finally {
    refreshing.value = false
  }
}
async function changeSetting(key: string, value: unknown) {
  if (saving.value || typeof value !== 'boolean') return
  const previous = settings.value[key]
  settings.value = { ...settings.value, [key]: value }
  saving.value = true
  error.value = ''
  try {
    await api.settings.set(key, value)
  } catch (reason) {
    settings.value = { ...settings.value, [key]: previous }
    error.value = reason instanceof Error ? reason.message : '无法保存顶栏设置'
  } finally {
    saving.value = false
  }
}
async function manageServers() {
  error.value = ''
  try {
    await api.ui.openServerManager()
    panel.value?.hidePopover()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '无法打开服务器管理'
  }
}
</script>

<template>
  <span ref="anchor" class="inline-flex min-w-0 max-w-full items-center">
    <Button
      type="button"
      size="small"
      text
      rounded
      severity="secondary"
      class="relative min-w-0 max-w-full tabular-nums"
      :class="iconOnly ? 'kano-icon-button' : 'px-2.5'"
      :popovertarget="panelId"
      aria-haspopup="dialog"
      :aria-expanded="open"
      :aria-controls="panelId"
      :title="
        [snapshot?.serverName, gpu?.name, label, pressure.label].filter(Boolean).join(' · ') ||
        '硬件状态'
      "
      :aria-label="['硬件状态', label, pressure.label].filter(Boolean).join('，')"
    >
      <template v-if="displayLabel">
        <span aria-hidden="true" class="size-1.5 shrink-0 rounded-full" :class="pressure.dot" />
        <span class="min-w-0 truncate">{{ displayLabel }}</span>
      </template>
      <template v-else>
        <KanoIcon name="i-lucide-activity" size="sm" />
        <span
          v-if="label && pressure.label"
          aria-hidden="true"
          class="pointer-events-none absolute bottom-1 right-1 size-1.5 rounded-full ring-2 ring-surface-shell"
          :class="pressure.dot"
        />
      </template>
    </Button>
  </span>
  <section
    :id="panelId"
    ref="panel"
    popover="auto"
    role="dialog"
    aria-label="硬件状态"
    class="kano-popover hardware-popover max-h-[calc(100vh-3rem)] w-[21rem] max-w-[calc(100vw-1rem)] overflow-y-auto text-text-base tabular-nums"
    :style="position"
    @toggle="toggled"
  >
    <div class="flex items-center justify-between gap-2 border-b border-border-light px-4 py-2.5">
      <h2 class="kano-section-title min-w-0 truncate">
        {{ snapshot?.serverName || '当前执行端' }}
      </h2>
      <Button
        size="small"
        text
        severity="secondary"
        icon="i-lucide-refresh-cw"
        aria-label="刷新硬件状态"
        title="刷新硬件状态"
        :loading="refreshing"
        :disabled="refreshing"
        @click="refresh"
      />
    </div>
    <div class="space-y-3 px-4 py-3">
      <p v-if="!snapshot" class="kano-field-hint">暂无硬件读数</p>
      <template v-else>
        <p v-if="!snapshot.connected" class="kano-field-hint">执行端已断开，显示最近一次读数</p>
        <div v-for="card in snapshot.gpus" :key="card.id" class="space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <h3 class="kano-field-label min-w-0 break-words">{{ card.name }}</h3>
            <Button
              v-if="canSelectGpu && hasLiveGpuReading(card)"
              size="small"
              text
              severity="secondary"
              :icon="pinnedGpuId === card.id ? 'i-lucide-pin-off' : 'i-lucide-pin'"
              :aria-pressed="pinnedGpuId === card.id"
              :aria-label="
                pinnedGpuId === card.id
                  ? '取消固定 ' + card.name + '，恢复自动选择'
                  : '在顶栏固定显示 ' + card.name
              "
              :title="pinnedGpuId === card.id ? '取消固定，恢复自动选择' : '固定到顶栏'"
              class="shrink-0"
              :class="pinnedGpuId === card.id ? '!text-text-base' : 'text-text-muted'"
              @click="togglePinGpu(card.id)"
            />
          </div>
          <div
            v-if="card.vramUsedPercent !== null || card.vramTotalBytes !== null"
            class="flex justify-between gap-2 text-xs text-text-secondary"
          >
            <span>显存</span
            ><span>{{
              capacity(card.vramUsedBytes, card.vramTotalBytes) ||
              percent(card.vramUsedPercent) ||
              totalCapacity(card.vramTotalBytes)
            }}</span>
          </div>
          <CapacityMeter
            v-if="card.vramUsedPercent !== null"
            :label="card.name + ' 显存'"
            :percent="card.vramUsedPercent"
            :description="percent(card.vramUsedPercent)"
          />
          <p
            v-if="
              card.utilizationPercent != null ||
              card.temperatureC != null ||
              card.powerWatts != null
            "
            class="flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-secondary"
          >
            <span v-if="card.utilizationPercent != null"
              >GPU {{ percent(card.utilizationPercent) }}</span
            >
            <span v-if="card.temperatureC != null">温度 {{ Math.round(card.temperatureC) }}°C</span>
            <span v-if="card.powerWatts != null">功耗 {{ Math.round(card.powerWatts) }} W</span>
          </p>
        </div>
        <div class="space-y-1.5 text-xs text-text-secondary">
          <div
            v-if="
              snapshot.memory.usedPercent !== null ||
              (snapshot.memory.usedBytes !== null && snapshot.memory.totalBytes !== null)
            "
            class="flex justify-between gap-2"
          >
            <span>内存</span
            ><span>{{
              capacity(snapshot.memory.usedBytes, snapshot.memory.totalBytes) ||
              percent(snapshot.memory.usedPercent)
            }}</span>
          </div>
          <CapacityMeter
            v-if="snapshot.memory.usedPercent !== null"
            label="内存"
            :percent="snapshot.memory.usedPercent"
            :description="percent(snapshot.memory.usedPercent)"
          />
          <div v-if="snapshot.cpuPercent !== null" class="flex justify-between gap-2">
            <span>CPU</span>
            <span>{{ percent(snapshot.cpuPercent) }}</span>
          </div>
        </div>
      </template>
    </div>
    <div
      role="group"
      :aria-labelledby="panelId + '-prefs'"
      class="space-y-2 border-t border-border-light px-4 py-3"
    >
      <div :id="panelId + '-prefs'" class="kano-field-hint">顶栏显示项</div>
      <div class="grid grid-cols-2 gap-2">
        <label
          v-for="field in manifest.settings"
          :key="field.id"
          class="flex cursor-pointer items-center gap-2 text-xs text-text-secondary hover:text-text-base"
        >
          <Checkbox
            binary
            :model-value="settings[field.id]"
            @update:model-value="changeSetting(field.id, $event)"
          />
          {{ field.label }}
        </label>
      </div>
      <p v-if="error" role="alert" class="text-xs text-danger">{{ error }}</p>
    </div>
    <div class="border-t border-border-light px-1.5 py-1.5">
      <Button
        class="w-full !justify-start"
        text
        severity="secondary"
        size="small"
        label="管理服务器与硬件…"
        icon="i-lucide-server-cog"
        @click="manageServers"
      />
    </div>
  </section>
</template>

<style scoped>
.hardware-popover {
  position: fixed;
  inset: auto;
  margin: 0;
  -webkit-app-region: no-drag;
}
</style>
