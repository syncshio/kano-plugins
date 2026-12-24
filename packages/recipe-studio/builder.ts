import type {
  InstallRecipe,
  PluginApi,
  RecipeRecommendedModel,
  RecipeStep,
  RecipeStudioAppTarget,
  RecipeStudioModelDirOption
} from '@syncshio/kano-plugin-sdk'
import { resolvePath } from '@syncshio/kano-plugin-sdk/host'

export type RecipePlatform = InstallRecipe['platforms'][number]

export interface ScannedBundleExtension {
  id: string
  name: string
  path: string
  enabled: boolean
  isGitRepo: boolean
  gitRemoteUrl: string
  gitCommit: string
  gitBranch: string
  hasRequirements: boolean
  exportable: boolean
  warning?: string
}

export interface ScannedAppEnvironment {
  appId: string
  appName: string
  pluginId: string
  appPath: string
  baseDirectory: string
  extensionDirectory: string
  extensionLabel: string
  coreRemoteUrl: string
  coreCommit: string
  coreBranch: string
  usesPython: boolean
  hasRequirementsTxt: boolean
  pythonPath: string
  pythonVersion: string
  usesTorch: boolean
  torchVersion: string
  torchvisionVersion: string
  torchaudioVersion: string
  extensions: ScannedBundleExtension[]
  appParams: Record<string, unknown>
  modelDirectories: readonly RecipeStudioModelDirOption[]
  icon: string
  color: string
  defaultTags: string[]
  warnings: string[]
}

export interface RecipeStudioForm {
  id: string
  name: string
  version: string
  author: string
  description: string
  tags: string[]
  includeInstall: boolean
  includeApply: boolean
  includeParams: boolean
  platforms: RecipePlatform[]
  selectedExtensionIds: string[]
  recommendedModels: RecipeRecommendedModel[]
}

export interface StandaloneRecipeFile {
  kanoRecipeBundle: 1
  meta: {
    author: string
    description: string
    tags: string[]
    icon: string
    color: string
    updatedAt: string
  }
  recipe: InstallRecipe
}

export const DEFAULT_STUDIO_PLATFORMS: RecipePlatform[] = [
  { os: 'windows', arch: 'amd64' },
  { os: 'linux', arch: 'amd64' },
  { os: 'linux', arch: 'arm64' },
  { os: 'macos', arch: 'arm64', minVersion: '14.0' }
]

export const GENERIC_MODEL_DIRECTORIES: readonly RecipeStudioModelDirOption[] = [
  { label: 'models/checkpoints（基础模型）', value: 'checkpoints' },
  { label: 'models/diffusion_models（扩散模型）', value: 'diffusion_models' },
  { label: 'models/loras（LoRA）', value: 'loras' },
  { label: 'models/vae（VAE）', value: 'vae' },
  { label: 'models/text_encoders（文本编码器）', value: 'text_encoders' },
  { label: 'models/controlnet（ControlNet）', value: 'controlnet' },
  { label: 'models/upscale_models（放大模型）', value: 'upscale_models' },
  { label: 'models（通用模型根目录）', value: 'models' }
]

const MACHINE_LOCAL_PARAM_KEYS = new Set([
  'pythonPath',
  'nodePath',
  'executable',
  'model',
  'mmproj',
  'baseDirectory',
  'modelsDirectory',
  'outputDirectory',
  'inputDirectory',
  'tempDirectory',
  'userDirectory',
  'sharedModelDirectories',
  'snapshotBeforeUpdate',
  'apiKey'
])

export function formatPlatformLabel(platform: RecipePlatform): string {
  const osLabel =
    platform.os === 'windows'
      ? 'Windows'
      : platform.os === 'linux'
        ? 'Linux'
        : platform.os === 'macos'
          ? 'macOS'
          : platform.os
  const archLabel =
    platform.arch === 'amd64' ? 'x64' : platform.arch === 'arm64' ? 'ARM64' : platform.arch
  return platform.minVersion
    ? `${osLabel} ${archLabel} (${platform.minVersion}+)`
    : `${osLabel} ${archLabel}`
}

export function slugifyRecipeId(input: string, fallback = 'custom-app-bundle'): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned || fallback
}

export function stripLocalVersionSuffix(version?: string): string {
  if (!version) return ''
  const base = version.split('+')[0]?.trim() || ''
  return /^\d+\.\d+(?:\.\d+)?$/.test(base) ? base : ''
}

export function normalizePythonPatchVersion(version?: string): string {
  if (!version) return '3.12.9'
  const match = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(version)
  if (!match) return '3.12.9'
  return `${match[1]}.${match[2]}.${match[3] ?? '0'}`
}

/**
 * Converts GitHub HTTPS/SSH remotes into `${gitBase}/owner/repo.git` so exported
 * recipes work seamlessly with mirror variables. Keeps non-GitHub HTTP(S) remotes verbatim.
 */
export function normalizeRecipeGitUrl(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim()
  if (!trimmed) return null
  const ghSsh = /^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i.exec(trimmed)
  if (ghSsh) return `\${gitBase}/${ghSsh[1]}/${ghSsh[2]}.git`
  try {
    const parsed = new URL(trimmed)
    if (!['https:', 'http:'].includes(parsed.protocol)) return null
    if (parsed.username || parsed.password) return null
    if (parsed.hostname.toLowerCase() === 'github.com') {
      const parts = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/')
      if (parts.length >= 2) {
        const repo = parts[1].replace(/\.git$/i, '')
        return `\${gitBase}/${parts[0]}/${repo}.git`
      }
    }
    return parsed.href
  } catch {
    return null
  }
}

export function sanitizeExportParams(params?: Record<string, unknown>): Record<string, unknown> {
  if (!params) return {}
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(params)) {
    if (MACHINE_LOCAL_PARAM_KEYS.has(key)) continue
    if (value === undefined || value === null || value === '') continue
    if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
      out[key] = value
    }
  }
  return out
}

async function detectExtensionDirectory(
  api: PluginApi,
  baseDir: string,
  preferred?: string
): Promise<{ dir: string; label: string }> {
  if (preferred) {
    return {
      dir: preferred,
      label: preferred === 'custom_nodes' ? '自定义节点' : '扩展插件'
    }
  }
  for (const candidate of [
    { dir: 'custom_nodes', label: '自定义节点' },
    { dir: 'extensions', label: '扩展插件' }
  ]) {
    if (await api.fs.exists(resolvePath(baseDir, candidate.dir))) {
      return candidate
    }
  }
  return { dir: '', label: '扩展插件' }
}

async function detectPythonExecutable(
  api: PluginApi,
  appPath: string,
  explicit?: string
): Promise<string> {
  if (explicit?.trim()) return explicit.trim()
  const candidates = [
    resolvePath(appPath, '.kano/venv/Scripts/python.exe'),
    resolvePath(appPath, '.kano/venv/bin/python'),
    resolvePath(appPath, 'venv/Scripts/python.exe'),
    resolvePath(appPath, 'venv/bin/python')
  ]
  for (const candidate of candidates) {
    if (await api.fs.exists(candidate)) return candidate
  }
  return ''
}

export async function scanAppEnvironmentForRecipe(
  api: PluginApi,
  target: RecipeStudioAppTarget
): Promise<ScannedAppEnvironment> {
  const warnings: string[] = []
  const baseDirectory = target.baseDirectory?.trim() || target.appPath
  const extInfo = await detectExtensionDirectory(api, baseDirectory, target.extensionDirectory)
  const extRoot = extInfo.dir ? resolvePath(baseDirectory, extInfo.dir) : ''

  const rawEntries = extRoot && (await api.fs.exists(extRoot)) ? await api.fs.listDir(extRoot) : []
  const extDirs = rawEntries.filter(
    (entry) =>
      entry.is_dir &&
      !entry.name.startsWith('.') &&
      entry.name !== '__pycache__' &&
      !entry.name.endsWith('.disabled')
  )

  const gitFlags = await Promise.all(
    extDirs.map(async (entry) => {
      const extPath = resolvePath(extRoot, entry.name)
      const [isGitRepo, hasRequirements] = await Promise.all([
        api.fs.exists(resolvePath(extPath, '.git')),
        api.fs.exists(resolvePath(extPath, 'requirements.txt'))
      ])
      return { entry, extPath, isGitRepo, hasRequirements }
    })
  )

  const repoPaths = [
    target.appPath,
    ...gitFlags.filter((item) => item.isGitRepo).map((item) => item.extPath)
  ]
  const batchGit = await api.git.batchGetRepoBasicInfo(repoPaths, true)
  const gitMap = new Map(
    batchGit.map((item) => [item.path.replaceAll('\\', '/').toLowerCase(), item])
  )

  const coreResult = gitMap.get(target.appPath.replaceAll('\\', '/').toLowerCase())
  const coreRemoteUrl = coreResult?.info?.remote_url || target.defaultRemoteUrl || ''
  const coreCommit = coreResult?.info?.current_commit?.hash || ''
  const coreBranch = coreResult?.info?.current_branch || 'main'
  if (!coreRemoteUrl) {
    warnings.push('未检测到应用主目录的 Git 远程地址，请在导出前确认主目录包含有效的远程 Git 源。')
  } else if (!coreCommit) {
    warnings.push('未检测到应用主目录 Git 提交号，克隆时将拉取默认分支。')
  }

  const [hasRequirementsTxt, pythonPath] = await Promise.all([
    api.fs.exists(resolvePath(target.appPath, 'requirements.txt')),
    detectPythonExecutable(api, target.appPath, target.pythonPath)
  ])

  let pythonVersion = '3.12.9'
  let torchVersion = ''
  let torchvisionVersion = ''
  let torchaudioVersion = ''

  if (pythonPath) {
    const runtimeFacts = await api.python.getRuntimeFacts(pythonPath).catch(() => null)
    if (runtimeFacts?.environment?.version) {
      pythonVersion = normalizePythonPatchVersion(runtimeFacts.environment.version)
    }
    const packages =
      runtimeFacts?.packages ?? (await api.python.listPackages(pythonPath).catch(() => []))
    for (const pkg of packages) {
      const key = pkg.name.toLowerCase().replace(/[-_.]+/g, '-')
      if (key === 'torch') torchVersion = stripLocalVersionSuffix(pkg.version)
      else if (key === 'torchvision') torchvisionVersion = stripLocalVersionSuffix(pkg.version)
      else if (key === 'torchaudio') torchaudioVersion = stripLocalVersionSuffix(pkg.version)
    }
    if (!torchVersion && runtimeFacts?.torch?.version) {
      torchVersion = stripLocalVersionSuffix(runtimeFacts.torch.version)
    }
  } else if (hasRequirementsTxt) {
    warnings.push('未配置 Python 解释器，已采用默认 Python 3.12.9 环境模板。')
  }

  const usesPython = Boolean(
    pythonPath || hasRequirementsTxt || gitFlags.some((g) => g.hasRequirements)
  )
  const usesTorch = Boolean(torchVersion)

  const extensions: ScannedBundleExtension[] = gitFlags
    .map(({ entry, extPath, isGitRepo, hasRequirements }) => {
      const info = gitMap.get(extPath.replaceAll('\\', '/').toLowerCase())?.info
      const gitRemoteUrl = info?.remote_url || ''
      const gitCommit = info?.current_commit?.hash || ''
      const gitBranch = info?.current_branch || ''
      const normalizedUrl = gitRemoteUrl ? normalizeRecipeGitUrl(gitRemoteUrl) : null
      let warning: string | undefined
      if (!isGitRepo) warning = '本地非 Git 目录，无法通过标准配方远程克隆'
      else if (!normalizedUrl) warning = '缺少可用的 HTTP(S) 远程仓库地址，无法导出'
      else if (!gitCommit) warning = '未读取到当前提交号，将拉取默认分支'

      return {
        id: entry.name,
        name: entry.name,
        path: extPath,
        enabled: true,
        isGitRepo,
        gitRemoteUrl,
        gitCommit,
        gitBranch,
        hasRequirements,
        exportable: Boolean(isGitRepo && normalizedUrl),
        warning
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))

  return {
    appId: target.appId,
    appName: target.appName,
    pluginId: target.pluginId,
    appPath: target.appPath,
    baseDirectory,
    extensionDirectory: extInfo.dir,
    extensionLabel: extInfo.label,
    coreRemoteUrl,
    coreCommit,
    coreBranch,
    usesPython,
    hasRequirementsTxt,
    pythonPath,
    pythonVersion,
    usesTorch,
    torchVersion,
    torchvisionVersion,
    torchaudioVersion,
    extensions,
    appParams: sanitizeExportParams(target.exportParams),
    modelDirectories: target.modelDirectories?.length
      ? target.modelDirectories
      : GENERIC_MODEL_DIRECTORIES,
    icon: target.icon || 'i-lucide-package',
    color: target.color || '#4A6CF7',
    defaultTags: target.defaultTags?.length ? [...target.defaultTags] : [target.appName, '整合包'],
    warnings
  }
}

function buildTorchPackages(env: ScannedAppEnvironment, suffix: string): string[] {
  const list = [`torch==${env.torchVersion}${suffix}`]
  if (env.torchvisionVersion) list.push(`torchvision==${env.torchvisionVersion}${suffix}`)
  if (env.torchaudioVersion) list.push(`torchaudio==${env.torchaudioVersion}${suffix}`)
  return list
}

function buildBundleSteps(
  env: ScannedAppEnvironment,
  form: RecipeStudioForm,
  mode: 'install' | 'apply'
): RecipeStep[] {
  const coreUrl = normalizeRecipeGitUrl(env.coreRemoteUrl)
  if (!coreUrl) {
    throw new Error('缺少有效的 HTTP(S) 或 GitHub 远程仓库地址，无法生成克隆步骤')
  }

  const steps: RecipeStep[] = []
  if (mode === 'install') {
    steps.push({
      type: 'git.clone',
      label: `克隆 ${env.appName}`,
      params: { url: coreUrl, path: '${installPath}' }
    })
  }
  if (env.coreCommit) {
    steps.push({
      type: 'git.checkout',
      label: `固定 ${env.appName} ${env.coreCommit.slice(0, 8)}`,
      params: {
        path: '${installPath}',
        ref: env.coreCommit,
        fetch: mode === 'apply'
      }
    })
  }

  const nonMacTorchConstraints = env.usesTorch ? buildTorchPackages(env, '+${backend}') : []
  const macTorchConstraints = env.usesTorch ? buildTorchPackages(env, '') : []

  if (env.usesPython) {
    steps.push({
      type: 'python.ensureEnvironment',
      label: `准备共享 Python ${env.pythonVersion} 与应用虚拟环境`,
      params: {
        ...(env.usesTorch ? { backend: '${backend}' } : {}),
        version: env.pythonVersion,
        source: `${form.id.trim()}@${form.version.trim()}`,
        app_path: '${installPath}',
        index: '${pipIndex}'
      }
    })

    if (env.usesTorch) {
      for (const backend of [
        { id: 'cu126', label: 'CUDA 12.6' },
        { id: 'cu130', label: 'CUDA 13.0' },
        { id: 'cpu', label: 'CPU' }
      ] as const) {
        steps.push({
          type: 'pip.install',
          label: `安装 PyTorch ${env.torchVersion}（${backend.label}）`,
          params: {
            python_path: '${managedPython}',
            packages: nonMacTorchConstraints,
            index: `\${torchIndex}/${backend.id}`
          },
          when: { varEquals: { var: 'backend', value: backend.id } }
        })
      }

      if (env.hasRequirementsTxt) {
        steps.push({
          type: 'pip.installRequirements',
          label: `安装 ${env.appName} 依赖并保留 PyTorch 版本`,
          params: {
            python_path: '${managedPython}',
            requirements_path: '${installPath}/requirements.txt',
            constraints: nonMacTorchConstraints,
            index: '${pipIndex}'
          },
          when: { not: { os: ['macos'] } }
        })
      }

      steps.push({
        type: 'pip.install',
        label: `安装 PyTorch ${env.torchVersion}（Apple Silicon CPU / MPS）`,
        params: {
          python_path: '${managedPython}',
          packages: macTorchConstraints,
          index: '${pipIndex}'
        },
        when: { os: ['macos'] }
      })

      if (env.hasRequirementsTxt) {
        steps.push({
          type: 'pip.installRequirements',
          label: `安装 ${env.appName} 依赖并保留 Apple Silicon PyTorch 版本`,
          params: {
            python_path: '${managedPython}',
            requirements_path: '${installPath}/requirements.txt',
            constraints: macTorchConstraints,
            index: '${pipIndex}'
          },
          when: { os: ['macos'] }
        })
      }
    } else if (env.hasRequirementsTxt) {
      steps.push({
        type: 'pip.installRequirements',
        label: `安装 ${env.appName} Python 依赖`,
        params: {
          python_path: '${managedPython}',
          requirements_path: '${installPath}/requirements.txt',
          index: '${pipIndex}'
        }
      })
    }
  }

  const selectedSet = new Set(form.selectedExtensionIds)
  const chosenExtensions = env.extensions.filter((ext) => ext.exportable && selectedSet.has(ext.id))
  const extSubdir = env.extensionDirectory || 'extensions'

  for (const ext of chosenExtensions) {
    const repoUrl = normalizeRecipeGitUrl(ext.gitRemoteUrl)
    if (!repoUrl) continue
    const extPath = `\${installPath}/${extSubdir}/${ext.id}`
    const groupSteps: RecipeStep[] = [
      {
        type: 'git.clone',
        label: `安装 ${ext.name}`,
        params: { url: repoUrl, path: extPath, if_missing: true }
      }
    ]
    if (ext.gitCommit) {
      groupSteps.push({
        type: 'git.checkout',
        label: `固定 ${ext.name} ${ext.gitCommit.slice(0, 8)}`,
        params: { path: extPath, ref: ext.gitCommit, fetch: mode === 'apply' }
      })
    }
    if (ext.hasRequirements && env.usesPython) {
      if (env.usesTorch) {
        groupSteps.push(
          {
            type: 'pip.installRequirements',
            label: `安装 ${ext.name} 依赖`,
            params: {
              python_path: '${managedPython}',
              requirements_path: `${extPath}/requirements.txt`,
              constraints: nonMacTorchConstraints,
              index: '${pipIndex}'
            },
            when: { not: { os: ['macos'] } }
          },
          {
            type: 'pip.installRequirements',
            label: `安装 ${ext.name} 依赖`,
            params: {
              python_path: '${managedPython}',
              requirements_path: `${extPath}/requirements.txt`,
              constraints: macTorchConstraints,
              index: '${pipIndex}'
            },
            when: { os: ['macos'] }
          }
        )
      } else {
        groupSteps.push({
          type: 'pip.installRequirements',
          label: `安装 ${ext.name} 依赖`,
          params: {
            python_path: '${managedPython}',
            requirements_path: `${extPath}/requirements.txt`,
            index: '${pipIndex}'
          }
        })
      }
    }
    steps.push({
      type: 'group',
      label: ext.name,
      steps: groupSteps
    })
  }

  return steps
}

export function buildAppBundleRecipe(
  env: ScannedAppEnvironment,
  form: RecipeStudioForm
): InstallRecipe {
  const id = form.id.trim()
  const name = form.name.trim()
  const version = form.version.trim()
  const pluginId = env.pluginId.trim()
  if (!id) throw new Error('请填写整合包 ID')
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(id))
    throw new Error('整合包 ID 只能包含字母、数字、点、下划线和连字符')
  if (!name) throw new Error('请填写整合包名称')
  if (!version || !/^\d+\.\d+\.\d+/.test(version))
    throw new Error('请填写符合语义化规范的版本号（如 1.0.0）')
  if (!pluginId) throw new Error('请指定目标应用插件 ID')
  if (!form.includeInstall && !form.includeApply) {
    throw new Error('请至少选择一种支持的安装方式（全新安装或应用到已有应用）')
  }
  if (!form.platforms.length) throw new Error('请至少选择一个目标平台')

  const coreUrl = normalizeRecipeGitUrl(env.coreRemoteUrl)
  if (!coreUrl) {
    throw new Error('缺少有效的远程 Git 仓库地址，无法生成可分享配方')
  }

  const result: NonNullable<InstallRecipe['install']>['result'] = {
    ...(env.usesPython ? { pythonPath: '${managedPython}' } : {}),
    ...(form.includeParams && Object.keys(env.appParams).length ? { params: env.appParams } : {})
  }

  const variables: NonNullable<InstallRecipe['variables']> = []
  if (env.usesTorch) {
    variables.push({
      id: 'backend',
      label: 'PyTorch 计算版本',
      type: 'select',
      default: 'cpu',
      defaultWhen: [
        {
          when: { and: [{ os: ['windows', 'linux'] }, { gpuVendor: ['nvidia'] }] },
          value: 'cu126'
        },
        {
          when: { os: ['macos'] },
          value: 'mps'
        }
      ],
      required: true,
      description:
        'Windows 与 Linux 检测到 NVIDIA 时默认 CUDA 12.6，也可切换 CUDA 13.0 或 CPU；macOS 使用 Apple Silicon MPS。',
      options: [
        { value: 'cu126', label: 'NVIDIA CUDA 12.6', when: { os: ['windows', 'linux'] } },
        { value: 'cu130', label: 'NVIDIA CUDA 13.0', when: { os: ['windows', 'linux'] } },
        { value: 'cpu', label: 'CPU', when: { os: ['windows', 'linux'] } },
        { value: 'mps', label: 'Apple Silicon（CPU / MPS）', when: { os: ['macos'] } }
      ]
    })
  }

  variables.push({
    id: 'gitBase',
    label: 'GitHub 仓库根地址',
    type: 'string',
    default: 'https://github.com',
    required: true
  })

  if (env.usesTorch) {
    variables.push({
      id: 'torchIndex',
      label: 'PyTorch Wheel 根地址',
      type: 'string',
      default: 'https://download.pytorch.org/whl',
      required: true
    })
  }

  if (env.usesPython) {
    variables.push({
      id: 'pipIndex',
      label: 'Python 包索引',
      type: 'string',
      default: 'https://pypi.org/simple',
      required: true
    })
  }

  const cleanedModels = form.recommendedModels
    .filter((m) => m.name.trim() && m.url.trim() && m.directory.trim())
    .map((m) => ({
      name: m.name.trim(),
      url: m.url.trim(),
      directory: m.directory.trim(),
      ...(m.filename?.trim() ? { filename: m.filename.trim() } : {}),
      ...(m.sha256?.trim() ? { sha256: m.sha256.trim() } : {}),
      ...(m.description?.trim() ? { description: m.description.trim() } : {})
    }))

  return {
    schemaVersion: 1,
    id,
    version,
    kind: 'bundle',
    name,
    pluginId,
    platforms: form.platforms,
    variables,
    ...(form.includeInstall
      ? { install: { steps: buildBundleSteps(env, form, 'install'), result } }
      : {}),
    ...(form.includeApply
      ? {
          apply: {
            steps: buildBundleSteps(env, form, 'apply'),
            result,
            target: { gitRemote: coreUrl }
          }
        }
      : {}),
    ...(cleanedModels.length ? { recommendedModels: cleanedModels } : {})
  }
}

export function summarizeBuiltSteps(recipe: InstallRecipe): string[] {
  const phase = recipe.install ?? recipe.apply
  if (!phase) return []
  const items: string[] = []
  for (const step of phase.steps) {
    if (step.type === 'group') {
      items.push(`${step.label}（${step.steps.length} 步）`)
    } else {
      items.push(step.label)
    }
  }
  return items
}

export function buildStandaloneRecipeFile(
  recipe: InstallRecipe,
  meta: { author: string; description: string; tags: string[]; icon?: string; color?: string }
): StandaloneRecipeFile {
  return {
    kanoRecipeBundle: 1,
    meta: {
      author: meta.author.trim() || '社区创作者',
      description: meta.description.trim() || `${recipe.name}（由整合包工坊导出）`,
      tags: meta.tags.map((t) => t.trim()).filter(Boolean),
      icon: meta.icon || 'i-lucide-package',
      color: meta.color || '#4A6CF7',
      updatedAt: new Date().toISOString().slice(0, 10)
    },
    recipe
  }
}

export function buildStaticMarketCatalog(
  recipe: InstallRecipe,
  meta: { author: string; description: string; tags: string[]; icon?: string; color?: string }
): { indexJson: string; recipeFilename: string; recipeJson: string } {
  const recipeFilename = `recipes/${recipe.id}.json`
  const catalog = {
    schemaVersion: 1,
    items: [
      {
        id: recipe.id,
        kind: recipe.kind,
        version: recipe.version,
        name: recipe.name,
        description: meta.description.trim() || `${recipe.name} 整合包`,
        author: meta.author.trim() || '社区创作者',
        icon: meta.icon || 'i-lucide-package',
        color: meta.color || '#4A6CF7',
        tags: meta.tags.map((t) => t.trim()).filter(Boolean),
        updatedAt: new Date().toISOString().slice(0, 10),
        pluginId: recipe.pluginId,
        recipe: recipeFilename
      }
    ]
  }
  return {
    indexJson: JSON.stringify(catalog, null, 2) + '\n',
    recipeFilename,
    recipeJson: JSON.stringify(recipe, null, 2) + '\n'
  }
}
