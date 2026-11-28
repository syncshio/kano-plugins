import { describe, expect, it } from 'vitest'
import type { PluginApi } from '@syncshio/kano-plugin-sdk'
import { discoverImport } from './discover-import'
import { discoverImport as discoverComfy } from '../comfyui/discover-import'

function tools(files: Record<string, string>, windows = true): PluginApi {
  return {
    launch: {
      isWindowsPlatform: () => windows,
      resolvePath: (root: string, name: string) => root + '/' + name
    },
    fs: {
      exists: async (name: string) => Object.hasOwn(files, name),
      readFile: async (name: string) => files[name]
    }
  } as unknown as PluginApi
}

describe('application import discovery', () => {
  it('reads the last active batch assignment and retains quoted argument values', async () => {
    const api = tools({
      'app/webui-user.bat':
        '@echo off\r\nset COMMANDLINE_ARGS=old\r\n@set "COMMANDLINE_ARGS=--medvram --data-dir "C:\\AI Data""\r\nrem set COMMANDLINE_ARGS=ignored',
      'app/webui-user.sh': 'export COMMANDLINE_ARGS="--unix"'
    })
    await expect(discoverImport('app', api)).resolves.toEqual({
      initialParams: { extraArgs: '--medvram --data-dir "C:\\AI Data"' }
    })
  })
  it('reads quoted shell values without expanding or executing shell expressions', async () => {
    const api = tools(
      { 'app/webui-user.sh': 'export COMMANDLINE_ARGS=\'--path "data #2" $(example)\' # local' },
      false
    )
    await expect(discoverImport('app', api)).resolves.toEqual({
      initialParams: { extraArgs: '--path "data #2" $(example)' }
    })
  })
  it('leaves defaults untouched when there is no assignment', async () => {
    await expect(
      discoverImport('app', tools({ 'app/webui-user.bat': 'rem set COMMANDLINE_ARGS=--x' }))
    ).resolves.toBeNull()
  })
  it('restores ComfyUI model configuration and a sibling portable interpreter independently', async () => {
    const config = 'app/extra_model_paths.yaml'
    const pythonPath = 'app/../python_embeded/python.exe'
    await expect(discoverComfy('app', tools({ [config]: '', [pythonPath]: '' }))).resolves.toEqual({
      initialParams: { extraModelPathsConfig: 'extra_model_paths.yaml' },
      pythonPath
    })
    await expect(discoverComfy('app', tools({ [pythonPath]: '' }))).resolves.toEqual({ pythonPath })
    await expect(discoverComfy('app', tools({}))).resolves.toBeNull()
  })
})
