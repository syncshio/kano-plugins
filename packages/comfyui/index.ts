import './style.css'
import {
  connectOutputGallery,
  definePlugin,
  type DropHandlerRegistration,
  type PluginAppContribution
} from '@syncshio/kano-plugin-sdk'
import { launchProvider } from './launch'
import { modelProvider } from './models'
import { extensionProvider, extensionMarketProvider } from './extensions'
import { versionProvider } from './version'
import { discoverImport } from './discover-import'
import SharedModelSettings from './SharedModelSettings.vue'
import EnvironmentSnapshots from './EnvironmentSnapshots.vue'
import { prepareSnapshotForUpdate, assertSnapshotIdle } from './environment-snapshots'
import { sharedModelRoots, writeSharedModelYaml } from './shared-models'
import WorkflowPreview from './WorkflowPreview.vue'
import RuntimeControls from './RuntimeControls.vue'
import WorkflowsPage from './WorkflowsPage.vue'
import { comfyGallerySource } from './gallery-source'
import { readWorkflowFile } from './workflow'

const appContribution: PluginAppContribution = {
  beforeUpdate: prepareSnapshotForUpdate,
  icon: 'i-lucide-workflow',
  color: '#4A6CF7',
  identifiers: [
    { type: 'file', pattern: 'main.py', weight: 5 },
    { type: 'folder', pattern: 'comfy', weight: 10 },
    { type: 'folder', pattern: 'custom_nodes', weight: 8 },
    { type: 'git-remote', pattern: 'comfyanonymous/ComfyUI', weight: 20 },
    { type: 'file', pattern: 'comfy/model_management.py', weight: 15 }
  ],
  async detect(path, api) {
    const entries = await api.fs.listDir(path)
    return (
      entries.some((entry) => entry.name === 'main.py' && !entry.is_dir) &&
      entries.some((entry) => entry.name === 'comfy' && entry.is_dir) &&
      entries.some((entry) => entry.name === 'custom_nodes' && entry.is_dir)
    )
  },
  webview: {
    urlTemplate: 'http://127.0.0.1:{port}',
    defaultPort: 8188,
    portParamId: 'port',
    autoOpen: false
  },
  actions: [
    {
      id: 'models',
      label: '模型管理',
      icon: 'i-lucide-box',
      kind: 'tab',
      target: 'model-library',
      order: 1
    },
    {
      id: 'custom-nodes',
      label: '自定义节点',
      icon: 'i-lucide-puzzle',
      kind: 'tab',
      target: 'extension-management',
      order: 2
    },
    {
      id: 'workflows',
      label: '工作流',
      icon: 'i-lucide-folder',
      kind: 'tab',
      target: 'comfyui-workflows',
      order: 4
    },
    {
      id: 'model-market',
      label: '模型市场',
      icon: 'i-lucide-download',
      run: (app, api) => api.models.openMarket('', app.id),
      order: 5
    },
    {
      id: 'settings',
      label: '启动配置',
      icon: 'i-lucide-settings',
      kind: 'tab',
      target: 'settings',
      order: 6
    }
  ],
  python: { minVersion: '3.10' },
  discoverImport,
  launchProvider,
  modelProvider,
  extensionProvider,
  extensionMarketProvider,
  versionProvider,
  tabs: [
    {
      id: 'comfyui-workflows',
      label: '工作流',
      icon: 'i-lucide-workflow',
      order: 47,
      component: WorkflowsPage,
      keepAlive: true
    }
  ]
}

export const comfyuiPlugin = definePlugin({
  activate(api) {
    connectOutputGallery(api, comfyGallerySource)
  },
  app: appContribution,
  slots: [
    {
      id: 'shared-models',
      slot: 'app:models:settings',
      component: SharedModelSettings,
      visibleWhen: ({ app }) => app?.pluginId === 'comfyui'
    },
    {
      id: 'environment-snapshots',
      slot: 'app:maintenance',
      component: EnvironmentSnapshots,
      visibleWhen: ({ app }) => app?.pluginId === 'comfyui'
    },
    {
      id: 'runtime-controls',
      slot: 'app:overview:sections',
      label: '实时队列与显存',
      component: RuntimeControls,
      visibleWhen: ({ app }) => app?.pluginId === 'comfyui' && app.status === 'running'
    }
  ],
  launchParticipants: [
    {
      id: 'shared-model-config',
      filter: { pluginIds: ['comfyui'] },
      async collectFacts(ctx) {
        if (ctx.mode === 'start') assertSnapshotIdle(ctx.input.path)
      },
      async beforeSpawn(ctx) {
        assertSnapshotIdle(ctx.facts.app.path)
        const roots = sharedModelRoots(ctx.facts.params)
        if (roots.length) await writeSharedModelYaml(ctx.api.fs, ctx.facts.app.path, roots)
      }
    }
  ],
  drops: (['app', 'window'] as const).map((scope): DropHandlerRegistration => ({
    id: `workflow-${scope}`,
    label: '预览 ComfyUI 工作流',
    scope,
    accept: { extensions: ['.json', '.png'] },
    matches: (payload) =>
      payload.files.every((file) => !file.name.toLowerCase().endsWith('.kano-recipe.json')),
    async handle(payload, api) {
      if (payload.files.length !== 1) throw new Error('请一次拖入一个工作流文件')
      return {
        title: 'ComfyUI 工作流预览',
        maximizable: true,
        component: WorkflowPreview,
        props: {
          api,
          workflow: await readWorkflowFile(payload.files[0]),
          initialAppId: payload.app?.pluginId === 'comfyui' ? payload.app.id : undefined
        }
      }
    }
  }))
})

export default comfyuiPlugin
