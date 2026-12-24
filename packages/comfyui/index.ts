import './style.css'
import {
  connectOutputGallery,
  connectPythonAccelerators,
  connectRecipeStudio,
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
import { createPortableGitLaunchParticipant } from './portable-git'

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
    connectRecipeStudio(api, {
      pluginId: 'comfyui',
      listApps: () =>
        api.apps.list().map((instance) => {
          const rawPython = instance.pythonPath || instance.params?.pythonPath
          const rawBase = instance.params?.baseDirectory
          return {
            appId: instance.id,
            appName: instance.name,
            pluginId: 'comfyui',
            appPath: instance.path,
            baseDirectory:
              typeof rawBase === 'string' && rawBase.trim() ? rawBase.trim() : instance.path,
            pythonPath: typeof rawPython === 'string' ? rawPython : '',
            extensionDirectory: 'custom_nodes',
            extensionLabel: '自定义节点',
            defaultRemoteUrl: 'https://github.com/comfyanonymous/ComfyUI.git',
            defaultTags: ['ComfyUI', '整合包'],
            icon: 'i-lucide-workflow',
            color: '#4A6CF7',
            modelDirectories: (modelProvider.categories ?? []).map((cat) => ({
              label: `${cat.id}（${cat.label}）`,
              value: cat.paths[0]?.replace(/^models[\\/]/, '') || cat.id
            })),
            exportParams: instance.params
          }
        })
    })
    connectPythonAccelerators(api, {
      pluginId: 'comfyui',
      resolveApp(appId) {
        const instance = api.apps.list().find((item) => item.id === appId)
        if (!instance) return undefined
        const rawPython = instance.pythonPath || instance.params?.pythonPath
        const pythonPath = typeof rawPython === 'string' ? rawPython : ''
        return {
          appId: instance.id,
          appName: instance.name,
          appPath: instance.path,
          pythonPath,
          packageIndexUrl: instance.pythonPackageIndex || undefined,
          integrations: [
            {
              id: 'sageattention',
              label: '在启动配置中启用',
              isEnabled: () => api.apps.getParams(instance.id).attention === 'sage',
              enable: async () => {
                await api.apps.setParam(instance.id, 'attention', 'sage')
                api.ui.toast.success(
                  instance.status === 'running'
                    ? '已切换为 SageAttention，重启 ComfyUI 后生效'
                    : '已在启动配置中启用 SageAttention'
                )
              }
            },
            {
              id: 'flash-attn',
              label: '在启动配置中启用',
              isEnabled: () => api.apps.getParams(instance.id).attention === 'flash',
              enable: async () => {
                await api.apps.setParam(instance.id, 'attention', 'flash')
                api.ui.toast.success(
                  instance.status === 'running'
                    ? '已切换为 FlashAttention，重启 ComfyUI 后生效'
                    : '已在启动配置中启用 FlashAttention'
                )
              }
            },
            {
              id: 'triton',
              label: '在启动配置中启用',
              isEnabled: () => api.apps.getParams(instance.id).tritonBackend === 'enabled',
              enable: async () => {
                await api.apps.setParam(instance.id, 'tritonBackend', 'enabled')
                api.ui.toast.success(
                  instance.status === 'running'
                    ? '已启用 Triton 后端，重启 ComfyUI 后生效'
                    : '已在启动配置中启用 Triton 后端'
                )
              }
            }
          ]
        }
      }
    })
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
    createPortableGitLaunchParticipant('comfyui'),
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
