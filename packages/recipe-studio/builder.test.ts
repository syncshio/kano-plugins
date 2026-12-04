import { describe, expect, it } from 'vitest'
import {
  buildAppBundleRecipe,
  buildStandaloneRecipeFile,
  buildStaticMarketCatalog,
  DEFAULT_STUDIO_PLATFORMS,
  GENERIC_MODEL_DIRECTORIES,
  normalizeRecipeGitUrl,
  type RecipeStudioForm,
  type ScannedAppEnvironment
} from './builder'

const torchAppEnv: ScannedAppEnvironment = {
  appId: 'comfy-1',
  appName: 'My ComfyUI',
  pluginId: 'comfyui',
  appPath: 'D:\\Apps\\ComfyUI',
  baseDirectory: 'D:\\Apps\\ComfyUI',
  extensionDirectory: 'custom_nodes',
  extensionLabel: '自定义节点',
  coreRemoteUrl: 'https://github.com/comfyanonymous/ComfyUI.git',
  coreCommit: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  coreBranch: 'master',
  usesPython: true,
  hasRequirementsTxt: true,
  pythonPath: 'D:\\Apps\\ComfyUI\\.kano\\venv\\Scripts\\python.exe',
  pythonVersion: '3.12.9',
  usesTorch: true,
  torchVersion: '2.6.0',
  torchvisionVersion: '0.21.0',
  torchaudioVersion: '2.6.0',
  extensions: [
    {
      id: 'ComfyUI-Manager',
      name: 'ComfyUI-Manager',
      path: 'D:\\Apps\\ComfyUI\\custom_nodes\\ComfyUI-Manager',
      enabled: true,
      isGitRepo: true,
      gitRemoteUrl: 'git@github.com:ltdrdata/ComfyUI-Manager.git',
      gitCommit: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      gitBranch: 'main',
      hasRequirements: true,
      exportable: true
    }
  ],
  appParams: { port: 8188, lowvram: true },
  modelDirectories: GENERIC_MODEL_DIRECTORIES,
  icon: 'i-lucide-workflow',
  color: '#4A6CF7',
  defaultTags: ['ComfyUI', '整合包'],
  warnings: []
}

const sdWebuiEnv: ScannedAppEnvironment = {
  ...torchAppEnv,
  appId: 'sd-1',
  appName: 'SD WebUI',
  pluginId: 'sd-webui',
  appPath: '/opt/sd-webui',
  baseDirectory: '/opt/sd-webui',
  extensionDirectory: 'extensions',
  extensionLabel: '扩展插件',
  coreRemoteUrl: 'https://github.com/AUTOMATIC1111/stable-diffusion-webui.git',
  extensions: [
    {
      id: 'sd-webui-controlnet',
      name: 'sd-webui-controlnet',
      path: '/opt/sd-webui/extensions/sd-webui-controlnet',
      enabled: true,
      isGitRepo: true,
      gitRemoteUrl: 'https://github.com/Mikubill/sd-webui-controlnet.git',
      gitCommit: 'cccccccccccccccccccccccccccccccccccccccc',
      gitBranch: 'main',
      hasRequirements: false,
      exportable: true
    }
  ],
  icon: 'i-lucide-image',
  color: '#6366f1',
  defaultTags: ['SD WebUI', '整合包']
}

const plainPythonEnv: ScannedAppEnvironment = {
  ...torchAppEnv,
  appId: 'tool-1',
  appName: 'Generic Python Tool',
  pluginId: 'custom-tool',
  extensionDirectory: '',
  extensionLabel: '扩展插件',
  coreRemoteUrl: 'https://github.com/example/python-tool.git',
  usesTorch: false,
  torchVersion: '',
  torchvisionVersion: '',
  torchaudioVersion: '',
  extensions: [],
  defaultTags: ['Python']
}

const sampleForm: RecipeStudioForm = {
  id: 'creator-pack',
  name: '创作整合包',
  version: '1.0.0',
  author: 'KanoCreator',
  description: '通用整合包导出测试',
  tags: ['整合包'],
  includeInstall: true,
  includeApply: true,
  includeParams: true,
  platforms: DEFAULT_STUDIO_PLATFORMS,
  selectedExtensionIds: ['ComfyUI-Manager', 'sd-webui-controlnet'],
  recommendedModels: []
}

describe('Generic Recipe Studio bundle builder', () => {
  it('normalizes GitHub HTTPS and SSH remotes into mirror-friendly gitBase templates', () => {
    expect(normalizeRecipeGitUrl('https://github.com/comfyanonymous/ComfyUI.git')).toBe(
      '${gitBase}/comfyanonymous/ComfyUI.git'
    )
    expect(normalizeRecipeGitUrl('git@github.com:ltdrdata/ComfyUI-Manager.git')).toBe(
      '${gitBase}/ltdrdata/ComfyUI-Manager.git'
    )
    expect(normalizeRecipeGitUrl('https://gitlab.com/team/node.git')).toBe(
      'https://gitlab.com/team/node.git'
    )
    expect(normalizeRecipeGitUrl('file:///tmp/local-repo')).toBeNull()
  })

  it('builds app-agnostic bundles preserving target pluginId and extension directory for SD WebUI and ComfyUI', () => {
    const comfyRecipe = buildAppBundleRecipe(torchAppEnv, sampleForm)
    expect(comfyRecipe.pluginId).toBe('comfyui')
    expect(JSON.stringify(comfyRecipe.install?.steps)).toContain(
      '${installPath}/custom_nodes/ComfyUI-Manager'
    )

    const sdRecipe = buildAppBundleRecipe(sdWebuiEnv, sampleForm)
    expect(sdRecipe.pluginId).toBe('sd-webui')
    expect(JSON.stringify(sdRecipe.install?.steps)).toContain(
      '${installPath}/extensions/sd-webui-controlnet'
    )
    expect(sdRecipe.apply?.target?.gitRemote).toBe(
      '${gitBase}/AUTOMATIC1111/stable-diffusion-webui.git'
    )
  })

  it('omits PyTorch backend variables and constraints for non-Torch Python applications', () => {
    const plainRecipe = buildAppBundleRecipe(plainPythonEnv, sampleForm)
    expect(plainRecipe.pluginId).toBe('custom-tool')
    expect(plainRecipe.variables?.map((v) => v.id)).toEqual(['gitBase', 'pipIndex'])
    expect(JSON.stringify(plainRecipe.install?.steps)).not.toContain('torch==')

    const standalone = buildStandaloneRecipeFile(plainRecipe, {
      author: 'Tester',
      description: 'Desc',
      tags: ['Python'],
      icon: plainPythonEnv.icon,
      color: plainPythonEnv.color
    })
    expect(standalone.kanoRecipeBundle).toBe(1)
    expect(standalone.recipe.pluginId).toBe('custom-tool')

    const catalog = buildStaticMarketCatalog(plainRecipe, {
      author: 'Tester',
      description: 'Desc',
      tags: ['Python']
    })
    expect(JSON.parse(catalog.indexJson).items[0].pluginId).toBe('custom-tool')
  })
})
