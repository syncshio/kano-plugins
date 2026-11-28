<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button, KanoIcon } from '@syncshio/kano-plugin-sdk/host'
import type { GalleryRoot } from './connect'
import type { GalleryRpcFolderSummary, GalleryRpcTag } from './gallery-rpc'
import { normalizePathKey } from './output-gallery'

const props = defineProps<{
  globalMode: boolean
  roots: readonly GalleryRoot[]
  customRoots: readonly GalleryRoot[]
  activeRoot: string
  allRootsSelected: boolean
  activeDir: string
  treeFolders: readonly GalleryRpcFolderSummary[]
  totalCount: number
  favoriteCount: number
  workflowCount: number
  favoriteOnly: boolean
  workflowOnly: boolean
  tags: readonly GalleryRpcTag[]
  selectedTagIds: readonly number[]
  rpcAvailable: boolean
  busy: boolean
}>()

const emit = defineEmits<{
  selectAllRoots: []
  selectRoot: [path: string]
  selectFolder: [path: string]
  toggleFavoriteView: []
  toggleWorkflowView: []
  toggleTag: [id: number]
  createTag: []
  editTag: [tag: GalleryRpcTag]
  deleteTag: [tag: GalleryRpcTag]
  addCustomRoot: []
  removeCustomRoot: [path: string]
}>()

const collapsedNodes = ref(new Set<string>())

interface TreeRow extends GalleryRpcFolderSummary {
  depth: number
  parentRel: string
}

const visibleTreeRows = computed<TreeRow[]>(() => {
  const rows: TreeRow[] = []
  for (const folder of props.treeFolders) {
    const segments = folder.rel_path.split('/').filter(Boolean)
    const depth = Math.max(0, segments.length - 1)
    let hidden = false
    for (let i = 1; i < segments.length; i++) {
      const ancestor = segments.slice(0, i).join('/')
      if (collapsedNodes.value.has(ancestor)) {
        hidden = true
        break
      }
    }
    if (!hidden) {
      rows.push({
        ...folder,
        depth,
        parentRel: segments.slice(0, -1).join('/')
      })
    }
  }
  return rows
})

function toggleTreeNode(relPath: string) {
  const next = new Set(collapsedNodes.value)
  if (next.has(relPath)) next.delete(relPath)
  else next.add(relPath)
  collapsedNodes.value = next
}

const tagDotClass: Record<GalleryRpcTag['color'], string> = {
  neutral: 'bg-text-muted',
  info: 'bg-accent',
  success: 'bg-success-dot',
  warning: 'bg-warning-dot',
  danger: 'bg-danger-dot'
}

const appRoots = computed(() => props.roots.filter((r) => r.kind !== 'custom'))

function samePath(a: string, b: string): boolean {
  return Boolean(a && b) && normalizePathKey(a) === normalizePathKey(b)
}

function isRootCurrent(path: string): boolean {
  return (
    !props.allRootsSelected &&
    !props.favoriteOnly &&
    !props.workflowOnly &&
    samePath(props.activeRoot, path) &&
    samePath(props.activeDir, path)
  )
}

function isRootExpanded(path: string): boolean {
  return !props.allRootsSelected && samePath(props.activeRoot, path)
}

function isFolderCurrent(path: string): boolean {
  return (
    !props.allRootsSelected &&
    !props.favoriteOnly &&
    !props.workflowOnly &&
    samePath(props.activeDir, path)
  )
}
</script>

<template>
  <aside
    aria-label="图库导航"
    class="gallery-sidebar flex h-full w-[14.25rem] shrink-0 flex-col gap-4 overflow-y-auto border-r border-border-light bg-surface-nav p-3"
  >
    <!-- 快捷视图 -->
    <section class="space-y-0.5" aria-label="快捷视图">
      <p class="px-2 pb-1 text-xs font-semibold text-text-secondary">视图</p>
      <button
        v-if="globalMode || roots.length > 1"
        type="button"
        class="kano-nav-item flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px]"
        :class="allRootsSelected && !favoriteOnly && !workflowOnly ? 'font-medium' : ''"
        :aria-current="allRootsSelected && !favoriteOnly && !workflowOnly ? 'page' : undefined"
        :disabled="busy"
        @click="emit('selectAllRoots')"
      >
        <KanoIcon
          name="i-lucide-layers"
          size="sm"
          class="shrink-0"
          :class="
            allRootsSelected && !favoriteOnly && !workflowOnly
              ? 'text-text-base'
              : 'text-text-secondary'
          "
        />
        <span class="min-w-0 flex-1 truncate">全部输出</span>
        <span v-if="totalCount > 0" class="text-xs tabular-nums text-text-muted">{{
          totalCount
        }}</span>
      </button>
      <button
        v-if="rpcAvailable"
        type="button"
        class="kano-nav-item flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px]"
        :class="favoriteOnly ? 'font-medium' : ''"
        :aria-pressed="favoriteOnly"
        :disabled="busy"
        @click="emit('toggleFavoriteView')"
      >
        <KanoIcon
          name="i-lucide-star"
          size="sm"
          class="shrink-0"
          :class="favoriteOnly ? 'text-warning' : 'text-text-secondary'"
        />
        <span class="min-w-0 flex-1 truncate">我的收藏</span>
        <span v-if="favoriteCount > 0" class="text-xs tabular-nums text-text-muted">{{
          favoriteCount
        }}</span>
      </button>
      <button
        v-if="rpcAvailable && (workflowCount > 0 || workflowOnly)"
        type="button"
        class="kano-nav-item flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px]"
        :class="workflowOnly ? 'font-medium' : ''"
        :aria-pressed="workflowOnly"
        :disabled="busy"
        @click="emit('toggleWorkflowView')"
      >
        <KanoIcon
          name="i-lucide-workflow"
          size="sm"
          class="shrink-0"
          :class="workflowOnly ? 'text-text-base' : 'text-text-secondary'"
        />
        <span class="min-w-0 flex-1 truncate">含工作流</span>
        <span v-if="workflowCount > 0" class="text-xs tabular-nums text-text-muted">{{
          workflowCount
        }}</span>
      </button>
    </section>

    <!-- 应用与输出目录 -->
    <section v-if="appRoots.length" class="space-y-0.5" aria-label="输出目录">
      <p class="px-2 pb-1 text-xs font-semibold text-text-secondary">
        {{ globalMode ? '应用目录' : '目录' }}
      </p>
      <div v-for="item in appRoots" :key="item.path" class="space-y-0.5">
        <button
          type="button"
          class="kano-nav-item flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px]"
          :class="isRootCurrent(item.path) ? 'font-medium' : ''"
          :title="item.path"
          :aria-current="isRootCurrent(item.path) ? 'page' : undefined"
          :disabled="busy"
          @click="emit('selectRoot', item.path)"
        >
          <KanoIcon
            :name="
              item.pluginId === 'comfyui'
                ? 'i-lucide-workflow'
                : item.pluginId === 'sd-webui'
                  ? 'i-lucide-image'
                  : 'i-lucide-folder'
            "
            size="sm"
            class="shrink-0"
            :class="isRootCurrent(item.path) ? 'text-text-base' : 'text-text-secondary'"
          />
          <span class="min-w-0 flex-1 truncate">{{ item.label }}</span>
        </button>

        <!-- 当前激活根目录的子目录树 -->
        <ul
          v-if="isRootExpanded(item.path) && visibleTreeRows.length"
          class="space-y-0.5 pl-2"
          aria-label="子目录树"
        >
          <li v-for="folder in visibleTreeRows" :key="folder.path">
            <div
              class="flex items-center gap-0.5"
              :style="{ paddingLeft: `${Math.min(folder.depth, 4) * 12}px` }"
            >
              <button
                v-if="folder.has_children"
                type="button"
                class="kano-icon-button grid size-5 shrink-0 place-items-center rounded text-text-muted hover:text-text-base"
                :aria-label="
                  (collapsedNodes.has(folder.rel_path) ? '展开 ' : '折叠 ') + folder.name
                "
                @click="toggleTreeNode(folder.rel_path)"
              >
                <span
                  class="i-lucide-chevron-right size-3.5 transition-transform"
                  :class="!collapsedNodes.has(folder.rel_path) && 'rotate-90'"
                  aria-hidden="true"
                />
              </button>
              <span v-else class="w-5 shrink-0" aria-hidden="true" />
              <button
                type="button"
                class="kano-nav-item flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs"
                :class="isFolderCurrent(folder.path) ? 'font-medium' : ''"
                :title="folder.path"
                :aria-current="isFolderCurrent(folder.path) ? 'page' : undefined"
                :disabled="busy"
                @click="emit('selectFolder', folder.path)"
              >
                <KanoIcon
                  name="i-lucide-folder"
                  size="xs"
                  class="shrink-0"
                  :class="isFolderCurrent(folder.path) ? 'text-text-base' : 'text-text-muted'"
                />
                <span class="min-w-0 flex-1 truncate">{{ folder.name }}</span>
                <span
                  v-if="folder.recursive_count > 0"
                  class="shrink-0 text-[11px] tabular-nums text-text-muted"
                >
                  {{ folder.recursive_count }}
                </span>
              </button>
            </div>
          </li>
        </ul>
      </div>
    </section>

    <!-- 自定义本地/远端目录 (IIB Extra Paths) -->
    <section v-if="rpcAvailable" class="space-y-0.5" aria-label="自定义目录">
      <div class="flex items-center justify-between px-2 pb-1">
        <p class="text-xs font-semibold text-text-secondary">自定义目录</p>
        <Button
          icon="i-lucide-folder-plus"
          text
          size="small"
          severity="secondary"
          aria-label="添加自定义目录"
          title="添加自定义目录"
          :disabled="busy"
          @click="emit('addCustomRoot')"
        />
      </div>
      <div
        v-for="item in customRoots"
        :key="item.path"
        class="group relative flex items-center gap-1"
      >
        <button
          type="button"
          class="kano-nav-item flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px]"
          :class="isRootCurrent(item.path) ? 'font-medium' : ''"
          :title="item.path"
          :aria-current="isRootCurrent(item.path) ? 'page' : undefined"
          :disabled="busy"
          @click="emit('selectRoot', item.path)"
        >
          <KanoIcon
            name="i-lucide-folder-heart"
            size="sm"
            class="shrink-0"
            :class="isRootCurrent(item.path) ? 'text-text-base' : 'text-text-secondary'"
          />
          <span class="min-w-0 flex-1 truncate">{{ item.label }}</span>
        </button>
        <Button
          icon="i-lucide-x"
          text
          size="small"
          severity="secondary"
          class="kano-row-actions shrink-0"
          :aria-label="'移除自定义目录 ' + item.label"
          title="从列表移除（不删除磁盘文件）"
          :disabled="busy"
          @click="emit('removeCustomRoot', item.path)"
        />
      </div>
      <ul
        v-if="
          !allRootsSelected &&
          customRoots.some((r) => samePath(r.path, activeRoot)) &&
          visibleTreeRows.length
        "
        class="space-y-0.5 pl-2"
        aria-label="自定义目录子文件夹"
      >
        <li v-for="folder in visibleTreeRows" :key="folder.path">
          <div
            class="flex items-center gap-0.5"
            :style="{ paddingLeft: `${Math.min(folder.depth, 4) * 12}px` }"
          >
            <button
              v-if="folder.has_children"
              type="button"
              class="kano-icon-button grid size-5 shrink-0 place-items-center rounded text-text-muted hover:text-text-base"
              :aria-label="(collapsedNodes.has(folder.rel_path) ? '展开 ' : '折叠 ') + folder.name"
              @click="toggleTreeNode(folder.rel_path)"
            >
              <span
                class="i-lucide-chevron-right size-3.5 transition-transform"
                :class="!collapsedNodes.has(folder.rel_path) && 'rotate-90'"
                aria-hidden="true"
              />
            </button>
            <span v-else class="w-5 shrink-0" aria-hidden="true" />
            <button
              type="button"
              class="kano-nav-item flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs"
              :class="isFolderCurrent(folder.path) ? 'font-medium' : ''"
              :title="folder.path"
              :aria-current="isFolderCurrent(folder.path) ? 'page' : undefined"
              :disabled="busy"
              @click="emit('selectFolder', folder.path)"
            >
              <KanoIcon
                name="i-lucide-folder"
                size="xs"
                class="shrink-0"
                :class="isFolderCurrent(folder.path) ? 'text-text-base' : 'text-text-muted'"
              />
              <span class="min-w-0 flex-1 truncate">{{ folder.name }}</span>
              <span
                v-if="folder.recursive_count > 0"
                class="shrink-0 text-[11px] tabular-nums text-text-muted"
              >
                {{ folder.recursive_count }}
              </span>
            </button>
          </div>
        </li>
      </ul>
    </section>

    <!-- 自定义标签 (IIB Custom Tags) -->
    <section v-if="rpcAvailable" class="space-y-0.5" aria-label="自定义标签">
      <div class="flex items-center justify-between px-2 pb-1">
        <p class="text-xs font-semibold text-text-secondary">标签</p>
        <Button
          icon="i-lucide-plus"
          text
          size="small"
          severity="secondary"
          aria-label="新建标签"
          title="新建标签"
          :disabled="busy"
          @click="emit('createTag')"
        />
      </div>
      <div v-for="tag in tags" :key="tag.id" class="group relative flex items-center gap-0.5">
        <button
          type="button"
          class="kano-nav-item flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px]"
          :class="selectedTagIds.includes(tag.id) ? 'font-medium' : ''"
          :aria-pressed="selectedTagIds.includes(tag.id)"
          :disabled="busy"
          @click="emit('toggleTag', tag.id)"
        >
          <span
            class="size-2 shrink-0 rounded-full"
            :class="tagDotClass[tag.color] ?? tagDotClass.neutral"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1 truncate">{{ tag.name }}</span>
          <span v-if="tag.count > 0" class="text-xs tabular-nums text-text-muted">{{
            tag.count
          }}</span>
        </button>
        <div class="kano-row-actions flex shrink-0 items-center">
          <Button
            icon="i-lucide-pencil"
            text
            size="small"
            severity="secondary"
            :aria-label="'编辑标签 ' + tag.name"
            title="编辑标签"
            :disabled="busy"
            @click="emit('editTag', tag)"
          />
          <Button
            icon="i-lucide-trash-2"
            text
            size="small"
            severity="danger"
            :aria-label="'删除标签 ' + tag.name"
            title="删除标签"
            :disabled="busy"
            @click="emit('deleteTag', tag)"
          />
        </div>
      </div>
    </section>
  </aside>
</template>
