<script setup lang="ts">
import { computed, nextTick, reactive, ref, shallowRef, watch } from 'vue'
import type {
  AcceleratorId,
  AcceleratorLaunchIntegration,
  PluginExecutionPlatform,
  PluginPythonRuntimeFacts
} from '@syncshio/kano-plugin-sdk'
import {
  Button,
  CopyButton,
  Disclosure,
  InputText,
  InspectorDrawer,
  KanoIcon,
  LoadingSpinner,
  SegmentedControl
} from '@syncshio/kano-plugin-sdk/host'
import {
  buildAcceleratorCatalog,
  buildCustomWheelPlan,
  formatShellArg,
  toAcceleratorInstallPlan,
  type AcceleratorCatalogContext,
  type AcceleratorCatalogItem
} from './catalog'
import type { AcceleratorsController } from './state'

const props = defineProps<{
  controller: AcceleratorsController
}>()

const {
  api,
  visible,
  activeApp,
  focusId,
  wheelRepoUrl,
  githubMirrorPrefix,
  manifest,
  manifestLoading,
  manifestNote,
  isInstalling,
  installingTitle,
  recentLogs
} = props.controller

const loadingFacts = ref(false)
const factsError = ref('')
const hostPlatform = shallowRef<PluginExecutionPlatform | null>(null)
const runtimeFacts = shallowRef<PluginPythonRuntimeFacts | null>(null)
const highlightedId = ref<AcceleratorId | null>(null)
const enablingIntegrationId = ref<AcceleratorId | null>(null)
const showRecentLogs = ref(false)

const mirrorMode = ref<'official' | 'mirror'>(githubMirrorPrefix.value ? 'mirror' : 'official')
const mirrorDraft = ref(githubMirrorPrefix.value)

watch(githubMirrorPrefix, (val) => {
  mirrorDraft.value = val
  mirrorMode.value = val ? 'mirror' : 'official'
})

const mirrorOptions = [
  { value: 'official', label: 'GitHub 官方' },
  { value: 'mirror', label: '镜像加速' }
] as const

async function handleMirrorModeChange(mode: string) {
  mirrorMode.value = mode === 'mirror' ? 'mirror' : 'official'
  if (mirrorMode.value === 'official') {
    await props.controller.updateMirrorPrefix('')
    await props.controller.refreshManifest(true)
  } else if (mirrorDraft.value.trim()) {
    await props.controller.updateMirrorPrefix(mirrorDraft.value)
    await props.controller.refreshManifest(true)
  }
}

async function applyMirrorDraft() {
  await props.controller.updateMirrorPrefix(mirrorDraft.value)
  await props.controller.refreshManifest(true)
}

const customWheelInputs = reactive<Record<string, string>>({})
const customWheelErrors = reactive<Record<string, string>>({})
const itemEls = new Map<AcceleratorId, HTMLElement>()

function setItemEl(id: AcceleratorId, el: unknown) {
  if (el instanceof HTMLElement) itemEls.set(id, el)
  else itemEls.delete(id)
}

let loadSeq = 0

async function refreshEnvironment(): Promise<void> {
  const pythonPath = activeApp.value?.pythonPath?.trim()
  if (!pythonPath) {
    runtimeFacts.value = null
    factsError.value = ''
    return
  }

  const seq = ++loadSeq
  loadingFacts.value = true
  factsError.value = ''
  try {
    const [platform, facts] = await Promise.all([
      api.python.getExecutionPlatform(),
      api.python.getRuntimeFacts(pythonPath)
    ])
    if (seq !== loadSeq) return
    hostPlatform.value = platform
    runtimeFacts.value = facts
  } catch (error) {
    if (seq !== loadSeq) return
    factsError.value = error instanceof Error ? error.message : String(error)
  } finally {
    if (seq === loadSeq) loadingFacts.value = false
  }
}

async function refreshAll(): Promise<void> {
  await Promise.all([refreshEnvironment(), props.controller.refreshManifest(true)])
}

const catalogContext = computed<AcceleratorCatalogContext | null>(() => {
  if (!hostPlatform.value || !runtimeFacts.value) return null
  return {
    os: hostPlatform.value.os,
    arch: hostPlatform.value.arch,
    runtime: runtimeFacts.value,
    defaultIndexUrl: activeApp.value?.packageIndexUrl,
    wheelRepoUrl: wheelRepoUrl.value,
    githubMirrorPrefix: mirrorMode.value === 'mirror' ? mirrorDraft.value.trim() : '',
    manifest: manifest.value
  }
})

const catalog = computed(() =>
  catalogContext.value ? buildAcceleratorCatalog(catalogContext.value) : null
)

async function scrollToFocused(id: AcceleratorId | null) {
  if (!id) return
  highlightedId.value = id
  await nextTick()
  itemEls.get(id)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}

watch(
  [visible, () => activeApp.value?.pythonPath],
  async ([isOpen, pyPath]) => {
    if (!isOpen) {
      highlightedId.value = null
      showRecentLogs.value = false
      return
    }
    if (pyPath) {
      await refreshEnvironment()
      if (focusId.value) {
        await scrollToFocused(focusId.value)
        focusId.value = null
      }
    }
  },
  { immediate: true }
)

watch(focusId, async (nextId) => {
  if (visible.value && nextId && catalog.value) {
    await scrollToFocused(nextId)
    focusId.value = null
  }
})

function findIntegration(item: AcceleratorCatalogItem): AcceleratorLaunchIntegration | undefined {
  if (item.status !== 'installed') return undefined
  const binding = activeApp.value?.integrations?.find((entry) => entry.id === item.id)
  if (!binding || binding.isEnabled()) return undefined
  return binding
}

async function runIntegration(
  item: AcceleratorCatalogItem,
  integration: AcceleratorLaunchIntegration
) {
  if (enablingIntegrationId.value) return
  enablingIntegrationId.value = item.id
  try {
    await integration.enable()
    // Trigger reactive re-check by refreshing activeApp reference
    if (activeApp.value) activeApp.value = { ...activeApp.value }
  } catch (error) {
    api.ui.toast.exception('更新配置失败', error, '无法写入启动参数')
  } finally {
    enablingIntegrationId.value = null
  }
}

function formatCommandsPreview(item: AcceleratorCatalogItem): string {
  const uv = formatShellArg(hostPlatform.value?.uvPath || 'uv')
  const py = formatShellArg(activeApp.value?.pythonPath || 'python')
  const lines: string[] = []
  for (const pkg of item.uninstallFirst ?? []) {
    lines.push(`${uv} pip uninstall --python ${py} ${formatShellArg(pkg)}`)
  }
  for (const step of item.steps) {
    lines.push(`${uv} pip install --python ${py} ${step.args.map(formatShellArg).join(' ')}`)
  }
  return lines.join('\n')
}

async function handleInstall(item: AcceleratorCatalogItem) {
  const plan = toAcceleratorInstallPlan(item)
  if (!plan) return
  highlightedId.value = item.id
  await props.controller.runPlan(plan, refreshEnvironment)
}

async function browseWheel(item: AcceleratorCatalogItem) {
  const selected = await api.ui.openFile({
    title: `选择 ${item.name} 预编译轮子 (.whl)`,
    defaultPath: activeApp.value?.appPath || undefined,
    filters: [
      { name: 'Python Wheel', extensions: ['whl'] },
      { name: '所有文件', extensions: ['*'] }
    ]
  })
  if (!selected) return
  customWheelInputs[item.id] = selected
  customWheelErrors[item.id] = ''
}

async function installCustomWheel(item: AcceleratorCatalogItem) {
  if (!catalogContext.value) return
  const raw = customWheelInputs[item.id] ?? ''
  const { plan, error } = buildCustomWheelPlan(item, raw, catalogContext.value)
  if (error || !plan) {
    customWheelErrors[item.id] = error || '无效的轮子路径或链接'
    return
  }
  customWheelErrors[item.id] = ''
  highlightedId.value = item.id
  const ok = await props.controller.runPlan(plan, refreshEnvironment)
  if (ok) customWheelInputs[item.id] = ''
}
</script>

<template>
  <InspectorDrawer
    :visible="visible"
    title="加速与常用组件"
    :subtitle="activeApp?.appName || undefined"
    width-class="!w-[min(34rem,calc(100vw-2rem))] lg:!w-[min(36rem,calc(100vw-2rem))]"
    @update:visible="visible = $event"
  >
    <template #header-actions>
      <Button
        v-if="recentLogs.length"
        text
        size="small"
        severity="secondary"
        :label="showRecentLogs ? '收起日志' : '安装日志'"
        @click="showRecentLogs = !showRecentLogs"
      />
      <Button
        text
        size="small"
        severity="secondary"
        icon="i-lucide-refresh-cw"
        aria-label="刷新环境与预编译清单"
        title="刷新环境与预编译清单"
        :loading="loadingFacts || manifestLoading"
        :disabled="!activeApp?.pythonPath || loadingFacts || isInstalling"
        @click="refreshAll()"
      />
    </template>

    <div class="space-y-4">
      <p v-if="!activeApp?.pythonPath" role="status" class="text-sm text-text-secondary">
        请先在应用的「Python 与依赖」中选择并保存 Python 解释器。
      </p>

      <div v-else-if="factsError" role="alert" class="space-y-2">
        <p class="whitespace-pre-line break-words text-sm text-danger">{{ factsError }}</p>
        <Button
          size="small"
          severity="secondary"
          label="重试读取"
          :disabled="loadingFacts"
          @click="refreshEnvironment()"
        />
      </div>

      <div v-else-if="loadingFacts && !catalog" class="py-10 text-center">
        <LoadingSpinner label="正在识别执行端环境与预编译兼容列表" />
      </div>

      <template v-else-if="catalog">
        <div class="kano-settings-group divide-y divide-border-light">
          <div class="px-3.5 py-2.5">
            <p class="break-words font-mono text-xs tabular-nums text-text-secondary">
              {{ catalog.fingerprint.summaryLine }}
            </p>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
            <span class="text-xs text-text-secondary">预编译下载源</span>
            <SegmentedControl
              :model-value="mirrorMode"
              variant="inline"
              size="xs"
              label="预编译下载源"
              :disabled="isInstalling"
              :options="mirrorOptions"
              @update:model-value="handleMirrorModeChange"
            />
            <div v-if="mirrorMode === 'mirror'" class="flex w-full items-center gap-2 pt-1">
              <InputText
                :model-value="mirrorDraft"
                class="min-w-0 flex-1 font-mono"
                placeholder="https://ghfast.top"
                :disabled="isInstalling"
                @update:model-value="mirrorDraft = $event ?? ''"
                @keydown.enter.prevent="applyMirrorDraft()"
              />
              <Button
                size="small"
                severity="secondary"
                label="应用"
                :loading="manifestLoading"
                :disabled="isInstalling"
                @click="applyMirrorDraft()"
              />
            </div>
          </div>
        </div>

        <p v-if="manifestNote" class="kano-field-hint break-words px-0.5">
          {{ manifestNote }}
        </p>

        <div
          v-if="catalog.fingerprint.missingDevHeadersWarning"
          role="alert"
          class="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning"
        >
          <KanoIcon name="i-lucide-triangle-alert" size="sm" class="mt-0.5 shrink-0" />
          <span class="min-w-0 break-words">{{
            catalog.fingerprint.missingDevHeadersWarning
          }}</span>
        </div>

        <div
          v-if="catalog.fingerprint.onnxConflictWarning"
          role="alert"
          class="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning"
        >
          <KanoIcon name="i-lucide-triangle-alert" size="sm" class="mt-0.5 shrink-0" />
          <span class="min-w-0 break-words">{{ catalog.fingerprint.onnxConflictWarning }}</span>
        </div>

        <div
          v-if="isInstalling"
          role="status"
          class="flex flex-wrap items-center gap-2 rounded-lg bg-surface-subtle px-3 py-2 text-xs"
        >
          <LoadingSpinner size="sm" />
          <span class="min-w-0 flex-1 truncate text-text-base">{{ installingTitle }}</span>
          <span class="text-text-muted">可在顶栏任务中心中止</span>
        </div>

        <pre
          v-if="showRecentLogs && recentLogs.length"
          class="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border-light bg-surface-subtle p-2.5 font-mono text-[11px] text-text-secondary"
          >{{ recentLogs.join('\n') }}</pre>

        <ul class="space-y-3" aria-label="AI 加速与预编译扩展包列表">
          <li
            v-for="item in catalog.items"
            :key="item.id"
            :ref="(el) => setItemEl(item.id, el)"
            class="kano-card space-y-2.5 p-3.5 transition-colors"
            :class="highlightedId === item.id && 'border-border-control bg-surface-subtle/50'"
          >
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-baseline gap-2">
                  <span class="kano-field-label">{{ item.name }}</span>
                  <span
                    v-if="item.targetVersionHint && item.status !== 'installed'"
                    class="font-mono text-[11px] tabular-nums text-text-muted"
                  >
                    {{ item.targetVersionHint }}
                  </span>
                </div>
                <p class="kano-field-hint mt-0.5 break-words">{{ item.summary }}</p>
              </div>

              <div class="flex shrink-0 flex-wrap items-center gap-1.5">
                <template v-if="item.status === 'installed'">
                  <span
                    class="inline-flex items-center gap-1.5 font-mono text-xs tabular-nums text-text-secondary"
                  >
                    <KanoIcon
                      name="i-lucide-circle-check"
                      size="sm"
                      class="text-success"
                      label="已安装"
                    />
                    <span>{{ item.installedVersion }}</span>
                  </span>
                  <Button
                    v-if="findIntegration(item)"
                    size="small"
                    severity="secondary"
                    :label="findIntegration(item)!.label"
                    :loading="enablingIntegrationId === item.id"
                    :disabled="enablingIntegrationId === item.id"
                    @click="runIntegration(item, findIntegration(item)!)"
                  />
                </template>

                <Button
                  v-else-if="item.status === 'available' || item.status === 'conflict'"
                  size="small"
                  :label="item.actionLabel || '安装'"
                  :disabled="isInstalling || loadingFacts"
                  @click="handleInstall(item)"
                />
              </div>
            </div>

            <p
              v-if="item.reason && item.status !== 'installed'"
              class="break-words text-xs"
              :class="
                item.status === 'conflict'
                  ? 'text-warning'
                  : item.status === 'unsupported'
                    ? 'text-text-muted'
                    : 'text-text-secondary'
              "
            >
              {{ item.reason }}
            </p>

            <Disclosure title="技术信息" variant="subtle">
              <div class="space-y-3 text-xs">
                <dl class="space-y-2">
                  <div class="flex flex-wrap items-baseline justify-between gap-2">
                    <dt class="text-text-muted">环境 ABI 标签</dt>
                    <dd class="font-mono tabular-nums text-text-secondary">
                      {{ item.abiHint }} ({{ catalog.fingerprint.abiTag }})
                    </dd>
                  </div>
                  <div class="flex flex-wrap items-baseline justify-between gap-2">
                    <dt class="text-text-muted">目标包标识</dt>
                    <dd class="font-mono text-text-secondary">{{ item.packageName }}</dd>
                  </div>
                  <div v-if="item.wheelUrl" class="space-y-1">
                    <dt class="text-text-muted">预编译轮子地址</dt>
                    <dd class="flex items-start justify-between gap-2">
                      <code class="min-w-0 break-all font-mono text-[11px] text-text-secondary">{{
                        item.wheelUrl
                      }}</code>
                      <CopyButton label="复制预编译轮子地址" :text="item.wheelUrl" />
                    </dd>
                  </div>
                  <div
                    v-if="item.wheelSha256"
                    class="flex flex-wrap items-baseline justify-between gap-2"
                  >
                    <dt class="text-text-muted">SHA-256</dt>
                    <dd class="break-all font-mono text-[11px] text-text-secondary">
                      {{ item.wheelSha256 }}
                    </dd>
                  </div>
                  <div v-if="item.steps.length || item.uninstallFirst?.length" class="space-y-1">
                    <dt class="text-text-muted">uv pip 命令</dt>
                    <dd class="flex items-start justify-between gap-2">
                      <pre
                        class="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-[11px] text-text-secondary"
                        >{{ formatCommandsPreview(item) }}</pre>
                      <CopyButton label="复制完整安装命令" :text="formatCommandsPreview(item)" />
                    </dd>
                  </div>
                </dl>

                <div
                  v-if="item.allowCustomWheel"
                  class="space-y-1.5 border-t border-border-light pt-2.5"
                >
                  <span class="block text-text-muted">离线或自定义 .whl 兜底安装</span>
                  <div class="flex flex-wrap items-center gap-2">
                    <InputText
                      :model-value="customWheelInputs[item.id] ?? ''"
                      class="min-w-0 flex-1 font-mono"
                      placeholder="本地 .whl 路径或 https://.../xxx.whl"
                      :disabled="isInstalling"
                      @update:model-value="customWheelInputs[item.id] = $event ?? ''"
                      @keydown.enter.prevent="installCustomWheel(item)"
                    />
                    <Button
                      size="small"
                      severity="secondary"
                      outlined
                      label="浏览"
                      :disabled="isInstalling"
                      @click="browseWheel(item)"
                    />
                    <Button
                      size="small"
                      severity="secondary"
                      label="安装 .whl"
                      :disabled="isInstalling || !customWheelInputs[item.id]?.trim()"
                      @click="installCustomWheel(item)"
                    />
                  </div>
                  <p
                    v-if="customWheelErrors[item.id]"
                    role="alert"
                    class="break-words text-xs text-danger"
                  >
                    {{ customWheelErrors[item.id] }}
                  </p>
                </div>
              </div>
            </Disclosure>
          </li>
        </ul>
      </template>
    </div>
  </InspectorDrawer>
</template>
