<script setup lang="ts">
import { computed, ref, shallowRef, useId } from 'vue'
import {
  SharedModelDirectories,
  type AppPluginApi,
  type AppInstance
} from '@syncshio/kano-plugin-sdk'
import {
  Button,
  InspectorDrawer,
  FormField,
  InputText,
  Select,
  resolvePath
} from '@syncshio/kano-plugin-sdk/host'
import { comfyModelRoot } from './models'
import { sharedModelRoots, writeSharedModelYaml, type SharedModelRoot } from './shared-models'

const props = defineProps<{ api: AppPluginApi; app: AppInstance }>()
const roots = computed(() => sharedModelRoots(props.app.params))
const sources = computed(() => [
  ...props.api.apps
    .list()
    .filter((app) => app.id !== props.app.id)
    .map((app) => ({
      appId: app.id,
      name: app.name,
      path: comfyModelRoot(app),
      layout: 'comfyui' as const
    })),
  ...props.api.services.list(SharedModelDirectories).flatMap((service) => service.list())
])
const source = ref('')
const path = ref('')
const busy = ref(false)
const error = ref('')
const visible = ref(false)
const drawerId = useId()
const sourceId = useId()
const pathId = useId()
const removalHintId = useId()
const trigger = shallowRef<HTMLButtonElement>()
function open(event: MouseEvent) {
  trigger.value = event.currentTarget as HTMLButtonElement
  visible.value = true
}
async function browse() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const selected = await props.api.ui.openDirectory({
      title: '选择外部 ComfyUI 模型根目录',
      defaultPath: path.value.trim() ? resolvePath(props.app.path, path.value.trim()) : undefined
    })
    if (selected) path.value = selected
  } catch (reason) {
    error.value = String(reason)
    if (!visible.value) props.api.ui.toast.error(error.value)
  } finally {
    busy.value = false
  }
}
async function change(remove?: SharedModelRoot, registered = false) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  const { api, app } = props
  try {
    let next = [...roots.value]
    if (remove) next = next.filter((item) => item.path !== remove.path)
    else {
      const target = registered
        ? sources.value.find((item) => item.appId === source.value)
        : undefined
      if (registered && !target) throw new Error('请选择应用')
      const absolute = target?.path ?? resolvePath(app.path, path.value.trim())
      if (!(await api.fs.isDir(absolute))) throw new Error('执行端未找到目录：' + absolute)
      if (next.some((root) => root.path === absolute) || absolute === comfyModelRoot(app))
        throw new Error('模型目录已在当前模型库中')
      next.push({
        path: absolute,
        layout: target?.layout ?? 'comfyui',
        label: target?.name || absolute
      })
    }
    await writeSharedModelYaml(api.fs, app.path, next)
    try {
      await api.apps.setParam(app.id, 'sharedModelRoots', next)
    } catch (reason) {
      await writeSharedModelYaml(api.fs, app.path, sharedModelRoots(api.apps.getParams(app.id)))
      throw reason
    }
    if (!remove) {
      if (registered) source.value = ''
      else path.value = ''
    }
    api.ui.toast.success(
      app.status === 'running' ? '共享目录已保存，重启 ComfyUI 后生效' : '共享模型目录已保存'
    )
  } catch (reason) {
    error.value = String(reason)
    if (!visible.value) api.ui.toast.error(error.value)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <Button
    severity="secondary"
    :aria-label="roots.length ? `共享目录，已配置 ${roots.length} 个` : '共享目录'"
    aria-haspopup="dialog"
    :aria-expanded="visible"
    :aria-controls="visible ? drawerId : undefined"
    @click="open"
  >
    <span class="i-lucide-folder-symlink shrink-0" aria-hidden="true" />
    <span>共享目录</span>
    <span v-if="roots.length" class="kano-button-count" aria-hidden="true">{{ roots.length }}</span>
  </Button>
  <InspectorDrawer
    :id="drawerId"
    v-model:visible="visible"
    title="共享模型目录"
    @after-hide="trigger?.focus({ preventScroll: true })"
  >
    <div class="space-y-6">
      <div v-if="roots.length" class="space-y-2">
        <ul aria-label="已引用的目录" class="kano-settings-group overflow-hidden">
          <li
            v-for="root in roots"
            :key="root.path"
            class="kano-settings-row flex items-center justify-between gap-3"
          >
            <div class="min-w-0">
              <p v-if="root.label !== root.path" class="kano-field-label break-words">
                {{ root.label }}
              </p>
              <p class="kano-field-hint break-all">{{ root.path }}</p>
            </div>
            <Button
              label="移除引用"
              text
              size="small"
              severity="secondary"
              class="shrink-0"
              :aria-label="`移除引用 ${root.label}`"
              :aria-describedby="removalHintId"
              :disabled="busy"
              @click="change(root)"
            />
          </li>
        </ul>
        <p :id="removalHintId" class="kano-field-hint">移除引用后，磁盘文件会保留。</p>
      </div>
      <p v-else class="kano-field-hint">尚未引用外部共享目录。</p>
      <form
        v-if="sources.length"
        class="space-y-2"
        @submit.prevent="source && change(undefined, true)"
      >
        <FormField :field-id="sourceId" label="已注册应用"
          ><div class="flex flex-wrap items-center gap-2">
            <Select
              v-model="source"
              :input-id="sourceId"
              placeholder="选择应用"
              :options="sources"
              option-value="appId"
              option-label="name"
              class="min-w-40 flex-1"
              :disabled="busy"
            />
            <Button
              type="submit"
              label="引用模型目录"
              severity="secondary"
              class="shrink-0"
              :disabled="busy || !source"
            /></div
        ></FormField>
      </form>
      <form class="space-y-2" @submit.prevent="path.trim() && change()">
        <FormField :field-id="pathId" label="外部 ComfyUI 模型根目录"
          ><div class="flex flex-wrap items-center gap-2">
            <InputText :id="pathId" v-model="path" class="min-w-40 flex-1" :disabled="busy" />
            <Button
              type="button"
              label="浏览…"
              severity="secondary"
              outlined
              class="shrink-0"
              :disabled="busy"
              @click="browse"
            />
            <Button
              type="submit"
              label="添加目录"
              severity="secondary"
              class="shrink-0"
              :disabled="busy || !path.trim()"
            /></div
        ></FormField>
      </form>
      <p v-if="error" role="alert" class="break-words text-sm text-danger">{{ error }}</p>
    </div>
  </InspectorDrawer>
</template>
