import './style.css'
import { definePlugin, LlmEndpoints } from '@syncshio/kano-plugin-sdk'
import { listInferenceEndpoints } from './endpoints'
import { firstApiKey } from './chat-api'
import { launchProvider } from './launch'
import { versionProvider } from './version'
import ChatbotPage from './ChatbotPage.vue'

export default definePlugin({
  app: {
    tabs: [
      {
        id: 'chatbot',
        label: '聊天',
        icon: 'i-lucide-message-square',
        order: 15,
        component: ChatbotPage
      }
    ],
    icon: 'i-lucide-message-square',
    color: '#64748b',
    identifiers: [
      { type: 'file', pattern: 'llama-server.exe', weight: 30 },
      { type: 'file', pattern: 'llama-server', weight: 30 },
      { type: 'file', pattern: 'bin/llama-server.exe', weight: 30 },
      { type: 'file', pattern: 'bin/llama-server', weight: 30 }
    ],
    launchProvider,
    versionProvider,
    webview: {
      urlTemplate: 'http://127.0.0.1:{port}',
      defaultPort: 8080,
      portParamId: 'port',
      autoOpen: false
    },
    actions: [
      {
        id: 'chatbot',
        label: '聊天',
        icon: 'i-lucide-message-square',
        kind: 'tab',
        target: 'chatbot',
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
    ],
    modelProvider: {
      launchModel: { pathParam: 'model', params: { modelSource: 'local' } },
      categories: [
        {
          id: 'gguf',
          marketTypes: ['llm'],
          label: 'GGUF 模型',
          icon: 'i-lucide-box',
          paths: ['models'],
          extensions: ['.gguf']
        }
      ]
    }
  },
  activate(api) {
    api.services.provide(LlmEndpoints, {
      providerId: api.meta.getPluginId(),
      list: () => listInferenceEndpoints(api.apps.list()),
      getApiKey: (id) => firstApiKey(api.apps.getParams(id).apiKey)
    })
  }
})
