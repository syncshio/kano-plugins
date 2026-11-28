import './style.css'
import LocalModelsPage from './LocalModelsPage.vue'
import { definePlugin } from '@syncshio/kano-plugin-sdk'
import { dshPackageManifest, launchProvider, readyUrlFromLog } from './launch'

export default definePlugin({
  app: {
    tabs: [
      {
        id: 'dsh-local-models',
        label: '模型端点',
        icon: 'i-lucide-network',
        order: 15,
        component: LocalModelsPage
      }
    ],
    icon: 'i-lucide-terminal',
    color: '#64748b',
    identifiers: [{ type: 'file', pattern: dshPackageManifest, weight: 50 }],
    launchProvider,
    versionProvider: { kind: 'npm', packageName: '@deepseek-ai/dsh' },
    webview: {
      urlTemplate: 'http://127.0.0.1:{port}',
      defaultPort: 3080,
      portParamId: 'port',
      autoOpen: false,
      getReadyUrlFromLog: readyUrlFromLog
    },
    actions: [
      {
        id: 'webui',
        label: 'WebUI',
        icon: 'i-lucide-globe',
        kind: 'tab',
        target: 'webview',
        order: 1
      },
      {
        id: 'settings',
        label: '启动参数',
        icon: 'i-lucide-settings',
        kind: 'tab',
        target: 'settings',
        order: 2
      }
    ]
  }
})
