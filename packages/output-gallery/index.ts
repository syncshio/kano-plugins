import './style.css'
import { defineComponent, h, ref, shallowReactive, shallowRef, type PropType } from 'vue'
import {
  definePlugin,
  OutputGallery,
  type GalleryOpenTarget,
  type PluginSubscriptionToken
} from '@syncshio/kano-plugin-sdk'
import OutputGalleryView from './OutputGallery.vue'
import GlobalGalleryPage from './GlobalGalleryPage.vue'
import RecentCreationsSection from './RecentCreationsSection.vue'
import {
  createGalleryAppConnector,
  type GallerySource,
  type GallerySourceProvider
} from './connect'
import type { GalleryRevealRequest } from './output-gallery'

const PLUGIN_GALLERY_REVEAL_EVENT = 'output-gallery:reveal'
const SHOW_RECENT_SETTING_KEY = 'showRecentOnHome'

export default definePlugin({
  activate(api) {
    const providers = shallowReactive<GallerySourceProvider[]>([])
    const revision = ref(0)
    const revealRequest = shallowRef<GalleryRevealRequest | null>(null)
    const showRecentOnHome = ref<boolean>(typeof api.settings?.get !== 'function')
    let revealSeq = 0
    let settingsRevision = 0
    let disposed = false

    api.onDispose?.(() => {
      disposed = true
    })

    if (typeof api.settings?.onChange === 'function') {
      api.settings.onChange((stored) => {
        settingsRevision++
        if (typeof stored[SHOW_RECENT_SETTING_KEY] === 'boolean') {
          showRecentOnHome.value = stored[SHOW_RECENT_SETTING_KEY]
        }
      })
    }

    if (typeof api.settings?.get === 'function') {
      const initialRevision = settingsRevision
      void api.settings
        .get<boolean>(SHOW_RECENT_SETTING_KEY)
        .then((value) => {
          if (!disposed && initialRevision === settingsRevision) {
            showRecentOnHome.value = typeof value === 'boolean' ? value : true
          }
        })
        .catch(() => {
          if (!disposed && initialRevision === settingsRevision) {
            showRecentOnHome.value = true
          }
        })
    }

    function queueReveal(payload: unknown) {
      if (!payload || typeof payload !== 'object') return
      const raw = payload as { path?: unknown; appId?: unknown; rootPath?: unknown }
      if (typeof raw.path !== 'string' || !raw.path.trim()) return
      revealRequest.value = {
        seq: ++revealSeq,
        path: raw.path.trim(),
        appId: typeof raw.appId === 'string' && raw.appId.trim() ? raw.appId.trim() : undefined,
        rootPath:
          typeof raw.rootPath === 'string' && raw.rootPath.trim() ? raw.rootPath.trim() : undefined
      }
    }

    function consumeReveal(seq: number) {
      if (revealRequest.value?.seq === seq) {
        revealRequest.value = null
      }
    }

    function resolvePluginIdForApp(appId: string, explicitPluginId?: string): string | undefined {
      if (explicitPluginId?.trim()) return explicitPluginId.trim()
      for (const provider of providers) {
        try {
          const found = provider.list().find((item) => item.appId === appId)
          if (found?.pluginId) return found.pluginId
        } catch {
          /* Skip disposed provider cleanly. */
        }
      }
      return undefined
    }

    async function openFile(target: GalleryOpenTarget): Promise<void> {
      const path = target.path?.trim()
      if (!path) return
      const appId = target.appId?.trim() || undefined
      const rootPath = target.rootPath?.trim() || undefined

      if (appId && typeof api.apps?.openTab === 'function') {
        const pluginId = resolvePluginIdForApp(appId, target.pluginId)
        const tabId = pluginId ? `${pluginId}:outputs` : 'outputs'
        revealRequest.value = { seq: ++revealSeq, path, appId, rootPath }
        try {
          await api.apps.openTab(appId, tabId)
          return
        } catch {
          // Fall back to global library page if the app tab is unavailable.
        }
      }

      revealRequest.value = { seq: ++revealSeq, path, rootPath }
      if (typeof api.ui?.openPage === 'function') {
        await api.ui.openPage('library')
      }
    }

    api.events?.on?.(PLUGIN_GALLERY_REVEAL_EVENT, queueReveal)

    const page = defineComponent({
      props: {
        instanceId: { type: String, required: true },
        source: { type: Object as PropType<GallerySource>, required: true }
      },
      setup: (props) => () =>
        h(OutputGalleryView, {
          ...props,
          api,
          revealRequest: revealRequest.value,
          onConsumeReveal: consumeReveal
        })
    })

    function registerProvider(provider: GallerySourceProvider): PluginSubscriptionToken {
      providers.push(provider)
      revision.value++
      const id = `gallery-provider:${provider.pluginId}:${revision.value}`
      return {
        id,
        dispose() {
          const idx = providers.indexOf(provider)
          if (idx >= 0) {
            providers.splice(idx, 1)
            revision.value++
          }
        }
      }
    }

    function notifyProvidersChanged() {
      revision.value++
    }

    api.services.provide(OutputGallery, {
      page,
      connectApp: createGalleryAppConnector(page, registerProvider, notifyProvidersChanged),
      registerProvider,
      notifyProvidersChanged,
      openFile
    })

    if (typeof api.contribute?.page === 'function') {
      const globalGalleryComponent = () =>
        h(GlobalGalleryPage, {
          api,
          providers,
          revision,
          revealRequest: revealRequest.value,
          onConsumeReveal: consumeReveal
        })
      api.contribute.page({
        id: 'library',
        label: '图库',
        icon: 'i-lucide-images',
        entry: 'sidebar',
        component: globalGalleryComponent
      })
    }

    if (typeof api.contribute?.slot === 'function') {
      const homeRecentComponent = () =>
        h(RecentCreationsSection, {
          api,
          providers,
          revision,
          onOpenFile: openFile
        })
      api.contribute.slot({
        id: 'home-recent-creations',
        slot: 'home:sections',
        order: 10,
        visibleWhen: () => showRecentOnHome.value,
        component: homeRecentComponent
      })
    }
  }
})
