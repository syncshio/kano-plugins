import type { AcceleratorHostOs } from './catalog'

export const DEFAULT_WHEEL_REPO_URL = 'https://github.com/syncshio/kano-wheels'
export const SHA256_HEX_RE = /^[a-f0-9]{64}$/i

export interface WheelAssetEntry {
  /** Normalized pip package name, e.g. 'insightface' | 'sageattention' | 'flash-attn' | 'nunchaku' */
  pkg: string
  /** Package version string, e.g. '2.2.0', '2.7.4.post1', '1.1.0', '0.7.3' */
  version: string
  /** Execution OS: 'windows' | 'linux' | 'macos' */
  os: AcceleratorHostOs
  /** Normalized CPU arch: 'amd64' | 'arm64' */
  arch: string
  /** CPython tag ('cp310'..'cp314') or universal 'py3' */
  python: string
  /** Optional PyTorch major.minor ('2.14', '2.8', ...) or '*' when Torch-independent */
  torch?: string
  /** Optional CUDA tag ('cu126', 'cu128', 'cu130', ...) or '*' when CUDA-independent */
  cuda?: string
  /** Exact .whl asset filename */
  filename: string
  /** Release tag owning this wheel asset when hosted under repoUrl/releases/download/<tag>/ */
  releaseTag?: string
  /** Optional explicit HTTPS URL (overrides repoUrl + releaseTag + filename) */
  url?: string
  /** Optional SHA-256 digest for uv cryptographic verification */
  sha256?: string
}

export interface KanoWheelsManifest {
  schemaVersion: 1
  generatedAt: string
  repoUrl?: string
  wheels: WheelAssetEntry[]
}

export function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '')
  return trimmed || fallback
}

/**
 * Rewrites a GitHub URL using either a reverse-proxy prefix (e.g. `https://ghfast.top` or
 * `https://ghfast.top/https://github.com`) or a domain-replacement mirror (e.g. `https://kkgithub.com`).
 */
export function rewriteGithubUrl(targetUrl: string, mirrorPrefix?: string): string {
  const mirror = (mirrorPrefix || '').trim().replace(/\/+$/, '')
  if (!mirror) return targetUrl

  const ghPrefix = 'https://github.com/'
  if (!targetUrl.startsWith(ghPrefix)) {
    return targetUrl
  }
  const pathAfterHost = targetUrl.slice(ghPrefix.length)

  if (
    mirror.endsWith('/https://github.com') ||
    mirror.endsWith('/http://github.com') ||
    mirror.endsWith('/github.com')
  ) {
    return `${mirror}/${pathAfterHost}`
  }

  try {
    const parsed = new URL(mirror)
    if (
      parsed.hostname !== 'github.com' &&
      parsed.hostname.includes('github') &&
      parsed.pathname === '/'
    ) {
      return `${mirror}/${pathAfterHost}`
    }
  } catch {
    return targetUrl
  }

  return `${mirror}/${targetUrl}`
}

export function resolveManifestUrl(repoUrl?: string, mirrorPrefix?: string): string {
  const base = normalizeBaseUrl(repoUrl, DEFAULT_WHEEL_REPO_URL)
  return rewriteGithubUrl(`${base}/releases/latest/download/manifest.json`, mirrorPrefix)
}

export function resolveWheelAssetUrl(
  entry: WheelAssetEntry,
  repoUrl?: string,
  mirrorPrefix?: string
): { rawUrl: string; installSpec: string } | null {
  const base = normalizeBaseUrl(repoUrl || undefined, DEFAULT_WHEEL_REPO_URL)
  let rawUrl = entry.url?.trim() || ''
  if (!rawUrl) {
    if (!entry.releaseTag?.trim() || !entry.filename?.trim()) return null
    rawUrl = `${base}/releases/download/${encodeURIComponent(entry.releaseTag.trim())}/${encodeURIComponent(entry.filename.trim())}`
  }
  const mirrored = rewriteGithubUrl(rawUrl, mirrorPrefix)
  const sha = entry.sha256?.trim().toLowerCase()
  const installSpec = sha && SHA256_HEX_RE.test(sha) ? `${mirrored}#sha256=${sha}` : mirrored
  return { rawUrl: mirrored, installSpec }
}

export function parseWheelsManifest(raw: unknown): KanoWheelsManifest | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  if (obj.schemaVersion !== 1 || !Array.isArray(obj.wheels)) return null
  const wheels: WheelAssetEntry[] = []
  for (const item of obj.wheels) {
    if (!item || typeof item !== 'object') continue
    const w = item as Record<string, unknown>
    if (
      typeof w.pkg !== 'string' ||
      typeof w.version !== 'string' ||
      (w.os !== 'windows' && w.os !== 'linux' && w.os !== 'macos') ||
      typeof w.arch !== 'string' ||
      typeof w.python !== 'string' ||
      typeof w.filename !== 'string'
    ) {
      continue
    }
    wheels.push({
      pkg: w.pkg,
      version: w.version,
      os: w.os,
      arch: w.arch,
      python: w.python,
      torch: typeof w.torch === 'string' ? w.torch : undefined,
      cuda: typeof w.cuda === 'string' ? w.cuda : undefined,
      filename: w.filename,
      releaseTag: typeof w.releaseTag === 'string' ? w.releaseTag : undefined,
      url: typeof w.url === 'string' ? w.url : undefined,
      sha256: typeof w.sha256 === 'string' ? w.sha256 : undefined
    })
  }
  return {
    schemaVersion: 1,
    generatedAt: typeof obj.generatedAt === 'string' ? obj.generatedAt : '',
    repoUrl: typeof obj.repoUrl === 'string' ? obj.repoUrl : undefined,
    wheels
  }
}

function compareDescVersions(left: string, right: string): number {
  const lParts = left
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map(Number)
  const rParts = right
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map(Number)
  const len = Math.max(lParts.length, rParts.length)
  for (let i = 0; i < len; i++) {
    const diff = (rParts[i] ?? 0) - (lParts[i] ?? 0)
    if (diff !== 0) return diff
  }
  return right.localeCompare(left)
}

export function matchManifestWheel(
  manifest: KanoWheelsManifest | null | undefined,
  criteria: {
    pkg: string
    os: AcceleratorHostOs
    arch: string
    cpTag: string
    torchMajorMinor?: string
    cudaTag?: string
  }
): WheelAssetEntry | undefined {
  if (!manifest?.wheels.length) return undefined
  const normalizedPkg = criteria.pkg.toLowerCase().replace(/[_.]+/g, '-')

  const candidates = manifest.wheels.filter((entry) => {
    if (entry.pkg.toLowerCase().replace(/[_.]+/g, '-') !== normalizedPkg) return false
    if (entry.os !== criteria.os) return false
    if (entry.arch.toLowerCase() !== criteria.arch.toLowerCase()) return false
    if (entry.python !== 'py3' && entry.python !== '*' && entry.python !== criteria.cpTag) {
      return false
    }
    if (entry.torch && entry.torch !== '*') {
      if (!criteria.torchMajorMinor || entry.torch !== criteria.torchMajorMinor) return false
    }
    if (entry.cuda && entry.cuda !== '*') {
      if (!criteria.cudaTag || entry.cuda.toLowerCase() !== criteria.cudaTag.toLowerCase()) {
        return false
      }
    }
    return true
  })

  candidates.sort((a, b) => compareDescVersions(a.version, b.version))
  return candidates[0]
}
