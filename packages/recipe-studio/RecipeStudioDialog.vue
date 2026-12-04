<script setup lang="ts">
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import type {
  InstallRecipe,
  RecipeRecommendedModel,
  RecipeStudioAppTarget
} from '@syncshio/kano-plugin-sdk'
import {
  Button,
  Checkbox,
  Dialog,
  Disclosure,
  InputText,
  KanoBadge,
  Select,
  Textarea,
  ToggleSwitch,
  resolvePath
} from '@syncshio/kano-plugin-sdk/host'
import {
  buildAppBundleRecipe,
  buildStandaloneRecipeFile,
  buildStaticMarketCatalog,
  DEFAULT_STUDIO_PLATFORMS,
  formatPlatformLabel,
  GENERIC_MODEL_DIRECTORIES,
  scanAppEnvironmentForRecipe,
  slugifyRecipeId,
  summarizeBuiltSteps,
  type RecipeStudioForm,
  type ScannedAppEnvironment
} from './builder'
import type { RecipeStudioController } from './state'

const CUSTOM_SOURCE_VALUE = '__custom_dir__'

const props = defineProps<{
  controller: RecipeStudioController
}>()

const step = ref(0)
const steps = [
  { title: '选择来源与成分' },
  { title: '填写整合包信息' },
  { title: '校验与导出分享' }
]

const selectedSourceKey = ref('')
const customDirPath = ref('')
const customPluginId = ref('comfyui')
const customAppName = ref('')
const scanning = ref(false)
const scanError = ref('')
const exporting = ref(false)
const scanned = shallowRef<ScannedAppEnvironment | null>(null)
const tagsInput = ref('整合包')
const idTouched = ref(false)

const platformChoices = DEFAULT_STUDIO_PLATFORMS.map((p) => ({
  key: `${p.os}-${p.arch}`,
  label: formatPlatformLabel(p),
  value: p
}))
const selectedPlatformKeys = ref<string[]>(platformChoices.map((p) => p.key))

const sourceOptions = computed(() => [
  ...props.controller.registeredTargets.value.map((item) => ({
    label: `${item.appName}（${item.pluginId}） · ${item.appPath}`,
    value: item.appId
  })),
  {
    label: '选择任意本地应用目录…',
    value: CUSTOM_SOURCE_VALUE
  }
])

const isCustomSource = computed(() => selectedSourceKey.value === CUSTOM_SOURCE_VALUE)

const activeTarget = computed<RecipeStudioAppTarget | null>(() => {
  if (isCustomSource.value) {
    const dir = customDirPath.value.trim()
    const pluginId = customPluginId.value.trim()
    if (!dir || !pluginId) return null
    const folderName = dir.split(/[\\/]/).filter(Boolean).pop() || pluginId
    return {
      appId: `custom:${dir}`,
      appName: customAppName.value.trim() || folderName,
      pluginId,
      appPath: dir,
      modelDirectories: GENERIC_MODEL_DIRECTORIES
    }
  }
  return (
    props.controller.registeredTargets.value.find(
      (item) => item.appId === selectedSourceKey.value
    ) ?? null
  )
})

const modelDirOptions = computed(() => scanned.value?.modelDirectories ?? GENERIC_MODEL_DIRECTORIES)

const form = reactive<RecipeStudioForm>({
  id: 'custom-app-bundle',
  name: '应用创作整合包',
  version: '1.0.0',
  author: '',
  description: '',
  tags: ['整合包'],
  includeInstall: true,
  includeApply: true,
  includeParams: true,
  platforms: [...DEFAULT_STUDIO_PLATFORMS],
  selectedExtensionIds: [],
  recommendedModels: []
})

watch(selectedPlatformKeys, (keys) => {
  form.platforms = platformChoices.filter((c) => keys.includes(c.key)).map((c) => c.value)
})

watch(tagsInput, (raw) => {
  form.tags = raw
    .split(/[,，\n]/)
    .map((item) => item.trim())
    .filter(Boolean)
})

watch(
  () => form.name,
  (name) => {
    if (!idTouched.value) form.id = slugifyRecipeId(name)
  }
)

let scanGen = 0
async function scanSelectedTarget(): Promise<void> {
  const target = activeTarget.value
  if (!target) {
    scanned.value = null
    return
  }
  const current = ++scanGen
  scanning.value = true
  scanError.value = ''
  try {
    const result = await scanAppEnvironmentForRecipe(props.controller.api, target)
    if (current !== scanGen) return
    scanned.value = result
    form.selectedExtensionIds = result.extensions
      .filter((ext) => ext.exportable)
      .map((ext) => ext.id)
    if (!idTouched.value) {
      form.name = `${target.appName} 整合包`
      form.id = slugifyRecipeId(`${target.pluginId}-${target.appName}-bundle`)
      tagsInput.value = result.defaultTags.join(', ')
    }
  } catch (cause) {
    if (current !== scanGen) return
    scanError.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    if (current === scanGen) scanning.value = false
  }
}

async function browseCustomDirectory(): Promise<void> {
  const picked = await props.controller.api.ui.openDirectory({ title: '选择要打包的本地应用目录' })
  if (!picked) return
  customDirPath.value = picked
  if (!customAppName.value.trim()) {
    customAppName.value = picked.split(/[\\/]/).filter(Boolean).pop() || ''
  }
  void scanSelectedTarget()
}

watch(
  () => props.controller.visible.value,
  (open) => {
    if (!open) {
      scanGen++
      return
    }
    step.value = 0
    idTouched.value = false
    scanError.value = ''
    const requested = props.controller.initialAppId.value
    const targets = props.controller.registeredTargets.value
    const fallback =
      (requested && targets.some((t) => t.appId === requested) ? requested : targets[0]?.appId) ||
      CUSTOM_SOURCE_VALUE
    selectedSourceKey.value = fallback
    void scanSelectedTarget()
  }
)

watch(selectedSourceKey, () => {
  if (props.controller.visible.value) void scanSelectedTarget()
})

const exportableExtensions = computed(
  () => scanned.value?.extensions.filter((item) => item.exportable) ?? []
)
const nonExportableExtensions = computed(
  () => scanned.value?.extensions.filter((item) => !item.exportable) ?? []
)

function toggleExtension(id: string, checked: boolean) {
  const next = new Set(form.selectedExtensionIds)
  if (checked) next.add(id)
  else next.delete(id)
  form.selectedExtensionIds = [...next]
}

function toggleAllExportable(checked: boolean) {
  form.selectedExtensionIds = checked ? exportableExtensions.value.map((ext) => ext.id) : []
}

function togglePlatform(key: string, checked: boolean) {
  const next = new Set(selectedPlatformKeys.value)
  if (checked) next.add(key)
  else next.delete(key)
  selectedPlatformKeys.value = [...next]
}

function addRecommendedModel() {
  const defaultDir = modelDirOptions.value[0]?.value || 'models'
  form.recommendedModels.push({
    name: '',
    url: '',
    directory: defaultDir,
    filename: ''
  } satisfies RecipeRecommendedModel)
}

function removeRecommendedModel(index: number) {
  form.recommendedModels.splice(index, 1)
}

const builtResult = computed<{ recipe?: InstallRecipe; error: string }>(() => {
  if (!scanned.value) return { error: '请先选择并扫描一个应用实例或本地目录' }
  try {
    return { recipe: buildAppBundleRecipe(scanned.value, form), error: '' }
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) }
  }
})

const previewSteps = computed(() => {
  const recipe = builtResult.value.recipe
  return recipe ? summarizeBuiltSteps(recipe) : []
})

const builtJsonPreview = computed(() => {
  const recipe = builtResult.value.recipe
  if (!recipe || !scanned.value) return ''
  return JSON.stringify(
    buildStandaloneRecipeFile(recipe, {
      author: form.author,
      description: form.description,
      tags: form.tags,
      icon: scanned.value.icon,
      color: scanned.value.color
    }),
    null,
    2
  )
})

function exportSingleFile() {
  const recipe = builtResult.value.recipe
  const env = scanned.value
  if (!recipe || !env) return
  const payload = buildStandaloneRecipeFile(recipe, {
    author: form.author,
    description: form.description,
    tags: form.tags,
    icon: env.icon,
    color: env.color
  })
  props.controller.api.ui.downloadTextFile(
    `${recipe.id}.kano-recipe.json`,
    JSON.stringify(payload, null, 2) + '\n',
    'application/json;charset=utf-8'
  )
  props.controller.api.ui.toast.success('已导出整合包配方文件', `${recipe.id}.kano-recipe.json`)
}

async function exportStaticCatalog() {
  const recipe = builtResult.value.recipe
  const env = scanned.value
  if (!recipe || !env || exporting.value) return
  exporting.value = true
  try {
    const dir = await props.controller.api.ui.openDirectory({
      title: '选择导出静态市场目录的位置'
    })
    if (!dir) return
    const { indexJson, recipeFilename, recipeJson } = buildStaticMarketCatalog(recipe, {
      author: form.author,
      description: form.description,
      tags: form.tags,
      icon: env.icon,
      color: env.color
    })
    await props.controller.api.fs.mkdir(resolvePath(dir, 'recipes'))
    await Promise.all([
      props.controller.api.fs.writeFile(resolvePath(dir, 'index.json'), indexJson),
      props.controller.api.fs.writeFile(resolvePath(dir, recipeFilename), recipeJson)
    ])
    props.controller.api.ui.toast.success(
      '已导出静态市场目录',
      `${dir}（含 index.json 与 ${recipeFilename}）`
    )
  } catch (cause) {
    props.controller.api.ui.toast.exception('导出目录失败', cause)
  } finally {
    exporting.value = false
  }
}

async function previewInMarket() {
  const recipe = builtResult.value.recipe
  const env = scanned.value
  if (!recipe || !env) return
  const standalone = buildStandaloneRecipeFile(recipe, {
    author: form.author,
    description: form.description,
    tags: form.tags,
    icon: env.icon,
    color: env.color
  })
  props.controller.close()
  await props.controller.api.ui.previewRecipe(standalone, '整合包工坊预览')
}
</script>

<template>
  <Dialog
    :visible="controller.visible.value"
    modal
    header="整合包工坊"
    class="w-[46rem] max-w-[calc(100vw-2rem)]"
    :closable="!exporting"
    :close-on-escape="!exporting"
    @update:visible="!$event && controller.close()"
  >
    <div class="space-y-5">
      <ol
        class="grid grid-cols-3 gap-2 rounded-xl bg-surface-subtle p-2 text-xs"
        aria-label="制作步骤"
      >
        <li
          v-for="(item, idx) in steps"
          :key="item.title"
          class="flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5"
          :class="
            idx === step
              ? 'bg-surface-workspace font-medium text-text-base shadow-sm'
              : idx < step
                ? 'text-success'
                : 'text-text-muted'
          "
        >
          <span v-if="idx < step" class="i-lucide-check size-3.5 shrink-0" aria-hidden="true" />
          <span v-else class="tabular-nums">{{ idx + 1 }}.</span>
          <span class="truncate">{{ item.title }}</span>
        </li>
      </ol>

      <!-- Step 1: 选择来源与成分 -->
      <div v-if="step === 0" class="space-y-4">
        <div class="flex flex-wrap items-end gap-2">
          <div class="min-w-0 flex-1 space-y-1.5">
            <label for="recipe-studio-source" class="kano-field-label block">打包来源</label>
            <Select
              v-model="selectedSourceKey"
              input-id="recipe-studio-source"
              :options="sourceOptions"
              option-label="label"
              option-value="value"
              class="w-full"
            />
          </div>
          <Button
            v-if="!isCustomSource"
            severity="secondary"
            outlined
            icon="i-lucide-refresh-cw"
            label="重新扫描"
            :loading="scanning"
            @click="scanSelectedTarget"
          />
        </div>

        <div
          v-if="isCustomSource"
          class="grid gap-3 rounded-xl border border-border-subtle bg-surface-subtle p-3 sm:grid-cols-2"
        >
          <div class="space-y-1.5 sm:col-span-2">
            <label class="kano-field-label block">应用本地目录</label>
            <div class="flex gap-2">
              <InputText
                v-model="customDirPath"
                class="min-w-0 flex-1"
                placeholder="选择包含 Git 仓库的应用根目录"
              />
              <Button
                severity="secondary"
                icon="i-lucide-folder-open"
                label="浏览…"
                @click="browseCustomDirectory"
              />
              <Button
                severity="secondary"
                outlined
                icon="i-lucide-search"
                label="扫描"
                :disabled="!customDirPath.trim() || !customPluginId.trim()"
                :loading="scanning"
                @click="scanSelectedTarget"
              />
            </div>
          </div>
          <div class="space-y-1.5">
            <label class="kano-field-label block">目标应用插件 ID</label>
            <InputText
              v-model="customPluginId"
              class="w-full"
              placeholder="如 comfyui / sd-webui"
            />
          </div>
          <div class="space-y-1.5">
            <label class="kano-field-label block">应用名称</label>
            <InputText v-model="customAppName" class="w-full" placeholder="展示名称" />
          </div>
        </div>

        <p v-if="scanning" class="text-sm text-text-secondary">
          正在扫描 Git 版本、Python 环境与扩展目录…
        </p>
        <p v-else-if="scanError" role="alert" class="text-sm text-danger">{{ scanError }}</p>

        <template v-else-if="scanned">
          <div
            class="rounded-xl border border-border-subtle bg-surface-subtle p-3 text-xs space-y-1.5"
          >
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-medium text-text-base">识别环境</span>
              <KanoBadge :label="`插件 ${scanned.pluginId}`" />
              <KanoBadge v-if="scanned.usesPython" :label="`Python ${scanned.pythonVersion}`" />
              <KanoBadge v-if="scanned.usesTorch" :label="`PyTorch ${scanned.torchVersion}`" />
              <KanoBadge
                v-if="scanned.coreCommit"
                :label="`提交 ${scanned.coreCommit.slice(0, 8)}`"
              />
            </div>
            <p v-for="warn in scanned.warnings" :key="warn" class="text-warning">
              {{ warn }}
            </p>
          </div>

          <div v-if="scanned.extensions.length" class="space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-sm font-medium">
                {{ scanned.extensionLabel }}（已选 {{ form.selectedExtensionIds.length }} /
                {{ exportableExtensions.length }} 个可导出项）
              </span>
              <div class="flex items-center gap-2">
                <Button
                  text
                  size="small"
                  severity="secondary"
                  label="全选"
                  @click="toggleAllExportable(true)"
                />
                <Button
                  text
                  size="small"
                  severity="secondary"
                  label="清空"
                  @click="toggleAllExportable(false)"
                />
              </div>
            </div>
            <div
              class="max-h-52 divide-y divide-border-subtle overflow-y-auto rounded-xl border border-border"
            >
              <label
                v-for="ext in exportableExtensions"
                :key="ext.id"
                class="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm hover:bg-surface-hover"
              >
                <div class="flex min-w-0 items-center gap-2.5">
                  <Checkbox
                    :model-value="form.selectedExtensionIds.includes(ext.id)"
                    binary
                    @update:model-value="toggleExtension(ext.id, Boolean($event))"
                  />
                  <span class="truncate font-medium">{{ ext.name }}</span>
                </div>
                <div class="flex shrink-0 items-center gap-1.5 text-xs text-text-muted">
                  <span v-if="ext.hasRequirements">含 Python 依赖</span>
                  <span v-if="ext.gitCommit" class="font-mono">{{
                    ext.gitCommit.slice(0, 7)
                  }}</span>
                </div>
              </label>
            </div>

            <Disclosure
              v-if="nonExportableExtensions.length"
              :title="`不可导出的本地目录（${nonExportableExtensions.length}）`"
            >
              <ul class="space-y-1 text-xs text-text-secondary">
                <li v-for="ext in nonExportableExtensions" :key="ext.id">
                  <span class="font-medium text-text-base">{{ ext.name }}</span
                  >：{{ ext.warning }}
                </li>
              </ul>
            </Disclosure>
          </div>

          <div
            class="flex items-center justify-between rounded-xl border border-border-subtle px-3 py-2.5"
          >
            <div>
              <div class="text-sm font-medium">附带当前安全启动参数</div>
              <div class="text-xs text-text-muted">
                自动剔除本机绝对路径与密钥，仅导出可移植参数
              </div>
            </div>
            <ToggleSwitch v-model="form.includeParams" />
          </div>
        </template>
      </div>

      <!-- Step 2: 填写整合包信息 -->
      <div v-else-if="step === 1" class="space-y-4">
        <div class="grid gap-3 sm:grid-cols-2">
          <div class="space-y-1.5">
            <label class="kano-field-label block">整合包名称</label>
            <InputText v-model="form.name" class="w-full" placeholder="例如：影视级创作整合包" />
          </div>
          <div class="space-y-1.5">
            <label class="kano-field-label block">唯一标识 ID</label>
            <InputText v-model="form.id" class="w-full font-mono" @input="idTouched = true" />
          </div>
          <div class="space-y-1.5">
            <label class="kano-field-label block">版本号</label>
            <InputText v-model="form.version" class="w-full font-mono" placeholder="1.0.0" />
          </div>
          <div class="space-y-1.5">
            <label class="kano-field-label block">作者名称</label>
            <InputText v-model="form.author" class="w-full" placeholder="社区创作者" />
          </div>
          <div class="space-y-1.5 sm:col-span-2">
            <label class="kano-field-label block">分类标签（逗号分隔）</label>
            <InputText v-model="tagsInput" class="w-full" placeholder="整合包, 工作流" />
          </div>
          <div class="space-y-1.5 sm:col-span-2">
            <label class="kano-field-label block">整合包简介</label>
            <Textarea
              v-model="form.description"
              :rows="2"
              class="w-full"
              placeholder="简要说明包含的核心能力、适用场景与硬件建议"
            />
          </div>
        </div>

        <div class="space-y-2">
          <span class="kano-field-label block">支持平台</span>
          <div class="flex flex-wrap gap-3">
            <label
              v-for="item in platformChoices"
              :key="item.key"
              class="flex cursor-pointer items-center gap-2 text-sm"
            >
              <Checkbox
                :model-value="selectedPlatformKeys.includes(item.key)"
                binary
                @update:model-value="togglePlatform(item.key, Boolean($event))"
              />
              <span>{{ item.label }}</span>
            </label>
          </div>
        </div>

        <div class="flex flex-wrap gap-4">
          <label class="flex cursor-pointer items-center gap-2 text-sm">
            <Checkbox v-model="form.includeInstall" binary />
            <span>支持全新安装</span>
          </label>
          <label class="flex cursor-pointer items-center gap-2 text-sm">
            <Checkbox v-model="form.includeApply" binary />
            <span>支持应用到已有同源实例</span>
          </label>
        </div>

        <div class="space-y-2 border-t border-border-subtle pt-3">
          <div class="flex items-center justify-between">
            <span class="text-sm font-medium">推荐配套模型（可选，安装后一键选下）</span>
            <Button
              text
              size="small"
              severity="secondary"
              icon="i-lucide-plus"
              label="添加模型直链"
              @click="addRecommendedModel"
            />
          </div>
          <div
            v-for="(model, idx) in form.recommendedModels"
            :key="idx"
            class="grid gap-2 rounded-xl border border-border-subtle p-3 sm:grid-cols-12"
          >
            <InputText v-model="model.name" class="sm:col-span-4" placeholder="模型显示名" />
            <Select
              v-model="model.directory"
              class="sm:col-span-3"
              :options="[...modelDirOptions]"
              option-label="label"
              option-value="value"
              editable
            />
            <InputText
              v-model="model.url"
              class="sm:col-span-4"
              placeholder="https://... 模型下载直链"
            />
            <div class="flex items-center justify-end sm:col-span-1">
              <Button
                text
                severity="danger"
                icon="i-lucide-trash-2"
                aria-label="移除推荐模型"
                @click="removeRecommendedModel(idx)"
              />
            </div>
          </div>
        </div>
      </div>

      <!-- Step 3: 校验与导出分享 -->
      <div v-else class="space-y-4">
        <p
          v-if="builtResult.error"
          role="alert"
          class="rounded-xl bg-danger/10 p-3 text-sm text-danger"
        >
          {{ builtResult.error }}
        </p>
        <template v-else-if="builtResult.recipe">
          <div class="rounded-xl border border-border-subtle bg-surface-subtle p-4 space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div class="text-base font-medium text-text-base">
                  {{ builtResult.recipe.name }}
                </div>
                <div class="text-xs text-text-muted">
                  目标插件：{{ builtResult.recipe.pluginId }} · 版本
                  {{ builtResult.recipe.version }} · 共 {{ previewSteps.length }} 项核心步骤
                </div>
              </div>
              <Button
                severity="secondary"
                outlined
                icon="i-lucide-eye"
                label="在资源市场预览"
                @click="previewInMarket"
              />
            </div>
            <ul
              class="max-h-36 list-disc space-y-1 overflow-y-auto pl-5 text-xs text-text-secondary"
            >
              <li v-for="(line, idx) in previewSteps" :key="idx">{{ line }}</li>
            </ul>
          </div>

          <div class="grid gap-3 sm:grid-cols-2">
            <div class="rounded-xl border border-border p-3.5 space-y-2">
              <div class="text-sm font-medium">导出单文件整合包</div>
              <p class="text-xs text-text-secondary">
                生成单个 <code>.kano-recipe.json</code> 文件，其他用户直接拖入 Kano
                窗口或在市场导入即可安装。
              </p>
              <Button
                icon="i-lucide-download"
                label="下载 .kano-recipe.json"
                class="w-full"
                @click="exportSingleFile"
              />
            </div>
            <div class="rounded-xl border border-border p-3.5 space-y-2">
              <div class="text-sm font-medium">导出静态市场源目录</div>
              <p class="text-xs text-text-secondary">
                生成标准 <code>index.json</code> 与 <code>recipes/</code> 目录，可直接托管到 GitHub
                Pages 或任意静态服务器。
              </p>
              <Button
                severity="secondary"
                icon="i-lucide-folder-output"
                label="导出到文件夹…"
                class="w-full"
                :loading="exporting"
                @click="exportStaticCatalog"
              />
            </div>
          </div>

          <Disclosure title="技术信息：生成配方 JSON">
            <pre class="max-h-48 overflow-auto rounded-lg bg-bg-secondary p-3 font-mono text-xs">{{
              builtJsonPreview
            }}</pre>
          </Disclosure>
        </template>
      </div>

      <!-- 底部步骤切换 -->
      <div class="flex items-center justify-between border-t border-border-subtle pt-3">
        <Button
          v-if="step > 0"
          text
          severity="secondary"
          label="上一步"
          :disabled="exporting"
          @click="step--"
        />
        <span v-else />
        <div class="flex items-center gap-2">
          <Button
            text
            severity="secondary"
            label="关闭"
            :disabled="exporting"
            @click="controller.close()"
          />
          <Button v-if="step < 2" label="下一步" :disabled="!scanned || scanning" @click="step++" />
        </div>
      </div>
    </div>
  </Dialog>
</template>
