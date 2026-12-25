import type {
  LaunchCompilationResult,
  LaunchFacts,
  LaunchRunContext,
  PluginApi,
  PluginLaunchParticipant
} from '@syncshio/kano-plugin-sdk'

type PortableGitFs = Pick<PluginApi['fs'], 'exists' | 'isDir'>

const PORTABLE_GIT_ROOTS = [
  'git',
  'system/git',
  'git_embeded',
  'PortableGit',
  '../git',
  '../system/git',
  '../git_embeded',
  '../PortableGit'
] as const

const WINDOWS_PORTABLE_GIT_LAYOUTS: ReadonlyArray<{ binDir: string; executable: string }> = [
  { binDir: 'cmd', executable: 'cmd/git.exe' },
  { binDir: 'bin', executable: 'bin/git.exe' },
  { binDir: 'mingw64/bin', executable: 'mingw64/bin/git.exe' },
  { binDir: 'clangarm64/bin', executable: 'clangarm64/bin/git.exe' },
  { binDir: 'mingw32/bin', executable: 'mingw32/bin/git.exe' },
  { binDir: '', executable: 'git.exe' }
]

const UNIX_PORTABLE_GIT_LAYOUTS: ReadonlyArray<{ binDir: string; executable: string }> = [
  { binDir: 'bin', executable: 'bin/git' },
  { binDir: '', executable: 'git' }
]

const WINDOWS_GIT_EXECUTABLES = ['git.exe', 'git.cmd', 'git.bat'] as const
const UNIX_GIT_EXECUTABLES = ['git'] as const

function isWindowsHost(facts: LaunchFacts, api: PluginApi): boolean {
  const osName = facts.host.os.name || facts.host.os.platform
  if (osName) return /^(?:windows|win32|win64)\b/i.test(osName)
  if (/^[a-z]:[\\/]/i.test(facts.app.path) || facts.app.path.startsWith('\\\\')) return true
  return api.launch.isWindowsPlatform()
}

function findEnvKey(
  env: Record<string, string>,
  name: string,
  windows: boolean
): string | undefined {
  if (!windows) return Object.prototype.hasOwnProperty.call(env, name) ? name : undefined
  const upper = name.toUpperCase()
  return Object.keys(env).find((key) => key.toUpperCase() === upper)
}

function normalizePathEntry(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

function pathComparisonKey(path: string, windows: boolean): string {
  let normalized = normalizePathEntry(path).replace(/[\\/]+/g, '/')
  if (normalized.length > 1 && !/^[a-z]:\/$/i.test(normalized)) {
    normalized = normalized.replace(/\/+$/, '')
  }
  return windows ? normalized.toLowerCase() : normalized
}

function splitPathEnv(value: string, windows: boolean): string[] {
  const sep = windows ? ';' : ':'
  return value
    .split(sep)
    .map(normalizePathEntry)
    .filter((entry) => entry.length > 0)
}

function dirnameOf(filePath: string): string {
  const trimmed = filePath.trim().replace(/[\\/]+$/, '')
  const lastSlash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (lastSlash < 0) return ''
  if (lastSlash === 0) return '/'
  if (lastSlash === 2 && /^[a-zA-Z]:/.test(trimmed)) return trimmed.slice(0, 3)
  return trimmed.slice(0, lastSlash)
}

function resolveCleanPath(base: string, relative: string, windows: boolean): string | null {
  const trimmed = base.trim()
  if (!trimmed) return null
  const sep = windows ? '\\' : '/'
  let root = ''
  let rest = trimmed

  const driveMatch = /^([a-zA-Z]:)(?:[\\/]+|$)/.exec(trimmed)
  const uncMatch = /^(?:\\\\|\/\/)([^\\/]+)[\\/]([^\\/]+)(?:[\\/]+|$)/.exec(trimmed)
  if (driveMatch) {
    root = `${driveMatch[1]}${sep}`
    rest = trimmed.slice(driveMatch[0].length)
  } else if (uncMatch) {
    root = windows ? `\\\\${uncMatch[1]}\\${uncMatch[2]}` : `//${uncMatch[1]}/${uncMatch[2]}`
    rest = trimmed.slice(uncMatch[0].length)
  } else if (trimmed.startsWith('/') || trimmed.startsWith('\\')) {
    root = sep
    rest = trimmed.replace(/^[\\/]+/, '')
  }

  const normalized: string[] = []
  for (const part of rest.split(/[\\/]+/)) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (normalized.length === 0) return null
      normalized.pop()
    } else {
      normalized.push(part)
    }
  }

  for (const part of relative.split(/[\\/]+/)) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (normalized.length === 0) return null
      normalized.pop()
    } else {
      normalized.push(part)
    }
  }

  if (!root) {
    return normalized.length ? normalized.join(sep) : null
  }
  if (root === sep || /^[a-zA-Z]:[\\/]$/.test(root)) {
    return `${root}${normalized.join(sep)}`
  }
  return normalized.length ? `${root}${sep}${normalized.join(sep)}` : root
}

async function isExistingDir(fs: PortableGitFs, path: string): Promise<boolean> {
  try {
    return await fs.isDir(path)
  } catch {
    return false
  }
}

async function isRegularFile(fs: PortableGitFs, path: string): Promise<boolean> {
  try {
    return (await fs.exists(path)) && !(await fs.isDir(path))
  } catch {
    return false
  }
}

function isAbsolutePath(path: string): boolean {
  return (
    /^[a-zA-Z]:[\\/]/.test(path) ||
    path.startsWith('\\\\') ||
    path.startsWith('//') ||
    path.startsWith('/')
  )
}

async function pathHasGit(
  directories: readonly string[],
  windows: boolean,
  fs: PortableGitFs,
  signal?: AbortSignal
): Promise<boolean> {
  const seen = new Set<string>()
  const uniqueDirs: string[] = []
  for (const dir of directories) {
    if (!isAbsolutePath(dir)) continue
    const key = pathComparisonKey(dir, windows)
    if (!key || seen.has(key)) continue
    seen.add(key)
    uniqueDirs.push(dir)
  }
  if (!uniqueDirs.length) return false

  const executables = windows ? WINDOWS_GIT_EXECUTABLES : UNIX_GIT_EXECUTABLES
  for (const exe of executables) {
    signal?.throwIfAborted()
    const matches = await Promise.all(
      uniqueDirs.map(async (dir) => {
        const candidate = resolveCleanPath(dir, exe, windows)
        return candidate ? isRegularFile(fs, candidate) : false
      })
    )
    if (matches.some(Boolean)) return true
  }
  return false
}

/** Locate a bundled portable Git binary directory relative to an application path. */
export async function findPortableGitDir(
  appPath: string,
  windows: boolean,
  fs: PortableGitFs,
  signal?: AbortSignal
): Promise<string | null> {
  const roots: string[] = []
  const seenRoots = new Set<string>()
  for (const relative of PORTABLE_GIT_ROOTS) {
    const resolved = resolveCleanPath(appPath, relative, windows)
    if (!resolved) continue
    const key = pathComparisonKey(resolved, windows)
    if (seenRoots.has(key)) continue
    seenRoots.add(key)
    roots.push(resolved)
  }
  if (!roots.length) return null

  signal?.throwIfAborted()
  const dirExists = await Promise.all(roots.map((root) => isExistingDir(fs, root)))
  const layouts = windows ? WINDOWS_PORTABLE_GIT_LAYOUTS : UNIX_PORTABLE_GIT_LAYOUTS

  for (let i = 0; i < roots.length; i += 1) {
    if (!dirExists[i]) continue
    signal?.throwIfAborted()
    const root = roots[i]
    const checks = await Promise.all(
      layouts.map(async (layout) => {
        const exePath = resolveCleanPath(root, layout.executable, windows)
        if (!exePath || !(await isRegularFile(fs, exePath))) return null
        return layout.binDir ? resolveCleanPath(root, layout.binDir, windows) : root
      })
    )
    const matched = checks.find((dir): dir is string => Boolean(dir))
    if (matched) return matched
  }

  return null
}

/**
 * Append a bundled portable Git directory to `draft.env.PATH` only when the
 * effective launch PATH does not already provide a `git` executable.
 */
export async function applyPortableGitToLaunchEnv(
  ctx: Pick<LaunchRunContext, 'facts' | 'api' | 'signal'>,
  draft: LaunchCompilationResult
): Promise<string | null> {
  const { facts, api, signal } = ctx
  if (!api?.fs?.exists || !api?.fs?.isDir) return null

  const windows = isWindowsHost(facts, api)
  const env = draft.env
  const draftPathKey = findEnvKey(env, 'PATH', windows)
  const hasDraftPath = draftPathKey !== undefined
  const configuredPathKey = facts.app.configuredEnv
    ? findEnvKey(facts.app.configuredEnv, 'PATH', windows)
    : undefined
  const hostPath =
    typeof facts.runtime.metadata?.path_env === 'string'
      ? facts.runtime.metadata.path_env
      : undefined

  const effectivePath = hasDraftPath
    ? env[draftPathKey]
    : configuredPathKey !== undefined
      ? facts.app.configuredEnv![configuredPathKey]
      : hostPath

  // Never synthesize PATH without knowing the base/inherited PATH, or mergeEnv would wipe OS PATH.
  if (effectivePath === undefined) return null

  const usesHostPath = !hasDraftPath && configuredPathKey === undefined
  const metadataGitPath =
    typeof facts.runtime.metadata?.git_path === 'string'
      ? facts.runtime.metadata.git_path.trim()
      : undefined

  const effectiveEntries = splitPathEnv(effectivePath, windows)

  if (usesHostPath && metadataGitPath) {
    return null
  }
  if (!usesHostPath && metadataGitPath) {
    const gitDirKey = pathComparisonKey(dirnameOf(metadataGitPath), windows)
    if (
      gitDirKey &&
      effectiveEntries.some((entry) => pathComparisonKey(entry, windows) === gitDirKey)
    ) {
      return null
    }
  }

  const portableGitDir = await findPortableGitDir(facts.app.path, windows, api.fs, signal)
  if (!portableGitDir) return null

  const provenMissingOnHost = usesHostPath && metadataGitPath === ''
  if (!provenMissingOnHost) {
    let dirsToScan = effectiveEntries
    if (!usesHostPath && metadataGitPath === '' && hostPath !== undefined) {
      const hostKeys = new Set(
        splitPathEnv(hostPath, windows).map((entry) => pathComparisonKey(entry, windows))
      )
      dirsToScan = effectiveEntries.filter(
        (entry) => !hostKeys.has(pathComparisonKey(entry, windows))
      )
    }
    if (await pathHasGit(dirsToScan, windows, api.fs, signal)) {
      return null
    }
  }

  signal?.throwIfAborted()
  const targetKey = pathComparisonKey(portableGitDir, windows)
  if (effectiveEntries.some((entry) => pathComparisonKey(entry, windows) === targetKey)) {
    return null
  }

  const pathSeparator = windows ? ';' : ':'
  const trimmedBase = effectivePath.replace(windows ? /;+$/ : /:+$/, '')
  const nextPath = trimmedBase ? `${trimmedBase}${pathSeparator}${portableGitDir}` : portableGitDir
  if (draftPathKey && draftPathKey !== 'PATH') {
    delete env[draftPathKey]
  }
  env.PATH = nextPath
  return portableGitDir
}

export function createPortableGitLaunchParticipant(pluginId: string): PluginLaunchParticipant {
  return {
    id: 'portable-git',
    filter: { pluginIds: [pluginId] },
    async afterCompile(ctx, draft) {
      await applyPortableGitToLaunchEnv(ctx, draft)
    }
  }
}
