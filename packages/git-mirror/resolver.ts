import type { GitMirrorResolution, GitMirrorStatusSummary } from '@syncshio/kano-plugin-sdk'
import { OFFICIAL_REPO_MIRRORS, type OfficialRepoMirror } from './catalog'

export interface CustomMirrorRule {
  id: string
  label?: string
  source: string
  mirror: string
  enabled: boolean
}

export interface GitMirrorConfig {
  enabled: boolean
  useOfficialCatalog: boolean
  fallbackToOrigin: boolean
  githubMirrorPrefix: string
  rawMirrorPrefix: string
  disabledOfficialIds: readonly string[]
  customRules: readonly CustomMirrorRule[]
}

export const DEFAULT_GIT_MIRROR_CONFIG: GitMirrorConfig = {
  enabled: true,
  useOfficialCatalog: true,
  fallbackToOrigin: true,
  githubMirrorPrefix: '',
  rawMirrorPrefix: '',
  disabledOfficialIds: [],
  customRules: []
}

function parseHttpUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw.trim())
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    return parsed
  } catch {
    return null
  }
}

/**
 * Normalizes an HTTP(S) Git repository URL into a comparable `host/owner/repo` key
 * (lowercase host & path, trailing `/` and `.git` stripped).
 */
export function normalizeGitRepoKey(raw: string): string | null {
  const parsed = parseHttpUrl(raw)
  if (!parsed) return null
  const cleanPath = parsed.pathname
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .toLowerCase()
  const segments = cleanPath.split('/').filter(Boolean)
  if (segments.length < 2) return null
  return `${parsed.host.toLowerCase()}/${segments.join('/')}`
}

/**
 * Determines whether a rule source behaves as a git-insteadOf prefix rule
 * (host-only or explicitly ending with `/`) rather than an exact repository match.
 */
export function isPrefixRuleSource(raw: string): boolean {
  const trimmed = raw.trim()
  if (trimmed.endsWith('/')) return true
  const parsed = parseHttpUrl(trimmed)
  if (!parsed) return false
  const segments = parsed.pathname.split('/').filter(Boolean)
  return segments.length < 2
}

function normalizePrefixForMatch(raw: string): string | null {
  const parsed = parseHttpUrl(raw)
  if (!parsed) return null
  const cleanPath = parsed.pathname.replace(/\/+$/, '')
  return `${parsed.protocol}//${parsed.host.toLowerCase()}${cleanPath}`
}

function orderedPrefixRules(rules: readonly CustomMirrorRule[]): CustomMirrorRule[] {
  // A stable sort preserves configuration order for equally specific rules.
  return rules
    .filter((rule) => rule.enabled && isPrefixRuleSource(rule.source))
    .sort(
      (a, b) =>
        (normalizePrefixForMatch(b.source)?.length ?? 0) -
        (normalizePrefixForMatch(a.source)?.length ?? 0)
    )
}

function matchPrefixRule(
  targetUrl: string,
  sourcePrefix: string,
  mirrorPrefix: string
): string | null {
  const normalizedTarget = parseHttpUrl(targetUrl)
  const normalizedSource = normalizePrefixForMatch(sourcePrefix)
  const cleanMirror = mirrorPrefix.trim().replace(/\/+$/, '')
  if (!normalizedTarget || !normalizedSource || !cleanMirror || !parseHttpUrl(cleanMirror)) {
    return null
  }

  const targetFull = `${normalizedTarget.protocol}//${normalizedTarget.host.toLowerCase()}${normalizedTarget.pathname}${normalizedTarget.search}`
  // Never double-rewrite URLs already pointing at the target mirror prefix.
  if (targetFull.toLowerCase().startsWith(cleanMirror.toLowerCase() + '/')) {
    return null
  }

  const sourceLower = normalizedSource.toLowerCase()
  const targetLower = targetFull.toLowerCase()
  if (targetLower === sourceLower) {
    return cleanMirror
  }
  if (targetLower.startsWith(sourceLower + '/')) {
    const remainder = targetFull.slice(normalizedSource.length)
    return `${cleanMirror}${remainder}`
  }
  return null
}

function isDomainReplacementGithubMirror(mirrorPrefix: string): boolean {
  const parsed = parseHttpUrl(mirrorPrefix)
  if (!parsed || parsed.pathname !== '/') return false
  const host = parsed.hostname.toLowerCase()
  if (host === 'github.com') return false
  // Match domain-replacement hosts like `kkgithub.com`, `bgithub.xyz`, `github.com.cnpmjs.org`,
  // while keeping reverse-proxy subdomains like `github.moeyy.xyz` / `github.tbedu.top` in proxy mode.
  return /^[a-z0-9-]+github\.[a-z0-9-]+$/.test(host) || host.startsWith('github.com.')
}

function isDomainReplacementRawMirror(mirrorPrefix: string): boolean {
  const parsed = parseHttpUrl(mirrorPrefix)
  if (!parsed || parsed.pathname !== '/') return false
  const host = parsed.hostname.toLowerCase()
  if (host === 'raw.githubusercontent.com') return false
  return (
    host.startsWith('raw.') ||
    host.startsWith('raw.githubusercontent.com.') ||
    host.includes('githubusercontents')
  )
}

/**
 * Rewrites a GitHub repository URL using either a reverse-proxy prefix
 * (e.g. `https://ghfast.top`, `https://github.moeyy.xyz`, or `https://ghfast.top/https://github.com`)
 * or a domain-replacement mirror (e.g. `https://kkgithub.com`).
 */
export function rewriteGithubGitUrl(targetUrl: string, mirrorPrefix: string): string | null {
  const mirror = mirrorPrefix.trim().replace(/\/+$/, '')
  if (!mirror || !parseHttpUrl(mirror)) return null

  const parsedTarget = parseHttpUrl(targetUrl)
  if (!parsedTarget || parsedTarget.hostname.toLowerCase() !== 'github.com') return null
  if (parsedTarget.username || parsedTarget.password) return null

  const pathAfterHost = parsedTarget.pathname.replace(/^\/+/, '')
  if (!pathAfterHost) return null

  const lowerMirror = mirror.toLowerCase()
  if (
    lowerMirror.endsWith('/https://github.com') ||
    lowerMirror.endsWith('/http://github.com') ||
    lowerMirror.endsWith('/github.com')
  ) {
    return `${mirror}/${pathAfterHost}`
  }

  if (isDomainReplacementGithubMirror(mirror)) {
    return `${mirror}/${pathAfterHost}`
  }

  return `${mirror}/https://github.com/${pathAfterHost}`
}

/**
 * Rewrites a `raw.githubusercontent.com` URL via a proxy prefix
 * (e.g. `https://ghfast.top/https://raw.githubusercontent.com/...`)
 * or a raw domain-replacement mirror (e.g. `https://raw.kkgithub.com/...`).
 */
export function rewriteRawGithubUrl(targetUrl: string, mirrorPrefix: string): string | null {
  const mirror = mirrorPrefix.trim().replace(/\/+$/, '')
  if (!mirror || !parseHttpUrl(mirror)) return null

  const parsedTarget = parseHttpUrl(targetUrl)
  if (!parsedTarget || parsedTarget.hostname.toLowerCase() !== 'raw.githubusercontent.com') {
    return null
  }
  if (parsedTarget.username || parsedTarget.password) return null

  const pathAfterHost = parsedTarget.pathname.replace(/^\/+/, '')
  if (!pathAfterHost) return null

  const lowerMirror = mirror.toLowerCase()
  if (
    lowerMirror.endsWith('/https://raw.githubusercontent.com') ||
    lowerMirror.endsWith('/http://raw.githubusercontent.com') ||
    lowerMirror.endsWith('/raw.githubusercontent.com')
  ) {
    return `${mirror}/${pathAfterHost}${parsedTarget.search}`
  }

  if (isDomainReplacementRawMirror(mirror)) {
    return `${mirror}/${pathAfterHost}${parsedTarget.search}`
  }

  // Domain-replacement mirrors for github.com (like kkgithub.com) or github.com-only paths
  // cannot proxy raw.githubusercontent.com.
  if (
    lowerMirror.endsWith('/https://github.com') ||
    lowerMirror.endsWith('/http://github.com') ||
    lowerMirror.endsWith('/github.com') ||
    isDomainReplacementGithubMirror(mirror)
  ) {
    return null
  }

  return `${mirror}/https://raw.githubusercontent.com/${pathAfterHost}${parsedTarget.search}`
}

export function resolveGitUrlWithConfig(
  rawUrl: string,
  config: GitMirrorConfig,
  officialCatalog: readonly OfficialRepoMirror[] = OFFICIAL_REPO_MIRRORS
): GitMirrorResolution | null {
  if (!config.enabled) return null
  const trimmed = rawUrl.trim()
  const parsed = parseHttpUrl(trimmed)
  if (!parsed || parsed.username || parsed.password) return null

  const targetKey = normalizeGitRepoKey(trimmed)
  const fallbackToOrigin = config.fallbackToOrigin

  // 1. User custom rules (exact repo rules first, then prefix insteadOf rules).
  const enabledCustom = config.customRules.filter((rule) => rule.enabled)
  for (const rule of enabledCustom) {
    if (isPrefixRuleSource(rule.source)) continue
    const ruleKey = normalizeGitRepoKey(rule.source)
    const mirrorUrl = rule.mirror.trim()
    if (!ruleKey || !targetKey || ruleKey !== targetKey || !parseHttpUrl(mirrorUrl)) continue
    if (mirrorUrl === trimmed) return null
    return {
      mirrorUrl,
      canonicalUrl: trimmed,
      label: rule.label?.trim() || '自定义镜像',
      fallbackToOrigin
    }
  }
  for (const rule of orderedPrefixRules(enabledCustom)) {
    const rewritten = matchPrefixRule(trimmed, rule.source, rule.mirror)
    if (rewritten && rewritten !== trimmed) {
      return {
        mirrorUrl: rewritten,
        canonicalUrl: trimmed,
        label: rule.label?.trim() || '自定义前缀镜像',
        fallbackToOrigin
      }
    }
  }

  // 2. Official curated exact repository mirrors.
  if (config.useOfficialCatalog && targetKey) {
    const disabledSet = new Set(config.disabledOfficialIds)
    for (const entry of officialCatalog) {
      if (disabledSet.has(entry.id)) continue
      const candidateSources = entry.sourceAliases?.length
        ? [entry.source, ...entry.sourceAliases]
        : [entry.source]
      const matched = candidateSources.some((source) => normalizeGitRepoKey(source) === targetKey)
      if (matched) {
        if (entry.mirror === trimmed) return null
        return {
          mirrorUrl: entry.mirror,
          canonicalUrl: trimmed,
          label: entry.label,
          fallbackToOrigin
        }
      }
    }
  }

  // 3. Generic GitHub acceleration prefix fallback.
  const prefix = config.githubMirrorPrefix.trim()
  if (prefix) {
    const rewritten = rewriteGithubGitUrl(trimmed, prefix)
    if (rewritten && rewritten !== trimmed) {
      return {
        mirrorUrl: rewritten,
        canonicalUrl: trimmed,
        label: 'GitHub 加速前缀',
        fallbackToOrigin
      }
    }
  }

  return null
}

export function resolveRawUrlWithConfig(
  rawUrl: string,
  config: GitMirrorConfig
): GitMirrorResolution | null {
  if (!config.enabled) return null
  const trimmed = rawUrl.trim()
  const parsed = parseHttpUrl(trimmed)
  if (!parsed || parsed.username || parsed.password) return null

  const fallbackToOrigin = config.fallbackToOrigin

  // 1. User custom prefix rules that explicitly target raw.githubusercontent.com or matching URLs.
  for (const rule of orderedPrefixRules(config.customRules)) {
    const rewritten = matchPrefixRule(trimmed, rule.source, rule.mirror)
    if (rewritten && rewritten !== trimmed) {
      return {
        mirrorUrl: rewritten,
        canonicalUrl: trimmed,
        label: rule.label?.trim() || '自定义 Raw 镜像',
        fallbackToOrigin
      }
    }
  }

  // 2. Dedicated raw prefix, or reuse generic proxy-style GitHub prefix.
  const effectivePrefix = config.rawMirrorPrefix.trim() || config.githubMirrorPrefix.trim()
  if (!effectivePrefix) return null
  const rewritten = rewriteRawGithubUrl(trimmed, effectivePrefix)
  if (!rewritten || rewritten === trimmed) return null

  return {
    mirrorUrl: rewritten,
    canonicalUrl: trimmed,
    label: config.rawMirrorPrefix.trim() ? 'Raw 文件加速前缀' : 'GitHub 加速前缀',
    fallbackToOrigin
  }
}

export function validateMirrorPrefix(raw: string, fieldLabel = '加速前缀'): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (!parseHttpUrl(trimmed)) {
    return `${fieldLabel}必须是有效的 HTTP(S) URL（例如 https://ghfast.top）`
  }
  return null
}

export function validateCustomMirrorRule(input: { source: string; mirror: string }): string | null {
  const source = input.source.trim()
  const mirror = input.mirror.trim()
  if (!source) return '请填写源仓库或源前缀地址'
  if (!mirror) return '请填写镜像地址'
  if (!parseHttpUrl(source)) return '源地址必须是有效的 HTTP(S) URL'
  if (!parseHttpUrl(mirror)) return '镜像地址必须是有效的 HTTP(S) URL'
  if (source.replace(/\/+$/, '').toLowerCase() === mirror.replace(/\/+$/, '').toLowerCase()) {
    return '镜像地址不能与源地址相同'
  }
  return null
}

export function buildMirrorStatusSummary(
  config: GitMirrorConfig,
  officialCatalog: readonly OfficialRepoMirror[] = OFFICIAL_REPO_MIRRORS
): GitMirrorStatusSummary {
  const disabledSet = new Set(config.disabledOfficialIds)
  const officialCount = config.useOfficialCatalog
    ? officialCatalog.filter((entry) => !disabledSet.has(entry.id)).length
    : 0
  const customCount = config.customRules.filter((rule) => rule.enabled).length
  const repoMirrorCount = officialCount + customCount
  const rawPrefix = config.githubMirrorPrefix.trim()
  const prefixMirror = rawPrefix && parseHttpUrl(rawPrefix) ? rawPrefix : undefined

  if (!config.enabled) {
    return {
      enabled: false,
      summary: '已关闭（直连上游）',
      repoMirrorCount,
      prefixMirror
    }
  }

  let summary: string
  if (repoMirrorCount > 0 && prefixMirror) {
    summary = `已开启 · ${repoMirrorCount} 条镜像规则 + GitHub 前缀`
  } else if (repoMirrorCount > 0) {
    summary = `已开启 · ${repoMirrorCount} 条镜像规则`
  } else if (prefixMirror) {
    summary = '已开启 · GitHub 前缀加速'
  } else {
    summary = '已开启（未配置规则，直连上游）'
  }

  return {
    enabled: true,
    summary,
    repoMirrorCount,
    prefixMirror
  }
}

export function sanitizeStoredCustomRules(raw: unknown): CustomMirrorRule[] {
  if (!Array.isArray(raw)) return []
  const result: CustomMirrorRule[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    if (typeof obj.source !== 'string' || typeof obj.mirror !== 'string') continue
    const source = obj.source.trim()
    const mirror = obj.mirror.trim()
    if (!source || !mirror) continue
    result.push({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `rule-${result.length + 1}`,
      label: typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : undefined,
      source,
      mirror,
      enabled: obj.enabled !== false
    })
  }
  return result
}

export function sanitizeStoredDisabledOfficialIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
}
