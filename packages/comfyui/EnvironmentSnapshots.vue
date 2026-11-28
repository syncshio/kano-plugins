<script setup lang="ts">
import { computed, ref, shallowRef, useId, watch } from 'vue'
import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import {
  Button,
  InspectorDrawer,
  FormField,
  InputText,
  ToggleSwitch,
  ConfirmDialog
} from '@syncshio/kano-plugin-sdk/host'
import {
  compareSnapshots,
  captureSnapshot,
  saveSnapshot,
  readSnapshot,
  listSnapshots,
  trashSnapshot,
  restoreSnapshot,
  snapshotInterpreter,
  snapshotTargetKey,
  type EnvironmentSnapshot,
  type SnapshotListEntry,
  type SnapshotChange
} from './environment-snapshots'

const props = defineProps<{ app: AppInstance; api: PluginApi }>()
const emit = defineEmits<{ changed: [] }>()
const visible = ref(false),
  confirm = ref(false),
  busy = ref(false),
  error = ref('')
const switchId = useId()
const drawerId = useId()
const noteId = useId()
const note = ref('')
const removing = ref<SnapshotListEntry>()
const files = ref<SnapshotListEntry[]>([]),
  selected = ref(''),
  changes = ref<SnapshotChange[]>([])
const groups = computed(() =>
  [
    { title: 'ComfyUI 核心', items: changes.value.filter((item) => item.group === 'core') },
    { title: '自定义节点', items: changes.value.filter((item) => item.group === 'nodes') },
    { title: 'Python 依赖', items: changes.value.filter((item) => item.group === 'packages') }
  ].filter((group) => group.items.length)
)
const kinds = {
  add: { label: '新增', color: 'text-success' },
  remove: { label: '移除', color: 'text-danger' },
  change: { label: '修改', color: 'text-warning' }
}
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
function timeLabel(entry: SnapshotListEntry) {
  const time = Date.parse(entry.created ?? '')
  return Number.isFinite(time) ? dateFormat.format(time) : entry.file
}
const snapshot = shallowRef<EnvironmentSnapshot>()
const comparedApp = shallowRef<AppInstance>()
let revision = 0
const stopped = computed(() => ['stopped', 'error'].includes(props.app.status))
watch(
  () => snapshotTargetKey(props.app),
  () => {
    revision++
    confirm.value = visible.value = busy.value = false
    snapshot.value = comparedApp.value = undefined
    files.value = []
    changes.value = []
    removing.value = undefined
    selected.value = note.value = error.value = ''
  },
  { flush: 'sync' }
)
watch(
  stopped,
  (ready) => {
    if (!ready) confirm.value = false
  },
  { flush: 'sync' }
)
async function run(action: (request: number) => Promise<void>) {
  if (busy.value) return
  const request = revision
  busy.value = true
  error.value = ''
  try {
    await action(request)
  } catch (cause) {
    if (request === revision) {
      error.value = String(cause)
      if (!visible.value) props.api.ui.toast.error(error.value)
    }
  } finally {
    if (request === revision) busy.value = false
  }
}
async function load(request: number) {
  const list = await listSnapshots(props.api, props.app)
  if (request !== revision) return
  files.value = list
}
const trigger = shallowRef<HTMLButtonElement>()
function open(event: MouseEvent) {
  trigger.value = event.currentTarget as HTMLButtonElement
  visible.value = true
  if (busy.value) return
  snapshot.value = undefined
  selected.value = ''
  void run(load)
}
function save() {
  void run(async (request) => {
    const file = await saveSnapshot(props.api, props.app, note.value)
    if (request !== revision) return
    selected.value = file
    note.value = ''
    props.api.ui.toast.success('环境快照已保存')
    await load(request)
  })
}
function compare(file: string) {
  void run(async (request) => {
    selected.value = file
    snapshot.value = undefined
    const app = { ...props.app, params: { ...props.app.params } }
    const [target, current] = await Promise.all([
      readSnapshot(props.api, app, file),
      captureSnapshot(props.api, app)
    ])
    if (request !== revision) return
    comparedApp.value = app
    changes.value = compareSnapshots(current, target)
    snapshot.value = target
  })
}
function restore() {
  confirm.value = false
  const target = snapshot.value
  const app = comparedApp.value
  if (!target || !app || snapshotTargetKey(app) !== snapshotTargetKey(props.app)) return
  void run(async (request) => {
    snapshot.value = undefined
    try {
      await restoreSnapshot(props.api, app, target)
    } finally {
      if (request === revision) emit('changed')
    }
    if (request === revision) {
      props.api.ui.toast.success('已恢复环境并核对快照')
      await load(request)
    }
  })
}
watch(selected, () => {
  confirm.value = false
  comparedApp.value = undefined
  snapshot.value = undefined
  changes.value = []
})
function remove() {
  const entry = removing.value
  if (!entry) return
  removing.value = undefined
  void run(async (request) => {
    await trashSnapshot(props.api, props.app, entry.file)
    if (request !== revision) return
    if (selected.value === entry.file) selected.value = ''
    files.value = files.value.filter((item) => item.file !== entry.file)
    props.api.ui.toast.success('快照已移至回收站')
  })
}
function setAutomatic(value: boolean) {
  void run(() => props.api.apps.setParam(props.app.id, 'snapshotBeforeUpdate', value))
}
</script>
<template>
  <Button
    icon="i-lucide-history"
    label="环境快照"
    severity="secondary"
    :loading="busy"
    aria-haspopup="dialog"
    :aria-expanded="visible"
    :aria-controls="visible ? drawerId : undefined"
    @click="open"
  />
  <InspectorDrawer
    :id="drawerId"
    :visible="visible"
    title="环境快照"
    @update:visible="!confirm && !removing && (visible = $event)"
    @after-hide="trigger?.focus({ preventScroll: true })"
  >
    <div class="space-y-4">
      <FormField
        class="kano-settings-group p-4"
        layout="inline"
        label="更新前自动保存快照"
        :field-id="switchId"
      >
        <ToggleSwitch
          :input-id="switchId"
          class="block shrink-0"
          :model-value="app.params.snapshotBeforeUpdate === true"
          :disabled="busy"
          @update:model-value="setAutomatic"
        />
      </FormField>
      <form class="space-y-2" @submit.prevent="save">
        <FormField :field-id="noteId" label="备注（可选）"
          ><div class="flex flex-wrap items-center gap-2">
            <InputText :id="noteId" v-model="note" :disabled="busy" class="min-w-40 flex-1" />
            <Button
              type="submit"
              label="保存当前环境"
              icon="i-lucide-camera"
              class="shrink-0"
              :disabled="busy"
            /></div
        ></FormField>
      </form>
      <ul v-if="files.length" aria-label="已保存的环境快照" class="space-y-2">
        <li v-for="entry in files" :key="entry.file" class="flex items-center gap-2">
          <Button
            unstyled
            type="button"
            class="kano-choice flex min-w-0 flex-1 items-center gap-3 p-3 text-left"
            :aria-pressed="entry.file === selected"
            :disabled="busy"
            :title="'查看差异 · ' + entry.file"
            @click="compare(entry.file)"
          >
            <span class="i-lucide-history size-4 shrink-0 text-text-secondary" aria-hidden="true" />
            <span class="min-w-0 flex-1">
              <time :datetime="entry.created" class="kano-field-label block tabular-nums">{{
                timeLabel(entry)
              }}</time>
              <span v-if="entry.note" class="mt-1 block break-words text-sm text-text-secondary">{{
                entry.note
              }}</span>
              <span v-if="entry.error" class="mt-1 block break-words text-xs text-danger"
                >{{ entry.file }} · {{ entry.error }}</span
              >
            </span>
            <span class="sr-only">查看差异</span>
            <span
              class="i-lucide-chevron-right size-4 shrink-0 text-text-muted"
              aria-hidden="true"
            />
          </Button>
          <Button
            icon="i-lucide-trash-2"
            text
            size="small"
            severity="danger"
            class="shrink-0"
            :aria-label="'删除快照 ' + timeLabel(entry)"
            title="将快照移至回收站"
            :disabled="busy"
            @click="removing = entry"
          />
        </li>
      </ul>
      <p v-else-if="!busy && !error" class="kano-field-hint">尚未保存环境快照</p>
      <p v-if="busy" role="status" class="flex items-center gap-1.5 text-sm text-text-muted">
        <span
          class="i-lucide-loader-2 size-4 shrink-0 motion-safe:animate-spin"
          aria-hidden="true"
        />
        <span>正在处理…</span>
      </p>
      <template v-if="snapshot">
        <template v-if="changes.length">
          <h3 class="kano-section-title">恢复此快照将应用的更改</h3>
          <section v-for="group in groups" :key="group.title" class="space-y-2">
            <h4 class="kano-field-label">{{ group.title }}</h4>
            <ul class="space-y-1.5 text-xs">
              <li
                v-for="item in group.items"
                :key="item.kind + item.text"
                class="flex items-baseline gap-2"
              >
                <span class="shrink-0 text-xs" :class="kinds[item.kind].color">{{
                  kinds[item.kind].label
                }}</span>
                <span class="min-w-0 break-all font-mono">{{ item.text }}</span>
              </li>
            </ul>
          </section>
          <p v-if="!stopped" class="kano-field-hint">停止 ComfyUI 后可恢复环境。</p>
          <Button
            label="恢复此快照"
            severity="secondary"
            :disabled="busy || !stopped"
            @click="confirm = true"
          />
        </template>
        <p v-else role="status" class="text-sm text-text-secondary">当前环境与快照一致</p>
      </template>
      <p v-if="error" role="alert" class="break-words text-sm text-danger">{{ error }}</p>
    </div>
  </InspectorDrawer>
  <ConfirmDialog
    v-model:visible="confirm"
    title="恢复环境快照"
    type="warning"
    confirm-text="恢复环境"
    :message="`将回退 ComfyUI 和节点提交，覆盖对应仓库内已跟踪文件的修改。多余节点移到基础目录的 .kano/restore-*，并将当前解释器 ${snapshot && snapshotInterpreter(app)} 的包同步至快照版本，移除额外的包。`"
    @confirm="restore"
  />
  <ConfirmDialog
    :visible="!!removing"
    title="删除环境快照"
    type="danger"
    confirm-text="移至回收站"
    :message="
      removing
        ? `将快照 ${timeLabel(removing)}（${removing.file}）移至执行端回收站。当前环境会保留。`
        : ''
    "
    @update:visible="!$event && (removing = undefined)"
    @confirm="remove"
  />
</template>
