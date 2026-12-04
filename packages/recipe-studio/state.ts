import { computed, ref, shallowReactive, type ComputedRef, type Ref } from 'vue'
import type {
  PluginApi,
  PluginSubscriptionToken,
  RecipeStudioAppProvider,
  RecipeStudioAppTarget,
  RecipeStudioOpenRequest
} from '@syncshio/kano-plugin-sdk'

export interface RecipeStudioController {
  api: PluginApi
  visible: Ref<boolean>
  initialAppId: Ref<string | undefined>
  registeredTargets: ComputedRef<RecipeStudioAppTarget[]>
  hasAppTarget(appId: string): boolean
  registerAppProvider(provider: RecipeStudioAppProvider): PluginSubscriptionToken
  open(request?: RecipeStudioOpenRequest): Promise<boolean>
  close(): void
}

export function createRecipeStudioController(api: PluginApi): RecipeStudioController {
  const providers = shallowReactive<RecipeStudioAppProvider[]>([])
  const revision = ref(0)
  const visible = ref(false)
  const initialAppId = ref<string | undefined>(undefined)
  let nextToken = 0

  api.onDispose(() => {
    visible.value = false
    providers.splice(0, providers.length)
  })

  const registeredTargets = computed<RecipeStudioAppTarget[]>(() => {
    void revision.value
    const out: RecipeStudioAppTarget[] = []
    const seen = new Set<string>()
    for (const provider of providers) {
      try {
        for (const item of provider.listApps()) {
          if (!item?.appId || seen.has(item.appId)) continue
          seen.add(item.appId)
          out.push(item)
        }
      } catch {
        // Ignore broken provider during enumeration.
      }
    }
    return out
  })

  function hasAppTarget(appId: string): boolean {
    if (!appId) return false
    return registeredTargets.value.some((item) => item.appId === appId)
  }

  function registerAppProvider(provider: RecipeStudioAppProvider): PluginSubscriptionToken {
    providers.push(provider)
    revision.value++
    const id = `recipe-studio-provider:${provider.pluginId}:${++nextToken}`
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

  async function open(request?: RecipeStudioOpenRequest): Promise<boolean> {
    initialAppId.value = request?.appId
    visible.value = true
    return true
  }

  function close(): void {
    visible.value = false
  }

  return {
    api,
    visible,
    initialAppId,
    registeredTargets,
    hasAppTarget,
    registerAppProvider,
    open,
    close
  }
}
