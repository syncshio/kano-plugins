import { describe, expect, it, vi } from 'vitest'
import type {
  LaunchCompilationResult,
  LaunchFacts,
  LaunchRunContext,
  PluginApi
} from '@syncshio/kano-plugin-sdk'
import {
  applyPortableGitToLaunchEnv,
  createPortableGitLaunchParticipant,
  findPortableGitDir
} from './portable-git'

function createMockFs(entries: { dirs?: string[]; files?: string[] }, windows = true) {
  const normalize = (value: string) => {
    const normalized = value.replace(/[\\/]+/g, '/').replace(/\/+$/, '')
    return windows ? normalized.toLowerCase() : normalized
  }
  const dirs = new Set((entries.dirs ?? []).map(normalize))
  const files = new Set((entries.files ?? []).map(normalize))

  // Ensure parent directories of declared files are also recognized as directories.
  for (const file of entries.files ?? []) {
    const parts = file.replace(/[\\/]+/g, '/').split('/')
    for (let i = 1; i < parts.length; i += 1) {
      const prefix = parts.slice(0, i).join('/')
      if (prefix && !/^[a-zA-Z]:$/.test(prefix)) dirs.add(normalize(prefix))
    }
  }

  const isDir = vi.fn(async (path: string) => dirs.has(normalize(path)))
  const exists = vi.fn(async (path: string) => {
    const key = normalize(path)
    return files.has(key) || dirs.has(key)
  })
  return { exists, isDir }
}

function createContext(options: {
  appPath: string
  os?: string
  metadata?: Record<string, unknown>
  configuredEnv?: Record<string, string>
  fs: ReturnType<typeof createMockFs>
  signal?: AbortSignal
}): Pick<LaunchRunContext, 'facts' | 'api' | 'signal'> {
  const os = options.os ?? 'windows'
  const facts: LaunchFacts = {
    app: {
      id: 'comfy-1',
      name: 'ComfyUI',
      path: options.appPath,
      pluginId: 'comfyui',
      configuredEnv: options.configuredEnv
    },
    params: {},
    host: {
      status: 'collected',
      os: { name: os, platform: os, version: '11', architecture: 'amd64' },
      platform: {},
      cpu: { model: 'CPU', cores: 8, threads: 16 },
      memory: { total: 32768, available: 16384 },
      gpus: [],
      backends: {}
    },
    runtime: {
      status: 'collected',
      metadata: options.metadata
    }
  }
  const api = {
    fs: options.fs,
    launch: {
      isWindowsPlatform: () => os === 'windows'
    }
  } as unknown as PluginApi
  return {
    facts,
    api,
    signal: options.signal ?? new AbortController().signal
  }
}

function createDraft(env: Record<string, string> = {}): LaunchCompilationResult {
  return {
    command: 'C:\\_a\\ComfyUI-aki-v3.2\\python\\python.exe',
    args: ['main.py'],
    cwd: 'C:\\_a\\ComfyUI-aki-v3.2',
    env
  }
}

describe('ComfyUI portable Git PATH resolution', () => {
  it('uses Unix executables and PATH separators on Darwin', async () => {
    const appPath = '/opt/app'
    const fs = createMockFs({ files: ['/opt/app/git/bin/git'] }, false)
    const ctx = createContext({
      appPath,
      os: 'darwin',
      metadata: { path_env: '/usr/bin:/bin', git_path: '' },
      fs
    })
    const draft: LaunchCompilationResult = { command: 'python', args: [], cwd: appPath, env: {} }
    await createPortableGitLaunchParticipant('comfyui').afterCompile!(
      ctx as LaunchRunContext,
      draft
    )
    expect(draft.env.PATH).toBe('/usr/bin:/bin:/opt/app/git/bin')
  })

  it('injects Aki bundled portable Git cmd directory when host has no system git', async () => {
    const appPath = 'C:\\_a\\ComfyUI-aki-v3.2'
    const fs = createMockFs({
      files: [
        `${appPath}\\git\\cmd\\git.exe`,
        `${appPath}\\git\\bin\\git.exe`,
        `${appPath}\\git\\mingw64\\bin\\git.exe`
      ]
    })
    const ctx = createContext({
      appPath,
      metadata: { path_env: 'C:\\Windows\\System32;C:\\Windows', git_path: '' },
      fs
    })
    const draft = createDraft({ PYTHONUTF8: '1' })

    const participant = createPortableGitLaunchParticipant('comfyui')
    await participant.afterCompile!(ctx as LaunchRunContext, draft)

    expect(draft.env.PATH).toBe(
      'C:\\Windows\\System32;C:\\Windows;C:\\_a\\ComfyUI-aki-v3.2\\git\\cmd'
    )
  })

  it('skips filesystem probing when host metadata already reports system git', async () => {
    const appPath = 'C:\\_a\\ComfyUI-aki-v3.2'
    const fs = createMockFs({
      files: [`${appPath}\\git\\cmd\\git.exe`]
    })
    const ctx = createContext({
      appPath,
      metadata: {
        path_env: 'C:\\Windows\\System32;C:\\Program Files\\Git\\cmd',
        git_path: 'C:\\Program Files\\Git\\cmd\\git.exe'
      },
      fs
    })
    const draft = createDraft({ PYTHONUTF8: '1' })

    await applyPortableGitToLaunchEnv(ctx, draft)

    expect(draft.env).toEqual({ PYTHONUTF8: '1' })
    expect(fs.isDir).not.toHaveBeenCalled()
    expect(fs.exists).not.toHaveBeenCalled()
  })

  it('falls back to scanning PATH when older backend omits git_path metadata', async () => {
    const appPath = 'C:\\_a\\ComfyUI-aki-v3.2'
    const withSystemGit = createMockFs({
      files: [`${appPath}\\git\\cmd\\git.exe`, 'C:\\Tools\\Git\\cmd\\git.cmd']
    })
    const draftWithGit = createDraft()
    await applyPortableGitToLaunchEnv(
      createContext({
        appPath,
        metadata: { path_env: 'C:\\Windows\\System32;"C:\\Tools\\Git\\cmd"' },
        fs: withSystemGit
      }),
      draftWithGit
    )
    expect(draftWithGit.env).toEqual({})

    const withoutSystemGit = createMockFs({
      files: [`${appPath}\\git\\cmd\\git.exe`]
    })
    const draftWithoutGit = createDraft()
    await applyPortableGitToLaunchEnv(
      createContext({
        appPath,
        metadata: { path_env: 'C:\\Windows\\System32;' },
        fs: withoutSystemGit
      }),
      draftWithoutGit
    )
    expect(draftWithoutGit.env.PATH).toBe(
      'C:\\Windows\\System32;C:\\_a\\ComfyUI-aki-v3.2\\git\\cmd'
    )
  })

  it('preserves OmniXPU or custom draft PATH and appends portable Git only when missing', async () => {
    const appPath = 'C:/_a/ComfyUI-aki-v3.2'
    const fs = createMockFs({
      files: ['C:\\_a\\ComfyUI-aki-v3.2\\git\\cmd\\git.exe']
    })

    // When OmniXPU preserved host PATH that contains git, skip without touching PATH.
    const draftWithHostGit = createDraft({
      PATH: 'C:/python;C:/python/Scripts;C:\\Program Files\\Git\\cmd'
    })
    await applyPortableGitToLaunchEnv(
      createContext({
        appPath,
        metadata: {
          path_env: 'C:\\Windows\\System32;C:\\Program Files\\Git\\cmd',
          git_path: 'C:\\Program Files\\Git\\cmd\\git.exe'
        },
        fs
      }),
      draftWithHostGit
    )
    expect(draftWithHostGit.env.PATH).toBe(
      'C:/python;C:/python/Scripts;C:\\Program Files\\Git\\cmd'
    )
    expect(fs.isDir).not.toHaveBeenCalled()

    // When OmniXPU runs on a host without git, append portable git to OmniXPU PATH.
    const draftWithoutGit = createDraft({
      Path: 'C:/python;C:/python/Scripts;C:\\Windows\\System32'
    })
    await applyPortableGitToLaunchEnv(
      createContext({
        appPath,
        metadata: { path_env: 'C:\\Windows\\System32', git_path: '' },
        fs
      }),
      draftWithoutGit
    )
    expect(draftWithoutGit.env).not.toHaveProperty('Path')
    expect(draftWithoutGit.env.PATH).toBe(
      'C:/python;C:/python/Scripts;C:\\Windows\\System32;C:\\_a\\ComfyUI-aki-v3.2\\git\\cmd'
    )
  })

  it('injects portable Git when configured PATH removes system git directory', async () => {
    const appPath = 'C:\\_a\\ComfyUI-aki-v3.2'
    const fs = createMockFs({
      files: [`${appPath}\\git\\cmd\\git.exe`, 'C:\\Program Files\\Git\\cmd\\git.exe']
    })
    const draft = createDraft({ PATH: 'D:\\custom-tools' })
    await applyPortableGitToLaunchEnv(
      createContext({
        appPath,
        configuredEnv: { PATH: 'D:\\custom-tools' },
        metadata: {
          path_env: 'C:\\Windows\\System32;C:\\Program Files\\Git\\cmd',
          git_path: 'C:\\Program Files\\Git\\cmd\\git.exe'
        },
        fs
      }),
      draft
    )
    expect(draft.env.PATH).toBe('D:\\custom-tools;C:\\_a\\ComfyUI-aki-v3.2\\git\\cmd')
  })

  it('supports sibling portable layouts and falls back through executable priorities', async () => {
    const siblingFs = createMockFs({
      dirs: ['C:\\ComfyUI_windows_portable\\ComfyUI\\git'],
      files: ['C:\\ComfyUI_windows_portable\\git\\mingw64\\bin\\git.exe']
    })
    await expect(
      findPortableGitDir('C:\\ComfyUI_windows_portable\\ComfyUI', true, siblingFs)
    ).resolves.toBe('C:\\ComfyUI_windows_portable\\git\\mingw64\\bin')

    const unixFs = createMockFs(
      {
        dirs: ['/opt/comfy/git/git'],
        files: ['/opt/comfy/git/bin/git']
      },
      false
    )
    await expect(findPortableGitDir('/opt/comfy', false, unixFs)).resolves.toBe(
      '/opt/comfy/git/bin'
    )
  })

  it('does not overwrite PATH when base PATH is unavailable or portable Git is already present', async () => {
    const appPath = 'C:\\_a\\ComfyUI-aki-v3.2'
    const fs = createMockFs({
      files: [`${appPath}\\git\\cmd\\git.exe`]
    })

    const draftNoBasePath = createDraft()
    await applyPortableGitToLaunchEnv(
      createContext({
        appPath,
        metadata: { git_path: '' },
        fs
      }),
      draftNoBasePath
    )
    expect(draftNoBasePath.env).toEqual({})

    const draftAlreadyPresent = createDraft({
      PATH: 'C:\\Windows\\System32;C:\\_a\\ComfyUI-aki-v3.2\\git\\cmd\\'
    })
    await applyPortableGitToLaunchEnv(
      createContext({
        appPath,
        metadata: { path_env: 'C:\\Windows\\System32', git_path: '' },
        fs
      }),
      draftAlreadyPresent
    )
    expect(draftAlreadyPresent.env.PATH).toBe(
      'C:\\Windows\\System32;C:\\_a\\ComfyUI-aki-v3.2\\git\\cmd\\'
    )
  })
})
