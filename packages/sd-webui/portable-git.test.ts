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
}): Pick<LaunchRunContext, 'facts' | 'api' | 'signal'> {
  const os = options.os ?? 'windows'
  const facts: LaunchFacts = {
    app: {
      id: 'sd-1',
      name: 'SD WebUI Forge',
      path: options.appPath,
      pluginId: 'sd-webui',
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
    signal: new AbortController().signal
  }
}

describe('SD WebUI portable Git PATH resolution', () => {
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
    await createPortableGitLaunchParticipant('sd-webui').afterCompile!(
      ctx as LaunchRunContext,
      draft
    )
    expect(draft.env.PATH).toBe('/usr/bin:/bin:/opt/app/git/bin')
  })

  it('injects Aki Forge bundled portable Git into PATH when system git is missing', async () => {
    const appPath = 'C:\\aki\\AAPACKING\\sd-webui-forge-aki-v1.2'
    const fs = createMockFs({
      files: [`${appPath}\\git\\cmd\\git.exe`, `${appPath}\\git\\mingw64\\bin\\git.exe`]
    })
    const ctx = createContext({
      appPath,
      metadata: { path_env: 'C:\\Windows\\System32;C:\\Windows', git_path: '' },
      fs
    })
    const draft: LaunchCompilationResult = {
      command: `${appPath}\\python\\python.exe`,
      args: ['launch.py'],
      cwd: appPath,
      env: { COMMANDLINE_ARGS: '--xformers' }
    }

    const participant = createPortableGitLaunchParticipant('sd-webui')
    expect(participant.filter).toEqual({ pluginIds: ['sd-webui'] })
    await participant.afterCompile!(ctx as LaunchRunContext, draft)

    expect(draft.env.COMMANDLINE_ARGS).toBe('--xformers')
    expect(draft.env.PATH).toBe(
      'C:\\Windows\\System32;C:\\Windows;C:\\aki\\AAPACKING\\sd-webui-forge-aki-v1.2\\git\\cmd'
    )
  })

  it('recognizes sibling ../system/git portable layout used by Forge bundles', async () => {
    const fs = createMockFs({
      files: ['D:\\webui_forge\\system\\git\\cmd\\git.exe']
    })
    await expect(findPortableGitDir('D:\\webui_forge\\webui', true, fs)).resolves.toBe(
      'D:\\webui_forge\\system\\git\\cmd'
    )
  })

  it('leaves PATH untouched when system git already exists', async () => {
    const appPath = 'C:\\aki\\AAPACKING\\sd-webui-forge-aki-v1.2'
    const fs = createMockFs({
      files: [`${appPath}\\git\\cmd\\git.exe`]
    })
    const draft: LaunchCompilationResult = {
      command: `${appPath}\\python\\python.exe`,
      args: ['launch.py'],
      cwd: appPath,
      env: {}
    }

    await applyPortableGitToLaunchEnv(
      createContext({
        appPath,
        metadata: {
          path_env: 'C:\\Windows\\System32;C:\\Program Files\\Git\\cmd',
          git_path: 'C:\\Program Files\\Git\\cmd\\git.exe'
        },
        fs
      }),
      draft
    )

    expect(draft.env).toEqual({})
    expect(fs.isDir).not.toHaveBeenCalled()
  })

  it('ignores relative PATH entries and broken fs errors gracefully', async () => {
    const appPath = 'C:\\aki\\AAPACKING\\sd-webui-forge-aki-v1.2'
    const fs = createMockFs({
      files: [`${appPath}\\git\\bin\\git.exe`]
    })
    const origIsDir = fs.isDir
    fs.isDir = vi.fn(async (path: string) => {
      if (path.includes('system')) throw new Error('EACCES')
      return origIsDir(path)
    })

    const draft: LaunchCompilationResult = {
      command: `${appPath}\\python\\python.exe`,
      args: ['launch.py'],
      cwd: appPath,
      env: {}
    }

    await applyPortableGitToLaunchEnv(
      createContext({
        appPath,
        metadata: { path_env: '.;C:\\Windows\\System32' },
        fs
      }),
      draft
    )

    expect(draft.env.PATH).toBe(
      '.;C:\\Windows\\System32;C:\\aki\\AAPACKING\\sd-webui-forge-aki-v1.2\\git\\bin'
    )
  })
})
