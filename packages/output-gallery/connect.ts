import { computed, defineComponent, h, type Component, type PropType } from 'vue'
import type {
  AppInstance,
  AppPluginApi,
  GallerySource,
  GallerySourceProvider,
  PluginApi,
  PluginSubscriptionToken
} from '@syncshio/kano-plugin-sdk'
export type {
  GalleryDetails,
  GalleryLora,
  GalleryRoot,
  GallerySource,
  GallerySourceProvider,
  OutputGalleryService,
  RegisteredGalleryInstance
} from '@syncshio/kano-plugin-sdk'
export { OutputGallery, connectOutputGallery } from '@syncshio/kano-plugin-sdk'

export function createGalleryAppConnector(
  page: Component,
  registerProvider: (provider: GallerySourceProvider) => PluginSubscriptionToken,
  notifyProvidersChanged: () => void
) {
  return function connectApp(
    api: PluginApi,
    sourceFor: (getApp: () => AppInstance, api: PluginApi) => GallerySource
  ): PluginSubscriptionToken {
    const contributions: PluginSubscriptionToken[] = []
    const component = defineComponent({
      props: {
        app: { type: Object as PropType<AppInstance>, required: true },
        api: { type: Object as PropType<AppPluginApi>, required: true }
      },
      setup(props) {
        const source = computed(() => sourceFor(() => props.app, props.api))
        return () => h(page, { key: props.app.id, source: source.value, instanceId: props.app.id })
      }
    })
    const label = '输出图库'
    const icon = 'i-lucide-image'
    contributions.push(
      api.contribute.tab({ id: 'outputs', label, icon, order: 46, component, keepAlive: true })
    )
    contributions.push(
      api.contribute.action({
        id: 'output',
        label,
        icon,
        order: 3,
        kind: 'tab',
        target: 'outputs'
      })
    )
    if (typeof api.apps?.list === 'function') {
      const pluginId = api.meta?.getPluginId?.() ?? 'app'
      contributions.push(
        registerProvider({
          pluginId,
          list: () =>
            api.apps.list().map((app) => ({
              appId: app.id,
              appName: app.name,
              pluginId: app.pluginId,
              source: sourceFor(
                () => api.apps.list().find((item) => item.id === app.id) ?? app,
                api
              )
            }))
        })
      )
      if (api.appLifecycle?.on) {
        contributions.push(api.appLifecycle.on('app:registered', notifyProvidersChanged))
        contributions.push(api.appLifecycle.on('app:unregistered', notifyProvidersChanged))
        contributions.push(api.appLifecycle.on('app:params-changed', notifyProvidersChanged))
      }
    }
    return {
      id: `gallery-connection:${api.meta?.getPluginId?.() ?? 'app'}`,
      dispose() {
        for (const contribution of contributions) contribution.dispose()
        contributions.length = 0
      }
    }
  }
}
