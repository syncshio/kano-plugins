import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type {
  GitMirrorResolution,
  GitMirrorResolveContext,
  GitMirrorStatusSummary,
  PluginApi
} from '@syncshio/kano-plugin-sdk'
import { OFFICIAL_REPO_MIRRORS } from './catalog'
import {
  buildMirrorStatusSummary,
  DEFAULT_GIT_MIRROR_CONFIG,
  resolveGitUrlWithConfig,
  resolveRawUrlWithConfig,
  sanitizeStoredCustomRules,
  sanitizeStoredDisabledOfficialIds,
  validateCustomMirrorRule,
  validateMirrorPrefix,
  type CustomMirrorRule,
  type GitMirrorConfig
} from './resolver'

const STORAGE_CUSTOM_RULES = 'customRepoMirrors'
const STORAGE_DISABLED_OFFICIAL = 'disabledOfficialIds'

export interface MirrorProbeState {
  testing: boolean
  ok?: boolean
  latencyMs?: number
  error?: string
}

export interface GitMirrorController {
  api: PluginApi
  visible: Ref<boolean>
  enabled: Ref<boolean>
  useOfficialCatalog: Ref<boolean>
  fallbackToOrigin: Ref<boolean>
  githubMirrorPrefix: Ref<string>
  rawMirrorPrefix: Ref<string>
  disabledOfficialIds: Ref<string[]>
  customRules: Ref<CustomMirrorRule[]>
  config: ComputedRef<GitMirrorConfig>
  status: ComputedRef<GitMirrorStatusSummary>
  openSettings(): void
  setEnabled(value: boolean): Promise<void>
  setUseOfficialCatalog(value: boolean): Promise<void>
  setFallbackToOrigin(value: boolean): Promise<void>
  savePrefixes(githubPrefix: string, rawPrefix: string): Promise<string | null>
  toggleOfficialMirror(id: string, enabled: boolean): Promise<void>
  addCustomRule(input: { label?: string; source: string; mirror: string }): Promise<string | null>
  toggleCustomRule(id: string, enabled: boolean): Promise<void>
  removeCustomRule(id: string): Promise<void>
  probeMirror(url: string, kind?: 'repo' | 'prefix'): Promise<MirrorProbeState>
  resolveGitUrl(url: string, context?: GitMirrorResolveContext): Promise<GitMirrorResolution | null>
  resolveRawUrl(url: string, context?: GitMirrorResolveContext): Promise<GitMirrorResolution | null>
  getStatus(): GitMirrorStatusSummary
}

function buildProbeUrl(rawUrl: string, kind: 'repo' | 'prefix' = 'repo'): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '')
  if (kind === 'prefix') {
    try {
      const parsed = new URL(trimmed)
      const lower = trimmed.toLowerCase()
      if (
        lower.endsWith('/https://github.com') ||
        lower.endsWith('/http://github.com') ||
        lower.endsWith('/github.com') ||
        lower.endsWith('/https://raw.githubusercontent.com') ||
        lower.endsWith('/http://raw.githubusercontent.com') ||
        lower.endsWith('/raw.githubusercontent.com')
      ) {
        return parsed.origin
      }
      return trimmed
    } catch {
      return trimmed
    }
  }
  if (/\.git$/i.test(trimmed)) {
    return `${trimmed}/info/refs?service=git-upload-pack`
  }
  try {
    const parsed = new URL(trimmed)
    const segments = parsed.pathname.split('/').filter(Boolean)
    if (segments.length >= 2) {
      return `${trimmed}.git/info/refs?service=git-upload-pack`
    }
  } catch {
    return trimmed
  }
  return trimmed
}

function isGitUploadPackAdvertisement(
  headers: Record<string, string> | undefined,
  body: string
): boolean {
  const contentType = Object.entries(headers ?? {}).find(
    ([key]) => key.toLowerCase() === 'content-type'
  )?.[1]
  if (contentType && contentType.toLowerCase().includes('x-git-upload-pack-advertisement')) {
    return true
  }
  const head = body.slice(0, 256).trimStart().toLowerCase()
  if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
    return false
  }
  return body.includes('service=git-upload-pack') || /^[0-9a-f]{4}[#\w]/i.test(body)
}

export function createGitMirrorController(api: PluginApi): GitMirrorController {
  const visible = ref(false)
  const enabled = ref(DEFAULT_GIT_MIRROR_CONFIG.enabled)
  const useOfficialCatalog = ref(DEFAULT_GIT_MIRROR_CONFIG.useOfficialCatalog)
  const fallbackToOrigin = ref(DEFAULT_GIT_MIRROR_CONFIG.fallbackToOrigin)
  const githubMirrorPrefix = ref(DEFAULT_GIT_MIRROR_CONFIG.githubMirrorPrefix)
  const rawMirrorPrefix = ref(DEFAULT_GIT_MIRROR_CONFIG.rawMirrorPrefix)
  const disabledOfficialIds = ref<string[]>([])
  const customRules = ref<CustomMirrorRule[]>([])

  let disposed = false
  api.onDispose(() => {
    disposed = true
    visible.value = false
  })

  function applySettings(values: Record<string, unknown>) {
    if (typeof values.enabled === 'boolean') enabled.value = values.enabled
    if (typeof values.useOfficialCatalog === 'boolean') {
      useOfficialCatalog.value = values.useOfficialCatalog
    }
    if (typeof values.fallbackToOrigin === 'boolean') {
      fallbackToOrigin.value = values.fallbackToOrigin
    }
    if (typeof values.githubMirrorPrefix === 'string') {
      githubMirrorPrefix.value = values.githubMirrorPrefix.trim()
    }
    if (typeof values.rawMirrorPrefix === 'string') {
      rawMirrorPrefix.value = values.rawMirrorPrefix.trim()
    }
  }

  const ready = Promise.all([
    api.settings
      .getAll()
      .then((all) => {
        if (!disposed) applySettings(all)
      })
      .catch(() => {}),
    api.storage
      .get<unknown>(STORAGE_CUSTOM_RULES)
      .then((stored) => {
        if (!disposed) customRules.value = sanitizeStoredCustomRules(stored)
      })
      .catch(() => {}),
    api.storage
      .get<unknown>(STORAGE_DISABLED_OFFICIAL)
      .then((stored) => {
        if (!disposed) disabledOfficialIds.value = sanitizeStoredDisabledOfficialIds(stored)
      })
      .catch(() => {})
  ]).then(() => undefined)

  api.settings.onChange((all) => {
    if (!disposed) applySettings(all)
  })

  const config = computed<GitMirrorConfig>(() => ({
    enabled: enabled.value,
    useOfficialCatalog: useOfficialCatalog.value,
    fallbackToOrigin: fallbackToOrigin.value,
    githubMirrorPrefix: githubMirrorPrefix.value,
    rawMirrorPrefix: rawMirrorPrefix.value,
    disabledOfficialIds: disabledOfficialIds.value,
    customRules: customRules.value
  }))

  const status = computed<GitMirrorStatusSummary>(() =>
    buildMirrorStatusSummary(config.value, OFFICIAL_REPO_MIRRORS)
  )

  function openSettings() {
    visible.value = true
  }

  async function setEnabled(value: boolean) {
    await ready
    const previous = enabled.value
    enabled.value = value
    try {
      await api.settings.set('enabled', value)
    } catch (error) {
      enabled.value = previous
      api.ui.toast.exception('保存失败', error, '无法更新 Git 镜像开关')
    }
  }

  async function setUseOfficialCatalog(value: boolean) {
    await ready
    const previous = useOfficialCatalog.value
    useOfficialCatalog.value = value
    try {
      await api.settings.set('useOfficialCatalog', value)
    } catch (error) {
      useOfficialCatalog.value = previous
      api.ui.toast.exception('保存失败', error, '无法更新官方镜像目录开关')
    }
  }

  async function setFallbackToOrigin(value: boolean) {
    await ready
    const previous = fallbackToOrigin.value
    fallbackToOrigin.value = value
    try {
      await api.settings.set('fallbackToOrigin', value)
    } catch (error) {
      fallbackToOrigin.value = previous
      api.ui.toast.exception('保存失败', error, '无法更新自动回退设置')
    }
  }

  async function savePrefixes(githubPrefix: string, rawPrefix: string): Promise<string | null> {
    const cleanGithub = githubPrefix.trim()
    const cleanRaw = rawPrefix.trim()
    const githubError = validateMirrorPrefix(cleanGithub, 'GitHub 仓库加速前缀')
    if (githubError) return githubError
    const rawError = validateMirrorPrefix(cleanRaw, 'Raw 文件加速前缀')
    if (rawError) return rawError

    await ready
    try {
      if (cleanGithub !== githubMirrorPrefix.value) {
        await api.settings.set('githubMirrorPrefix', cleanGithub)
        githubMirrorPrefix.value = cleanGithub
      }
      if (cleanRaw !== rawMirrorPrefix.value) {
        await api.settings.set('rawMirrorPrefix', cleanRaw)
        rawMirrorPrefix.value = cleanRaw
      }
      return null
    } catch (error) {
      const latest = await api.settings.getAll().catch(() => null)
      if (latest && !disposed) applySettings(latest)
      throw error
    }
  }

  async function toggleOfficialMirror(id: string, isEnabled: boolean) {
    await ready
    const previous = disabledOfficialIds.value
    const next = new Set(previous)
    if (isEnabled) next.delete(id)
    else next.add(id)
    disabledOfficialIds.value = [...next]
    try {
      await api.storage.set(STORAGE_DISABLED_OFFICIAL, disabledOfficialIds.value)
    } catch (error) {
      disabledOfficialIds.value = previous
      api.ui.toast.exception('保存失败', error, '无法更新镜像项状态')
    }
  }

  async function addCustomRule(input: {
    label?: string
    source: string
    mirror: string
  }): Promise<string | null> {
    const error = validateCustomMirrorRule(input)
    if (error) return error
    await ready
    const previous = customRules.value
    const nextRule: CustomMirrorRule = {
      id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: input.label?.trim() || undefined,
      source: input.source.trim(),
      mirror: input.mirror.trim(),
      enabled: true
    }
    customRules.value = [...previous, nextRule]
    try {
      await api.storage.set(STORAGE_CUSTOM_RULES, customRules.value)
      return null
    } catch (err) {
      customRules.value = previous
      return err instanceof Error ? err.message : String(err)
    }
  }

  async function toggleCustomRule(id: string, isEnabled: boolean) {
    await ready
    const previous = customRules.value
    customRules.value = previous.map((rule) =>
      rule.id === id ? { ...rule, enabled: isEnabled } : rule
    )
    try {
      await api.storage.set(STORAGE_CUSTOM_RULES, customRules.value)
    } catch (error) {
      customRules.value = previous
      api.ui.toast.exception('保存失败', error, '无法更新自定义规则')
    }
  }

  async function removeCustomRule(id: string) {
    await ready
    const previous = customRules.value
    customRules.value = previous.filter((rule) => rule.id !== id)
    try {
      await api.storage.set(STORAGE_CUSTOM_RULES, customRules.value)
    } catch (error) {
      customRules.value = previous
      api.ui.toast.exception('删除失败', error, '无法删除自定义规则')
    }
  }

  async function probeMirror(
    url: string,
    kind: 'repo' | 'prefix' = 'repo'
  ): Promise<MirrorProbeState> {
    const target = buildProbeUrl(url, kind)
    const start = Date.now()
    try {
      const response = await api.http.get(target, { timeout: 8 })
      const latencyMs = Math.max(1, Date.now() - start)
      if (response.status_code >= 200 && response.status_code < 400) {
        if (
          kind === 'repo' &&
          target.includes('/info/refs?service=git-upload-pack') &&
          !isGitUploadPackAdvertisement(response.headers, response.body)
        ) {
          return {
            testing: false,
            ok: false,
            error: '返回了非 Git 响应（仓库不存在或需要登录）'
          }
        }
        return { testing: false, ok: true, latencyMs }
      }
      return { testing: false, ok: false, error: `HTTP ${response.status_code}` }
    } catch (error) {
      return {
        testing: false,
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }

  async function resolveGitUrl(url: string): Promise<GitMirrorResolution | null> {
    await ready
    return resolveGitUrlWithConfig(url, config.value, OFFICIAL_REPO_MIRRORS)
  }

  async function resolveRawUrl(url: string): Promise<GitMirrorResolution | null> {
    await ready
    return resolveRawUrlWithConfig(url, config.value)
  }

  function getStatus(): GitMirrorStatusSummary {
    return status.value
  }

  return {
    api,
    visible,
    enabled,
    useOfficialCatalog,
    fallbackToOrigin,
    githubMirrorPrefix,
    rawMirrorPrefix,
    disabledOfficialIds,
    customRules,
    config,
    status,
    openSettings,
    setEnabled,
    setUseOfficialCatalog,
    setFallbackToOrigin,
    savePrefixes,
    toggleOfficialMirror,
    addCustomRule,
    toggleCustomRule,
    removeCustomRule,
    probeMirror,
    resolveGitUrl,
    resolveRawUrl,
    getStatus
  }
}
