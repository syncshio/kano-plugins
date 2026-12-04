import { reactive, ref, shallowReactive, shallowRef, type Ref, type ShallowRef } from 'vue'
import type {
  AcceleratorAppContext,
  AcceleratorAppProvider,
  AcceleratorId,
  AcceleratorOpenRequest,
  PluginApi,
  PluginSubscriptionToken
} from '@syncshio/kano-plugin-sdk'
import type { AcceleratorInstallPlan } from './catalog'
import { resolveAcceleratorId } from './catalog'
import {
  DEFAULT_WHEEL_REPO_URL,
  parseWheelsManifest,
  resolveManifestUrl,
  type KanoWheelsManifest
} from './manifest'

export interface AcceleratorsController {
  api: PluginApi
  visible: Ref<boolean>
  activeApp: ShallowRef<AcceleratorAppContext | null>
  focusId: Ref<AcceleratorId | null>
  wheelRepoUrl: Ref<string>
  githubMirrorPrefix: Ref<string>
  manifest: ShallowRef<KanoWheelsManifest | null>
  manifestLoading: Ref<boolean>
  manifestNote: Ref<string>
  isInstalling: Ref<boolean>
  installingTitle: Ref<string>
  recentLogs: string[]
  resolvePackage(pkg?: string | null): AcceleratorId | null
  registerAppProvider(provider: AcceleratorAppProvider): PluginSubscriptionToken
  onInstalledForApp(appId: string, listener: () => void): () => void
  open(request: AcceleratorOpenRequest): Promise<boolean>
  refreshManifest(force?: boolean): Promise<void>
  updateMirrorPrefix(prefix: string): Promise<void>
  runPlan(plan: AcceleratorInstallPlan, onDone?: () => Promise<void> | void): Promise<boolean>
}

function isMissingPackageUninstallError(error: unknown): boolean {
  const text = (error instanceof Error ? error.message : String(error)).toLowerCase()
  return /not installed|no packages to uninstall|not found|未安装|不存在/.test(text)
}

export function createAcceleratorsController(api: PluginApi): AcceleratorsController {
  const providers = shallowReactive<AcceleratorAppProvider[]>([])
  const installedListeners = new Map<string, Set<() => void>>()

  const visible = ref(false)
  const activeApp = shallowRef<AcceleratorAppContext | null>(null)
  const focusId = ref<AcceleratorId | null>(null)
  const pendingOnInstalled = shallowRef<(() => void | Promise<void>) | null>(null)

  const wheelRepoUrl = ref(DEFAULT_WHEEL_REPO_URL)
  const githubMirrorPrefix = ref('')

  const manifest = shallowRef<KanoWheelsManifest | null>(null)
  const manifestLoading = ref(false)
  const manifestNote = ref('')
  let cachedManifestKey = ''

  const isInstalling = ref(false)
  const installingTitle = ref('')
  const recentLogs = reactive<string[]>([])

  let disposed = false
  api.onDispose(() => {
    disposed = true
    visible.value = false
    installedListeners.clear()
  })

  function applySettings(values: Record<string, unknown>) {
    if (typeof values.wheelRepoUrl === 'string') {
      wheelRepoUrl.value = values.wheelRepoUrl.trim() || DEFAULT_WHEEL_REPO_URL
    }
    if (typeof values.githubMirrorPrefix === 'string') {
      githubMirrorPrefix.value = values.githubMirrorPrefix.trim()
    }
  }

  void api.settings
    .getAll()
    .then((all) => {
      if (!disposed) applySettings(all)
    })
    .catch(() => {})

  api.settings.onChange((all) => {
    if (!disposed) applySettings(all)
  })

  async function updateMirrorPrefix(prefix: string): Promise<void> {
    const trimmed = prefix.trim()
    githubMirrorPrefix.value = trimmed
    await api.settings.set('githubMirrorPrefix', trimmed).catch(() => {})
  }

  async function refreshManifest(force = false): Promise<void> {
    const url = resolveManifestUrl(wheelRepoUrl.value, githubMirrorPrefix.value)
    if (!force && manifest.value && cachedManifestKey === url) {
      return
    }
    manifestLoading.value = true
    manifestNote.value = ''
    try {
      const response = await api.http.get(url, { timeout: 10 })
      if (disposed) return
      if (response.status_code === 404) {
        manifest.value = null
        cachedManifestKey = ''
        manifestNote.value =
          '预编译轮子仓库尚未发布首个 Release 清单，当前仅启用 PyPI / PyTorch 官方源包。'
        return
      }
      if (response.status_code < 200 || response.status_code >= 300) {
        throw new Error(`HTTP ${response.status_code}`)
      }
      const parsed = parseWheelsManifest(JSON.parse(response.body))
      if (!parsed) {
        throw new Error('manifest.json 格式无效')
      }
      manifest.value = parsed
      cachedManifestKey = url
      manifestNote.value = ''
    } catch {
      if (disposed) return
      // Keep previously cached manifest if available; surface a lightweight note instead of blocking PyPI items.
      if (!manifest.value) {
        manifestNote.value =
          '暂未读取到远端预编译轮子清单（可切换 GitHub 镜像加速重试），官方源组件仍可正常安装。'
      }
    } finally {
      if (!disposed) manifestLoading.value = false
    }
  }

  function registerAppProvider(provider: AcceleratorAppProvider): PluginSubscriptionToken {
    providers.push(provider)
    return {
      id: `accel-provider:${provider.pluginId}:${Date.now()}`,
      dispose() {
        const idx = providers.indexOf(provider)
        if (idx >= 0) providers.splice(idx, 1)
      }
    }
  }

  function onInstalledForApp(appId: string, listener: () => void): () => void {
    let set = installedListeners.get(appId)
    if (!set) {
      set = new Set()
      installedListeners.set(appId, set)
    }
    set.add(listener)
    return () => {
      set?.delete(listener)
      if (set && set.size === 0) installedListeners.delete(appId)
    }
  }

  function notifyAppInstalled(appId: string) {
    const set = installedListeners.get(appId)
    if (!set) return
    for (const fn of set) {
      try {
        fn()
      } catch {
        // Isolate listener error
      }
    }
  }

  async function resolveContext(
    request: AcceleratorOpenRequest
  ): Promise<AcceleratorAppContext | null> {
    let fromProvider: AcceleratorAppContext | undefined
    if (request.appId) {
      for (const provider of providers) {
        try {
          fromProvider = provider.resolveApp(request.appId)
          if (fromProvider) break
        } catch {
          // Ignore disposed provider
        }
      }
    }

    const fromHost = request.appId
      ? await api.python.getAppEnvironment(request.appId).catch(() => null)
      : null

    const appId = request.appId || fromProvider?.appId || fromHost?.appId || ''
    const appName = request.appName || fromProvider?.appName || fromHost?.appName || ''
    const appPath = request.appPath || fromProvider?.appPath || fromHost?.appPath || ''
    const pythonPath =
      request.pythonPath?.trim() ||
      fromProvider?.pythonPath?.trim() ||
      fromHost?.pythonPath?.trim() ||
      ''
    const packageIndexUrl =
      request.packageIndexUrl ?? fromProvider?.packageIndexUrl ?? fromHost?.packageIndexUrl

    if (!pythonPath && !appId) return null
    return {
      appId,
      appName,
      appPath,
      pythonPath,
      packageIndexUrl,
      integrations: fromProvider?.integrations
    }
  }

  async function open(request: AcceleratorOpenRequest): Promise<boolean> {
    const resolved = await resolveContext(request)
    if (!resolved) {
      api.ui.toast.warning('未找到目标应用的 Python 环境配置')
      return false
    }
    activeApp.value = resolved
    focusId.value = resolveAcceleratorId(request.focusId)
    pendingOnInstalled.value = request.onInstalled ?? null
    visible.value = true
    void refreshManifest(false)
    return true
  }

  async function runPlan(
    plan: AcceleratorInstallPlan,
    onDone?: () => Promise<void> | void
  ): Promise<boolean> {
    if (isInstalling.value) return false
    const target = activeApp.value
    if (!target?.pythonPath) {
      api.ui.toast.warning('请先在应用的「Python 与依赖」中选择并保存 Python 解释器')
      return false
    }

    isInstalling.value = true
    installingTitle.value = plan.title
    recentLogs.splice(0, recentLogs.length)

    try {
      await api.tasks.run(
        {
          title: plan.title,
          subtitle: target.appName || undefined,
          icon: 'i-lucide-zap',
          cancellable: true
        },
        async (task, signal) => {
          for (const pkg of plan.uninstallFirst ?? []) {
            signal.throwIfAborted()
            const msg = `正在移除互斥包 ${pkg}…`
            recentLogs.push(msg)
            task.update({ detail: msg })
            try {
              await api.python.uninstallPackage(target.pythonPath, pkg)
              recentLogs.push(`已移除 ${pkg}`)
            } catch (error) {
              if (!isMissingPackageUninstallError(error)) throw error
              recentLogs.push(`${pkg} 未安装，跳过卸载`)
            }
          }

          for (let i = 0; i < plan.steps.length; i++) {
            signal.throwIfAborted()
            const step = plan.steps[i]
            const stepLabel =
              plan.steps.length > 1 ? `[${i + 1}/${plan.steps.length}] ${step.title}` : step.title
            recentLogs.push(stepLabel)
            task.update({ detail: stepLabel })

            await api.python.installWithArgs({
              pythonPath: target.pythonPath,
              arguments: step.args,
              signal,
              onProgress(event) {
                if (event.message) {
                  recentLogs.push(event.message)
                  if (recentLogs.length > 300) recentLogs.splice(0, recentLogs.length - 300)
                }
                task.update({
                  detail: event.message || stepLabel,
                  progress: event.progress
                })
              }
            })
          }
        }
      )

      if (!visible.value) {
        api.ui.toast.success(plan.successMessage)
      }
      if (target.appId) notifyAppInstalled(target.appId)
      await pendingOnInstalled.value?.()
      await onDone?.()
      return true
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      if (!/abort|中止|cancel/i.test(msg)) {
        api.ui.toast.exception('安装失败', error, '加速组件安装失败')
      }
      return false
    } finally {
      isInstalling.value = false
      installingTitle.value = ''
    }
  }

  return {
    api,
    visible,
    activeApp,
    focusId,
    wheelRepoUrl,
    githubMirrorPrefix,
    manifest,
    manifestLoading,
    manifestNote,
    isInstalling,
    installingTitle,
    recentLogs,
    resolvePackage: resolveAcceleratorId,
    registerAppProvider,
    onInstalledForApp,
    open,
    refreshManifest,
    updateMirrorPrefix,
    runPlan
  }
}
