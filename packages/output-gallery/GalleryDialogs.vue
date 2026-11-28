<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PluginApi } from '@syncshio/kano-plugin-sdk'
import { Button, Checkbox, Dialog, InputText, resolvePath } from '@syncshio/kano-plugin-sdk/host'
import type { GalleryRpcFolderSummary, GalleryRpcTag } from './gallery-rpc'

export type ActiveGalleryDialog =
  | { kind: 'add-root' }
  | { kind: 'edit-tag'; tag?: GalleryRpcTag }
  | { kind: 'assign-tags'; paths: string[]; initialTagIds: number[] }
  | {
      kind: 'move-files'
      paths: string[]
      copy: boolean
      currentRoot: string
      currentDir: string
      folders: readonly GalleryRpcFolderSummary[]
    }
  | { kind: 'rename-file'; path: string; name: string }

const props = defineProps<{
  api: PluginApi
  dialog: ActiveGalleryDialog | null
  tags: readonly GalleryRpcTag[]
  busy: boolean
}>()

const emit = defineEmits<{
  close: []
  addRoot: [payload: { path: string; label: string }]
  saveTag: [payload: { id?: number; name: string; color: GalleryRpcTag['color'] }]
  assignTags: [payload: { paths: string[]; addTagIds: number[]; removeTagIds: number[] }]
  quickCreateTag: [payload: { name: string; color: GalleryRpcTag['color'] }]
  moveFiles: [payload: { paths: string[]; targetDir: string; copy: boolean }]
  renameFile: [payload: { path: string; newName: string }]
}>()

const rootPath = ref('')
const rootLabel = ref('')

const tagName = ref('')
const tagColor = ref<GalleryRpcTag['color']>('neutral')
const colorOptions: Array<{ value: GalleryRpcTag['color']; label: string; dot: string }> = [
  { value: 'neutral', label: '中性', dot: 'bg-text-muted' },
  { value: 'info', label: '蓝紫', dot: 'bg-accent' },
  { value: 'success', label: '绿色', dot: 'bg-success-dot' },
  { value: 'warning', label: '琥珀', dot: 'bg-warning-dot' },
  { value: 'danger', label: '红色', dot: 'bg-danger-dot' }
]

const checkedTagIds = ref<number[]>([])
const initialTagSet = ref(new Set<number>())
const quickTagName = ref('')

const targetDirInput = ref('')
const newSubfolder = ref('')

const renameStem = ref('')
const renameExt = ref('')

watch(
  () => props.dialog,
  (dlg) => {
    if (!dlg) return
    if (dlg.kind === 'add-root') {
      rootPath.value = ''
      rootLabel.value = ''
    } else if (dlg.kind === 'edit-tag') {
      tagName.value = dlg.tag?.name ?? ''
      tagColor.value = dlg.tag?.color ?? 'neutral'
    } else if (dlg.kind === 'assign-tags') {
      checkedTagIds.value = [...dlg.initialTagIds]
      initialTagSet.value = new Set(dlg.initialTagIds)
      quickTagName.value = ''
    } else if (dlg.kind === 'move-files') {
      targetDirInput.value = dlg.currentDir
      newSubfolder.value = ''
    } else if (dlg.kind === 'rename-file') {
      const dot = dlg.name.lastIndexOf('.')
      if (dot > 0) {
        renameStem.value = dlg.name.slice(0, dot)
        renameExt.value = dlg.name.slice(dot)
      } else {
        renameStem.value = dlg.name
        renameExt.value = ''
      }
    }
  },
  { immediate: true }
)

async function pickLocalFolder() {
  if (!props.api.ui?.openDirectory) return
  const picked = await props.api.ui.openDirectory({
    title: '选择自定义图库目录',
    defaultPath: rootPath.value || undefined
  })
  if (picked) {
    rootPath.value = picked
    if (!rootLabel.value.trim()) {
      rootLabel.value = picked.split(/[\\/]/).filter(Boolean).pop() || picked
    }
  }
}

function submitAddRoot() {
  const path = rootPath.value.trim()
  if (!path) return
  const label = rootLabel.value.trim() || path.split(/[\\/]/).filter(Boolean).pop() || path
  emit('addRoot', { path, label })
}

function submitSaveTag() {
  const name = tagName.value.trim()
  if (!name || props.dialog?.kind !== 'edit-tag') return
  emit('saveTag', { id: props.dialog.tag?.id, name, color: tagColor.value })
}

function toggleCheckedTag(id: number, checked: boolean) {
  if (checked) {
    if (!checkedTagIds.value.includes(id)) checkedTagIds.value = [...checkedTagIds.value, id]
  } else {
    checkedTagIds.value = checkedTagIds.value.filter((item) => item !== id)
  }
}

function submitQuickCreateTag() {
  const name = quickTagName.value.trim()
  if (!name) return
  quickTagName.value = ''
  emit('quickCreateTag', { name, color: 'neutral' })
}

function submitAssignTags() {
  if (props.dialog?.kind !== 'assign-tags') return
  const nextSet = new Set(checkedTagIds.value)
  const addTagIds = [...nextSet].filter((id) => !initialTagSet.value.has(id))
  const removeTagIds = [...initialTagSet.value].filter((id) => !nextSet.has(id))
  emit('assignTags', { paths: props.dialog.paths, addTagIds, removeTagIds })
}

const resolvedMoveTarget = computed(() => {
  const base = targetDirInput.value.trim()
  const sub = newSubfolder.value.trim()
  if (!base) return ''
  return sub ? resolvePath(base, sub) : base
})

function submitMoveFiles() {
  if (props.dialog?.kind !== 'move-files' || !resolvedMoveTarget.value) return
  emit('moveFiles', {
    paths: props.dialog.paths,
    targetDir: resolvedMoveTarget.value,
    copy: props.dialog.copy
  })
}

function submitRename() {
  if (props.dialog?.kind !== 'rename-file') return
  const stem = renameStem.value.trim()
  if (!stem) return
  emit('renameFile', { path: props.dialog.path, newName: stem + renameExt.value })
}

const isRemote = computed(() => props.api.meta?.isRemoteServer?.() ?? false)
</script>

<template>
  <!-- 添加自定义目录 -->
  <Dialog
    :visible="dialog?.kind === 'add-root'"
    modal
    header="添加自定义目录"
    class="w-[min(30rem,92vw)]"
    @update:visible="!$event && emit('close')"
  >
    <form class="space-y-3" @submit.prevent="submitAddRoot">
      <div class="space-y-1.5">
        <label for="gallery-custom-path" class="kano-field-label block">目录路径</label>
        <div class="flex items-center gap-2">
          <InputText
            id="gallery-custom-path"
            v-model="rootPath"
            class="min-w-0 flex-1"
            :placeholder="isRemote ? '/home/user/images' : 'D:\\Images\\Outputs'"
          />
          <Button
            v-if="!isRemote"
            type="button"
            severity="secondary"
            label="浏览"
            @click="pickLocalFolder"
          />
        </div>
      </div>
      <div class="space-y-1.5">
        <label for="gallery-custom-label" class="kano-field-label block">显示名称（可选）</label>
        <InputText
          id="gallery-custom-label"
          v-model="rootLabel"
          class="w-full"
          placeholder="默认使用文件夹名称"
        />
      </div>
    </form>
    <template #footer>
      <Button severity="secondary" label="取消" :disabled="busy" @click="emit('close')" />
      <Button
        label="添加目录"
        :disabled="busy || !rootPath.trim()"
        :loading="busy"
        @click="submitAddRoot"
      />
    </template>
  </Dialog>

  <!-- 新建/编辑标签 -->
  <Dialog
    :visible="dialog?.kind === 'edit-tag'"
    modal
    :header="dialog?.kind === 'edit-tag' && dialog.tag ? '编辑标签' : '新建标签'"
    class="w-[min(26rem,92vw)]"
    @update:visible="!$event && emit('close')"
  >
    <form class="space-y-4" @submit.prevent="submitSaveTag">
      <div class="space-y-1.5">
        <label for="gallery-tag-name" class="kano-field-label block">标签名称</label>
        <InputText
          id="gallery-tag-name"
          v-model="tagName"
          class="w-full"
          placeholder="例如：精选、角色设定、参考图"
        />
      </div>
      <div class="space-y-1.5">
        <span class="kano-field-label block">标识色</span>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="opt in colorOptions"
            :key="opt.value"
            type="button"
            class="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors"
            :class="
              tagColor === opt.value
                ? 'border-border-control-hover bg-bg-selected text-text-base'
                : 'border-border-light text-text-secondary hover:bg-bg-hover'
            "
            :aria-pressed="tagColor === opt.value"
            @click="tagColor = opt.value"
          >
            <span class="size-2 rounded-full" :class="opt.dot" aria-hidden="true" />
            <span>{{ opt.label }}</span>
          </button>
        </div>
      </div>
    </form>
    <template #footer>
      <Button severity="secondary" label="取消" :disabled="busy" @click="emit('close')" />
      <Button
        label="保存"
        :disabled="busy || !tagName.trim()"
        :loading="busy"
        @click="submitSaveTag"
      />
    </template>
  </Dialog>

  <!-- 管理图片标签 -->
  <Dialog
    :visible="dialog?.kind === 'assign-tags'"
    modal
    :header="
      dialog?.kind === 'assign-tags' && dialog.paths.length > 1
        ? `为 ${dialog.paths.length} 个文件管理标签`
        : '管理图片标签'
    "
    class="w-[min(28rem,92vw)]"
    @update:visible="!$event && emit('close')"
  >
    <div class="space-y-4">
      <form class="flex items-center gap-2" @submit.prevent="submitQuickCreateTag">
        <InputText
          v-model="quickTagName"
          class="min-w-0 flex-1"
          placeholder="输入新标签名称并回车创建"
          aria-label="新建标签名称"
        />
        <Button
          type="submit"
          severity="secondary"
          label="新建"
          :disabled="busy || !quickTagName.trim()"
        />
      </form>
      <ul v-if="tags.length" class="max-h-60 space-y-1.5 overflow-y-auto">
        <li
          v-for="tag in tags"
          :key="tag.id"
          class="flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-bg-hover"
        >
          <Checkbox
            :input-id="'assign-tag-' + tag.id"
            :model-value="checkedTagIds.includes(tag.id)"
            binary
            @update:model-value="toggleCheckedTag(tag.id, Boolean($event))"
          />
          <label
            :for="'assign-tag-' + tag.id"
            class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-sm"
          >
            <span
              class="size-2 shrink-0 rounded-full"
              :class="colorOptions.find((c) => c.value === tag.color)?.dot ?? 'bg-text-muted'"
              aria-hidden="true"
            />
            <span class="truncate">{{ tag.name }}</span>
          </label>
          <span class="text-xs tabular-nums text-text-muted">{{ tag.count }}</span>
        </li>
      </ul>
      <p v-else class="kano-field-hint">暂无标签，请在上方创建一个新标签。</p>
    </div>
    <template #footer>
      <Button severity="secondary" label="取消" :disabled="busy" @click="emit('close')" />
      <Button label="应用标签" :disabled="busy" :loading="busy" @click="submitAssignTags" />
    </template>
  </Dialog>

  <!-- 移动 / 复制文件 -->
  <Dialog
    :visible="dialog?.kind === 'move-files'"
    modal
    :header="
      dialog?.kind === 'move-files'
        ? `${dialog.copy ? '复制' : '移动'} ${dialog.paths.length} 个文件`
        : ''
    "
    class="w-[min(32rem,94vw)]"
    @update:visible="!$event && emit('close')"
  >
    <form v-if="dialog?.kind === 'move-files'" class="space-y-3" @submit.prevent="submitMoveFiles">
      <div class="space-y-1.5">
        <label for="gallery-move-target" class="kano-field-label block">目标目录</label>
        <InputText id="gallery-move-target" v-model="targetDirInput" class="w-full" />
      </div>
      <div v-if="dialog.folders.length" class="space-y-1.5">
        <span class="kano-field-hint block">快捷选择子目录</span>
        <div class="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
          <button
            type="button"
            class="rounded-md border px-2 py-1 text-xs transition-colors"
            :class="
              targetDirInput === dialog.currentRoot
                ? 'border-border-control-hover bg-bg-selected text-text-base'
                : 'border-border-light text-text-secondary hover:bg-bg-hover'
            "
            @click="targetDirInput = dialog.currentRoot"
          >
            根目录
          </button>
          <button
            v-for="folder in dialog.folders"
            :key="folder.path"
            type="button"
            class="rounded-md border px-2 py-1 text-xs transition-colors"
            :class="
              targetDirInput === folder.path
                ? 'border-border-control-hover bg-bg-selected text-text-base'
                : 'border-border-light text-text-secondary hover:bg-bg-hover'
            "
            @click="targetDirInput = folder.path"
          >
            {{ folder.rel_path }}
          </button>
        </div>
      </div>
      <div class="space-y-1.5">
        <label for="gallery-move-new-sub" class="kano-field-label block"
          >新建子文件夹（可选）</label
        >
        <InputText
          id="gallery-move-new-sub"
          v-model="newSubfolder"
          class="w-full"
          placeholder="留空则直接放入上方目标目录"
        />
      </div>
      <p v-if="resolvedMoveTarget" class="kano-field-hint truncate" :title="resolvedMoveTarget">
        最终路径：{{ resolvedMoveTarget }}
      </p>
    </form>
    <template #footer>
      <Button severity="secondary" label="取消" :disabled="busy" @click="emit('close')" />
      <Button
        :label="dialog?.kind === 'move-files' && dialog.copy ? '复制到此处' : '移动到此处'"
        :disabled="busy || !resolvedMoveTarget"
        :loading="busy"
        @click="submitMoveFiles"
      />
    </template>
  </Dialog>

  <!-- 重命名文件 -->
  <Dialog
    :visible="dialog?.kind === 'rename-file'"
    modal
    header="重命名文件"
    class="w-[min(26rem,92vw)]"
    @update:visible="!$event && emit('close')"
  >
    <form class="space-y-2" @submit.prevent="submitRename">
      <label for="gallery-rename-input" class="kano-field-label block">新文件名</label>
      <div class="flex items-center gap-1.5">
        <InputText id="gallery-rename-input" v-model="renameStem" class="min-w-0 flex-1" />
        <span v-if="renameExt" class="shrink-0 font-mono text-xs text-text-secondary">{{
          renameExt
        }}</span>
      </div>
    </form>
    <template #footer>
      <Button severity="secondary" label="取消" :disabled="busy" @click="emit('close')" />
      <Button
        label="重命名"
        :disabled="busy || !renameStem.trim()"
        :loading="busy"
        @click="submitRename"
      />
    </template>
  </Dialog>
</template>
