import type { AcceleratorId, PluginPythonRuntimeFacts } from '@syncshio/kano-plugin-sdk'
import {
  DEFAULT_WHEEL_REPO_URL,
  matchManifestWheel,
  normalizeBaseUrl,
  resolveWheelAssetUrl,
  type KanoWheelsManifest
} from './manifest'

export type AcceleratorHostOs = 'windows' | 'linux' | 'macos'

export type AcceleratorStatus =
  'installed' | 'conflict' | 'available' | 'awaiting-wheel' | 'unsupported'

export interface AcceleratorCatalogContext {
  os: AcceleratorHostOs
  arch: string
  runtime: PluginPythonRuntimeFacts
  defaultIndexUrl?: string
  torchIndexBase?: string
  wheelRepoUrl?: string
  githubMirrorPrefix?: string
  manifest?: KanoWheelsManifest | null
}

export interface AcceleratorInstallStep {
  title: string
  args: string[]
}

export interface AcceleratorInstallPlan {
  id: AcceleratorId
  title: string
  uninstallFirst?: string[]
  steps: AcceleratorInstallStep[]
  successMessage: string
}

export interface AcceleratorCatalogItem {
  id: AcceleratorId
  name: string
  packageName: string
  summary: string
  status: AcceleratorStatus
  installedVersion?: string
  targetVersionHint?: string
  actionLabel?: string
  reason?: string
  warning?: string
  uninstallFirst?: string[]
  steps: AcceleratorInstallStep[]
  wheelUrl?: string
  wheelSha256?: string
  abiHint: string
  allowCustomWheel: boolean
}

export interface AcceleratorFingerprint {
  os: AcceleratorHostOs
  arch: string
  pythonVersion: string
  pythonMajor: number
  pythonMinor: number
  cpTag: string
  platformWheelTag: string
  abiTag: string
  abiSummary: string
  summaryLine: string
  torchFullVersion?: string
  torchMajor?: number
  torchMinor?: number
  torchMajorMinor?: string
  cudaTag?: string
  cudaMajor?: number
  torchBuildTag?: string
  hasCudaTorch: boolean
  hasCpuOnnxPackage: boolean
  hasOnnxConflict: boolean
  hasDevHeaders?: boolean
  missingDevHeadersWarning?: string
  onnxConflictWarning?: string
  packages: Record<string, string>
}

export interface AcceleratorCatalogResult {
  fingerprint: AcceleratorFingerprint
  items: AcceleratorCatalogItem[]
}

export const DEFAULT_TORCH_INDEX_BASE = 'https://download.pytorch.org/whl'
const DEFAULT_PYPI_SIMPLE_URL = 'https://pypi.org/simple'

const PACKAGE_TO_ACCELERATOR: Record<string, AcceleratorId> = {
  triton: 'triton',
  'triton-windows': 'triton',
  sageattention: 'sageattention',
  'onnxruntime-gpu': 'onnxruntime-gpu',
  insightface: 'insightface',
  xformers: 'xformers',
  'flash-attn': 'flash-attn',
  'flash-attention': 'flash-attn',
  nunchaku: 'nunchaku'
}

export function normalizePackageKey(name: string): string {
  return name.trim().toLowerCase().replace(/[_.]+/g, '-')
}

export function resolveAcceleratorId(packageOrModule?: string | null): AcceleratorId | null {
  if (!packageOrModule) return null
  return PACKAGE_TO_ACCELERATOR[normalizePackageKey(packageOrModule)] ?? null
}

function parseMajorMinor(version?: string): { major: number; minor: number } | undefined {
  if (!version) return undefined
  const match = /^(\d+)\.(\d+)/.exec(version.trim())
  if (!match) return undefined
  const major = Number(match[1])
  const minor = Number(match[2])
  return Number.isFinite(major) && Number.isFinite(minor) ? { major, minor } : undefined
}

function resolvePlatformWheelTag(os: AcceleratorHostOs, arch: string): string {
  if (os === 'windows') {
    return arch === 'arm64' ? 'win_arm64' : arch === 'amd64' ? 'win_amd64' : `win_${arch}`
  }
  if (os === 'linux') {
    return arch === 'arm64' ? 'linux_aarch64' : arch === 'amd64' ? 'linux_x86_64' : `linux_${arch}`
  }
  return arch === 'arm64' ? 'macosx_arm64' : arch === 'amd64' ? 'macosx_x86_64' : `macosx_${arch}`
}

function resolveInstalledTorchVersion(
  runtime: PluginPythonRuntimeFacts,
  packages: Record<string, string>
): string | undefined {
  const runtimeVer = runtime.torch?.version?.trim()
  const pkgVer = packages['torch']?.trim()
  if (runtimeVer && pkgVer) {
    if (pkgVer.includes('+') && !runtimeVer.includes('+')) return pkgVer
    return runtimeVer
  }
  return runtimeVer || pkgVer || undefined
}

function resolveTorchBuild(
  runtime: PluginPythonRuntimeFacts,
  torchFullVersion?: string
): { cudaTag?: string; cudaMajor?: number; buildTag?: string } {
  if (!torchFullVersion && !runtime.torch) return {}

  const localMatch = torchFullVersion ? /\+([A-Za-z0-9._-]+)/.exec(torchFullVersion) : null
  const localTag = localMatch?.[1]?.toLowerCase()

  if (localTag?.startsWith('cu')) {
    const cuMatch = /^cu(\d+)/.exec(localTag)
    const cudaTag = cuMatch ? `cu${cuMatch[1]}` : localTag
    const digits = cuMatch?.[1] ?? ''
    const cudaMajor = digits.length >= 3 ? Number(digits.slice(0, 2)) : Number(digits) || undefined
    return { cudaTag, cudaMajor, buildTag: cudaTag }
  }

  const rawCuda = runtime.torch?.cuda_version?.trim()
  if (rawCuda) {
    const parsed = parseMajorMinor(rawCuda)
    if (parsed) {
      const cudaTag = `cu${parsed.major}${parsed.minor}`
      return { cudaTag, cudaMajor: parsed.major, buildTag: cudaTag }
    }
  }

  if (localTag?.startsWith('rocm') || runtime.torch?.hip_version?.trim()) {
    return { buildTag: 'rocm' }
  }
  if (localTag?.startsWith('xpu') || runtime.torch?.xpu_version?.trim()) {
    return { buildTag: 'xpu' }
  }
  if (localTag === 'cpu' || torchFullVersion) {
    return { buildTag: 'cpu' }
  }
  return {}
}

export function resolveAcceleratorFingerprint(
  context: Pick<AcceleratorCatalogContext, 'os' | 'arch' | 'runtime'>
): AcceleratorFingerprint {
  const os = context.os
  const arch = context.arch.trim().toLowerCase() || 'amd64'
  const env = context.runtime.environment

  const packages: Record<string, string> = {}
  for (const pkg of context.runtime.packages ?? []) {
    const key = normalizePackageKey(pkg.name)
    if (key && !(key in packages)) {
      packages[key] = pkg.version
    }
  }

  const parsedPy = parseMajorMinor(env?.version)
  const pythonMajor = env?.major && env.major > 0 ? env.major : (parsedPy?.major ?? 0)
  const pythonMinor =
    env?.major && env.major > 0 && env.minor >= 0 ? env.minor : (parsedPy?.minor ?? 0)
  const pythonVersion =
    env?.version?.trim() || (pythonMajor > 0 ? `${pythonMajor}.${pythonMinor}` : '')
  const cpTag = pythonMajor > 0 && pythonMinor > 0 ? `cp${pythonMajor}${pythonMinor}` : ''
  const platformWheelTag = resolvePlatformWheelTag(os, arch)
  const abiTag = cpTag ? `${cpTag}-${cpTag}-${platformWheelTag}` : platformWheelTag

  const torchFullVersion = resolveInstalledTorchVersion(context.runtime, packages)
  const parsedTorch = parseMajorMinor(torchFullVersion)
  const torchMajor = parsedTorch?.major
  const torchMinor = parsedTorch?.minor
  const torchMajorMinor =
    torchMajor !== undefined && torchMinor !== undefined ? `${torchMajor}.${torchMinor}` : undefined

  const {
    cudaTag,
    cudaMajor,
    buildTag: torchBuildTag
  } = resolveTorchBuild(context.runtime, torchFullVersion)
  const hasCudaTorch = Boolean(cudaTag)

  const abiSummary = [
    cpTag || (pythonVersion ? `py${pythonVersion}` : 'python'),
    torchMajorMinor ? `torch ${torchMajorMinor}` : '未装 torch',
    cudaTag || torchBuildTag,
    platformWheelTag
  ]
    .filter(Boolean)
    .join(' · ')

  const osLabel = os === 'windows' ? 'Windows' : os === 'macos' ? 'macOS' : 'Linux'
  const summaryLine = [
    `${osLabel} ${arch}`,
    pythonVersion ? `Python ${pythonVersion}${cpTag ? ` (${cpTag})` : ''}` : 'Python 未知版本',
    torchFullVersion
      ? `PyTorch ${torchFullVersion}${!torchFullVersion.includes('+') && cudaTag ? ` (${cudaTag})` : ''}`
      : '未检测到 PyTorch'
  ].join(' · ')

  const onnxUseCuda = context.runtime.onnxruntime?.use_cuda
  const hasCpuOnnxPackage = Boolean(packages['onnxruntime'])
  const hasOnnxConflict =
    hasCudaTorch &&
    (os === 'windows' || os === 'linux') &&
    (hasCpuOnnxPackage || onnxUseCuda === false)

  const rawDevHeaders = context.runtime.metadata?.has_dev_headers
  const hasDevHeaders = typeof rawDevHeaders === 'boolean' ? rawDevHeaders : undefined

  const missingDevHeadersWarning =
    hasDevHeaders === false && os !== 'macos'
      ? os === 'windows'
        ? '当前便携环境缺少 include/Python.h 与 libs 开发文件，Triton 与 SageAttention 运行期编译可能失败；建议切换或创建 Kano 托管虚拟环境。'
        : '当前环境缺少 Python.h 开发头文件，Triton 与 SageAttention 运行期即时编译可能失败。'
      : undefined

  const onnxConflictWarning = hasOnnxConflict
    ? hasCpuOnnxPackage
      ? '检测到互斥的 CPU 版 onnxruntime，会导致人脸与姿态预处理器回退 CPU；建议替换为 GPU 版。'
      : '当前 ONNX Runtime 未启用 CUDA 支持，建议替换为 GPU 版。'
    : undefined

  return {
    os,
    arch,
    pythonVersion,
    pythonMajor,
    pythonMinor,
    cpTag,
    platformWheelTag,
    abiTag,
    abiSummary,
    summaryLine,
    torchFullVersion,
    torchMajor,
    torchMinor,
    torchMajorMinor,
    cudaTag,
    cudaMajor,
    torchBuildTag,
    hasCudaTorch,
    hasCpuOnnxPackage,
    hasOnnxConflict,
    hasDevHeaders,
    missingDevHeadersWarning,
    onnxConflictWarning,
    packages
  }
}

function buildIndexArgs(
  defaultIndexUrl: string | undefined,
  torchIndexBase: string,
  fingerprint: AcceleratorFingerprint,
  includeTorchExtraIndex: boolean
): string[] {
  const args: string[] = []
  const trimmed = defaultIndexUrl?.trim()
  if (trimmed) args.push('--index-url', trimmed)
  if (
    includeTorchExtraIndex &&
    fingerprint.cudaTag &&
    fingerprint.torchFullVersion?.includes('+')
  ) {
    const torchUrl = `${torchIndexBase}/${fingerprint.cudaTag}`
    if (trimmed !== torchUrl) args.push('--extra-index-url', torchUrl)
  }
  return args
}

/**
 * Maps installed PyTorch 2.x minor versions to the exact compatible `triton-windows` release series.
 */
export function resolveTritonWindowsSpec(fingerprint: AcceleratorFingerprint): string {
  if (fingerprint.torchMajor === 2 && fingerprint.torchMinor !== undefined) {
    const m = fingerprint.torchMinor
    if (m <= 6) return 'triton-windows<3.3'
    if (m === 7) return 'triton-windows>=3.3,<3.4'
    if (m === 8) return 'triton-windows>=3.4,<3.5'
    if (m === 9) return 'triton-windows>=3.5,<3.6'
    if (m === 10 || m === 11) return 'triton-windows>=3.6,<3.7'
    if (m === 12 || m === 13) return 'triton-windows>=3.7,<3.8'
    if (m === 14) return 'triton-windows>=3.8,<3.9'
    return 'triton-windows>=3.9'
  }
  return 'triton-windows'
}

function resolveOnnxRuntimeGpuSpec(fingerprint: AcceleratorFingerprint): string {
  if (fingerprint.cudaMajor !== undefined) {
    if (fingerprint.cudaMajor <= 12) return 'onnxruntime-gpu<1.27'
    if (fingerprint.cudaMajor >= 13) return 'onnxruntime-gpu>=1.27'
  }
  return 'onnxruntime-gpu'
}

export function buildAcceleratorCatalog(
  context: AcceleratorCatalogContext
): AcceleratorCatalogResult {
  const fingerprint = resolveAcceleratorFingerprint(context)
  const defaultIndexUrl = context.defaultIndexUrl?.trim() || undefined
  const torchIndexBase = normalizeBaseUrl(context.torchIndexBase, DEFAULT_TORCH_INDEX_BASE)
  const wheelRepoUrl = normalizeBaseUrl(context.wheelRepoUrl, DEFAULT_WHEEL_REPO_URL)
  const mirrorPrefix = context.githubMirrorPrefix?.trim() || undefined
  const {
    os,
    arch,
    cpTag,
    packages,
    hasCudaTorch,
    torchFullVersion,
    torchMajorMinor,
    cudaTag,
    abiSummary
  } = fingerprint

  const devHeaderNote =
    fingerprint.hasDevHeaders === false && os !== 'macos'
      ? '当前环境缺少 Python.h / libs 开发文件，运行期 JIT 编译可能失败回退'
      : undefined

  // 1. Triton / Triton-Windows
  const tritonItem = ((): AcceleratorCatalogItem => {
    const packageName = os === 'windows' ? 'triton-windows' : 'triton'
    const summary =
      os === 'windows'
        ? 'Windows 原生适配版 Triton 编译器（内置精简工具链），支撑 SageAttention 与 torch.compile'
        : 'OpenAI GPU 内核即时编译器，支撑 torch.compile 与 SageAttention'

    if (os === 'macos') {
      return packages['triton']
        ? {
            id: 'triton',
            name: 'Triton',
            packageName,
            summary,
            status: 'installed',
            installedVersion: packages['triton'],
            steps: [],
            abiHint: abiSummary,
            allowCustomWheel: false
          }
        : {
            id: 'triton',
            name: 'Triton',
            packageName,
            summary,
            status: 'unsupported',
            reason: 'Triton 仅支持 Linux 与 Windows NVIDIA CUDA 环境',
            steps: [],
            abiHint: abiSummary,
            allowCustomWheel: false
          }
    }

    if (os === 'linux') {
      const linuxTritonPkg = packages['triton']
        ? { name: 'triton', version: packages['triton'] }
        : packages['pytorch-triton-rocm']
          ? { name: 'pytorch-triton-rocm', version: packages['pytorch-triton-rocm'] }
          : null
      if (linuxTritonPkg) {
        return {
          id: 'triton',
          name: 'Triton',
          packageName: linuxTritonPkg.name,
          summary,
          status: 'installed',
          installedVersion: linuxTritonPkg.version,
          warning: devHeaderNote,
          steps: [],
          abiHint: abiSummary,
          allowCustomWheel: true
        }
      }
      if (!hasCudaTorch) {
        return {
          id: 'triton',
          name: 'Triton',
          packageName,
          summary,
          status: 'unsupported',
          reason: torchFullVersion ? '当前 PyTorch 非 CUDA 构建' : '请先安装 CUDA 版 PyTorch',
          steps: [],
          abiHint: abiSummary,
          allowCustomWheel: false
        }
      }
      return {
        id: 'triton',
        name: 'Triton',
        packageName,
        summary,
        status: 'available',
        actionLabel: '安装',
        warning: devHeaderNote,
        steps: [
          {
            title: '安装 Triton',
            args: [
              'triton',
              ...(torchFullVersion ? [`torch==${torchFullVersion}`] : []),
              '--only-binary',
              'triton',
              ...buildIndexArgs(defaultIndexUrl, torchIndexBase, fingerprint, true)
            ]
          }
        ],
        abiHint: abiSummary,
        allowCustomWheel: true
      }
    }

    // Windows
    const hasResidualTriton = Boolean(packages['triton'])
    const winVer = packages['triton-windows']
    if (winVer && !hasResidualTriton) {
      return {
        id: 'triton',
        name: 'Triton (Windows)',
        packageName,
        summary,
        status: 'installed',
        installedVersion: winVer,
        warning: devHeaderNote,
        steps: [],
        abiHint: abiSummary,
        allowCustomWheel: true
      }
    }

    if (!hasCudaTorch || arch !== 'amd64') {
      return {
        id: 'triton',
        name: 'Triton (Windows)',
        packageName,
        summary,
        status: 'unsupported',
        reason: !hasCudaTorch
          ? torchFullVersion
            ? '当前 PyTorch 非 CUDA 构建'
            : '请先安装 CUDA 版 PyTorch'
          : 'triton-windows 仅支持 Windows amd64',
        steps: [],
        abiHint: abiSummary,
        allowCustomWheel: false
      }
    }

    if (
      fingerprint.pythonMajor !== 3 ||
      fingerprint.pythonMinor < 10 ||
      fingerprint.pythonMinor > 13
    ) {
      return {
        id: 'triton',
        name: 'Triton (Windows)',
        packageName,
        summary,
        status: 'awaiting-wheel',
        reason: `PyPI 预编译 triton-windows 当前覆盖 Python 3.10–3.13（当前为 ${fingerprint.pythonVersion || '未知'}）`,
        warning: devHeaderNote,
        steps: [],
        abiHint: abiSummary,
        allowCustomWheel: true
      }
    }

    const spec = resolveTritonWindowsSpec(fingerprint)
    const args = [
      spec,
      ...(torchFullVersion ? [`torch==${torchFullVersion}`] : []),
      ...(hasResidualTriton && winVer ? ['--reinstall-package', 'triton-windows'] : []),
      '--only-binary',
      'triton-windows',
      ...buildIndexArgs(defaultIndexUrl, torchIndexBase, fingerprint, true)
    ]

    if (hasResidualTriton) {
      return {
        id: 'triton',
        name: 'Triton (Windows)',
        packageName,
        summary,
        status: 'conflict',
        actionLabel: '清理并安装',
        reason: '检测到残留同名 triton 包与 Windows 环境冲突，将先自动移除再安装 triton-windows',
        warning: devHeaderNote,
        uninstallFirst: ['triton'],
        steps: [{ title: `安装 ${spec}`, args }],
        abiHint: abiSummary,
        allowCustomWheel: true
      }
    }

    return {
      id: 'triton',
      name: 'Triton (Windows)',
      packageName,
      summary,
      status: 'available',
      actionLabel: '安装',
      targetVersionHint: spec,
      warning: devHeaderNote,
      steps: [{ title: `安装 ${spec}`, args }],
      abiHint: abiSummary,
      allowCustomWheel: true
    }
  })()

  // 2. SageAttention (prefers 2.x native wheel from kano-wheels manifest, seamlessly falls back to 1.0.6 universal wheel)
  const sageItem = ((): AcceleratorCatalogItem => {
    const summary = '量化注意力加速库，显著提升视频与高分辨率扩散生成速度'
    if (packages['sageattention']) {
      return {
        id: 'sageattention',
        name: 'SageAttention',
        packageName: 'sageattention',
        summary,
        status: 'installed',
        installedVersion: packages['sageattention'],
        warning: devHeaderNote,
        steps: [],
        abiHint: abiSummary,
        allowCustomWheel: os !== 'macos'
      }
    }

    if (os === 'macos' || !hasCudaTorch || !torchFullVersion) {
      return {
        id: 'sageattention',
        name: 'SageAttention',
        packageName: 'sageattention',
        summary,
        status: 'unsupported',
        reason:
          os === 'macos'
            ? 'SageAttention 仅支持 Linux 与 Windows NVIDIA CUDA 环境'
            : torchFullVersion
              ? '当前 PyTorch 非 CUDA 构建'
              : '请先安装 CUDA 版 PyTorch',
        steps: [],
        abiHint: abiSummary,
        allowCustomWheel: false
      }
    }

    const tritonReady = tritonItem.status === 'installed'
    if (!tritonReady && !tritonItem.steps.length) {
      return {
        id: 'sageattention',
        name: 'SageAttention',
        packageName: 'sageattention',
        summary,
        status: 'awaiting-wheel',
        reason: '需要先为当前 Python 版本准备兼容的 Triton 环境',
        warning: devHeaderNote,
        steps: [],
        abiHint: abiSummary,
        allowCustomWheel: true
      }
    }

    const manifestEntry = matchManifestWheel(context.manifest, {
      pkg: 'sageattention',
      os,
      arch,
      cpTag,
      torchMajorMinor,
      cudaTag
    })
    const resolvedAsset = manifestEntry
      ? resolveWheelAssetUrl(manifestEntry, context.manifest?.repoUrl || wheelRepoUrl, mirrorPrefix)
      : null

    const sageStep: AcceleratorInstallStep = resolvedAsset
      ? {
          title: `安装预编译 SageAttention ${manifestEntry!.version}`,
          args: [
            resolvedAsset.installSpec,
            `torch==${torchFullVersion}`,
            '--only-binary',
            'sageattention',
            ...buildIndexArgs(defaultIndexUrl, torchIndexBase, fingerprint, true)
          ]
        }
      : {
          title: '安装 SageAttention 通用版 (1.0.6)',
          args: [
            'sageattention==1.0.6',
            `torch==${torchFullVersion}`,
            '--no-build-isolation',
            '--only-binary',
            'sageattention',
            ...buildIndexArgs(defaultIndexUrl, torchIndexBase, fingerprint, true)
          ]
        }

    const steps = tritonReady ? [sageStep] : [...tritonItem.steps, sageStep]
    const versionLabel = resolvedAsset
      ? `原生预编译 v${manifestEntry!.version}`
      : '通用免编译版 v1.0.6'

    return {
      id: 'sageattention',
      name: 'SageAttention',
      packageName: 'sageattention',
      summary,
      status: tritonItem.uninstallFirst?.length ? 'conflict' : 'available',
      actionLabel: '安装',
      targetVersionHint: versionLabel,
      reason: tritonReady
        ? undefined
        : `将自动先补齐 ${tritonItem.packageName}，再安装 ${versionLabel}`,
      warning: devHeaderNote,
      uninstallFirst: tritonItem.uninstallFirst ? [...tritonItem.uninstallFirst] : undefined,
      steps,
      wheelUrl: resolvedAsset?.rawUrl,
      wheelSha256: manifestEntry?.sha256,
      abiHint: abiSummary,
      allowCustomWheel: true
    }
  })()

  // 3. ONNX Runtime GPU
  const ortItem = ((): AcceleratorCatalogItem => {
    const summary = '为 DWPose、人脸检测与抠图预处理器提供 CUDA 推理加速'
    const hasCpuPkg = Boolean(packages['onnxruntime'])
    const hasGpuPkg = Boolean(packages['onnxruntime-gpu'])
    const ortUseCuda = context.runtime.onnxruntime?.use_cuda

    if (os === 'macos' || !hasCudaTorch) {
      return hasGpuPkg && ortUseCuda !== false
        ? {
            id: 'onnxruntime-gpu',
            name: 'ONNX Runtime GPU',
            packageName: 'onnxruntime-gpu',
            summary,
            status: 'installed',
            installedVersion: packages['onnxruntime-gpu'],
            steps: [],
            abiHint: abiSummary,
            allowCustomWheel: false
          }
        : {
            id: 'onnxruntime-gpu',
            name: 'ONNX Runtime GPU',
            packageName: 'onnxruntime-gpu',
            summary,
            status: 'unsupported',
            reason:
              os === 'macos'
                ? 'ONNX Runtime CUDA 加速仅支持 Linux 与 Windows'
                : '需要 CUDA 版 PyTorch / NVIDIA 环境',
            steps: [],
            abiHint: abiSummary,
            allowCustomWheel: false
          }
    }

    const ortSpec = resolveOnnxRuntimeGpuSpec(fingerprint)
    const indexArgs = buildIndexArgs(defaultIndexUrl, torchIndexBase, fingerprint, false)

    if (hasCpuPkg || ortUseCuda === false) {
      return {
        id: 'onnxruntime-gpu',
        name: 'ONNX Runtime GPU',
        packageName: 'onnxruntime-gpu',
        summary,
        status: 'conflict',
        actionLabel: '替换为 GPU 版',
        targetVersionHint: ortSpec !== 'onnxruntime-gpu' ? ortSpec : undefined,
        reason: hasCpuPkg
          ? '检测到互斥的 CPU 版 onnxruntime，将先卸载再安装匹配的 GPU 版本'
          : '当前 ONNX Runtime 未启用 CUDA，将重装为 GPU 版本',
        uninstallFirst: ['onnxruntime'],
        steps: [
          {
            title: `安装 ${ortSpec}`,
            args: [
              ortSpec,
              ...(hasGpuPkg ? ['--reinstall-package', 'onnxruntime-gpu'] : []),
              '--only-binary',
              ':all:',
              ...indexArgs
            ]
          }
        ],
        abiHint: abiSummary,
        allowCustomWheel: true
      }
    }

    if (hasGpuPkg || ortUseCuda === true) {
      return {
        id: 'onnxruntime-gpu',
        name: 'ONNX Runtime GPU',
        packageName: 'onnxruntime-gpu',
        summary,
        status: 'installed',
        installedVersion:
          packages['onnxruntime-gpu'] || context.runtime.onnxruntime?.version || '已启用',
        steps: [],
        abiHint: abiSummary,
        allowCustomWheel: true
      }
    }

    return {
      id: 'onnxruntime-gpu',
      name: 'ONNX Runtime GPU',
      packageName: 'onnxruntime-gpu',
      summary,
      status: 'available',
      actionLabel: '安装',
      targetVersionHint: ortSpec !== 'onnxruntime-gpu' ? ortSpec : undefined,
      steps: [
        {
          title: `安装 ${ortSpec}`,
          args: [ortSpec, '--only-binary', ':all:', ...indexArgs]
        }
      ],
      abiHint: abiSummary,
      allowCustomWheel: true
    }
  })()

  // 4. InsightFace (uses kano-wheels manifest on Windows to avoid VS C++ build; PyPI --only-binary on Unix)
  const insightfaceItem = ((): AcceleratorCatalogItem => {
    const summary = '人脸检测与特征提取库（IPAdapter FaceID、PuLID、ReActor 常用依赖）'
    if (packages['insightface']) {
      return {
        id: 'insightface',
        name: 'InsightFace',
        packageName: 'insightface',
        summary,
        status: 'installed',
        installedVersion: packages['insightface'],
        steps: [],
        abiHint: abiSummary,
        allowCustomWheel: true
      }
    }

    const needOnnx = !packages['onnx']
    const hasAnyOrt = Boolean(packages['onnxruntime-gpu'] || packages['onnxruntime'])
    const companionOrt =
      !hasAnyOrt && (os === 'windows' || os === 'linux') && hasCudaTorch
        ? resolveOnnxRuntimeGpuSpec(fingerprint)
        : !hasAnyOrt
          ? 'onnxruntime'
          : undefined
    const companionOrtPkgName = companionOrt?.startsWith('onnxruntime-gpu')
      ? 'onnxruntime-gpu'
      : companionOrt
    const indexArgs = buildIndexArgs(defaultIndexUrl, torchIndexBase, fingerprint, false)

    const manifestEntry = matchManifestWheel(context.manifest, {
      pkg: 'insightface',
      os,
      arch,
      cpTag,
      torchMajorMinor,
      cudaTag
    })
    const resolvedAsset = manifestEntry
      ? resolveWheelAssetUrl(manifestEntry, context.manifest?.repoUrl || wheelRepoUrl, mirrorPrefix)
      : null

    if (resolvedAsset) {
      return {
        id: 'insightface',
        name: 'InsightFace',
        packageName: 'insightface',
        summary,
        status: 'available',
        actionLabel: '安装',
        targetVersionHint: `预编译 v${manifestEntry!.version}`,
        steps: [
          {
            title: `安装预编译 InsightFace ${manifestEntry!.version}`,
            args: [
              resolvedAsset.installSpec,
              ...(needOnnx ? ['onnx'] : []),
              ...(companionOrt ? [companionOrt] : []),
              '--only-binary',
              'insightface',
              '--only-binary',
              'onnx',
              ...(companionOrtPkgName ? ['--only-binary', companionOrtPkgName] : []),
              ...indexArgs
            ]
          }
        ],
        wheelUrl: resolvedAsset.rawUrl,
        wheelSha256: manifestEntry?.sha256,
        abiHint: abiSummary,
        allowCustomWheel: true
      }
    }

    if (os !== 'windows') {
      return {
        id: 'insightface',
        name: 'InsightFace',
        packageName: 'insightface',
        summary,
        status: 'available',
        actionLabel: '安装',
        steps: [
          {
            title: '安装 InsightFace',
            args: [
              'insightface',
              ...(needOnnx ? ['onnx'] : []),
              ...(companionOrt ? [companionOrt] : []),
              '--only-binary',
              'insightface',
              '--only-binary',
              'onnx',
              ...(companionOrtPkgName ? ['--only-binary', companionOrtPkgName] : []),
              ...indexArgs
            ]
          }
        ],
        abiHint: abiSummary,
        allowCustomWheel: true
      }
    }

    return {
      id: 'insightface',
      name: 'InsightFace',
      packageName: 'insightface',
      summary,
      status: 'awaiting-wheel',
      reason: `等待预编译仓库发布匹配 ${cpTag || '当前 Python'} · ${fingerprint.platformWheelTag} 的 InsightFace 轮子（禁止裸跑 MSVC 源码硬编）`,
      steps: [],
      abiHint: abiSummary,
      allowCustomWheel: true
    }
  })()

  // 5. xFormers
  const xformersItem = ((): AcceleratorCatalogItem => {
    const summary = 'Meta 注意力与显存优化算子库，兼容特定工作流与自定义节点'
    if (packages['xformers']) {
      return {
        id: 'xformers',
        name: 'xFormers',
        packageName: 'xformers',
        summary,
        status: 'installed',
        installedVersion: packages['xformers'],
        steps: [],
        abiHint: abiSummary,
        allowCustomWheel: os !== 'macos'
      }
    }

    if (os === 'macos' || !torchFullVersion || !cudaTag) {
      return {
        id: 'xformers',
        name: 'xFormers',
        packageName: 'xformers',
        summary,
        status: 'unsupported',
        reason:
          os === 'macos'
            ? 'xFormers 仅支持 Linux 与 Windows NVIDIA CUDA 环境'
            : !torchFullVersion
              ? '请先安装 CUDA 版 PyTorch'
              : '当前 PyTorch 无 CUDA 构建标记',
        steps: [],
        abiHint: abiSummary,
        allowCustomWheel: os !== 'macos'
      }
    }

    const torchWheelIndex = `${torchIndexBase}/${cudaTag}`
    const fallbackIndex = defaultIndexUrl || DEFAULT_PYPI_SIMPLE_URL

    return {
      id: 'xformers',
      name: 'xFormers',
      packageName: 'xformers',
      summary,
      status: 'available',
      actionLabel: '安装',
      targetVersionHint: cudaTag,
      steps: [
        {
          title: `安装 xFormers (${cudaTag})`,
          args: [
            'xformers',
            `torch==${torchFullVersion}`,
            '--only-binary',
            'xformers',
            '--index-url',
            torchWheelIndex,
            ...(fallbackIndex !== torchWheelIndex ? ['--extra-index-url', fallbackIndex] : [])
          ]
        }
      ],
      abiHint: abiSummary,
      allowCustomWheel: true
    }
  })()

  // 6. FlashAttention & 7. Nunchaku (auto 1-click via kano-wheels manifest; strictly forbids source compile)
  const buildManifestBackedCudaExtension = (
    id: 'flash-attn' | 'nunchaku',
    name: string,
    summary: string
  ): AcceleratorCatalogItem => {
    if (packages[id]) {
      return {
        id,
        name,
        packageName: id,
        summary,
        status: 'installed',
        installedVersion: packages[id],
        steps: [],
        abiHint: abiSummary,
        allowCustomWheel: os !== 'macos'
      }
    }

    if (os === 'macos' || !hasCudaTorch || !torchFullVersion) {
      return {
        id,
        name,
        packageName: id,
        summary,
        status: 'unsupported',
        reason:
          os === 'macos'
            ? `${name} 仅支持 Linux 与 Windows NVIDIA CUDA 环境`
            : torchFullVersion
              ? '当前 PyTorch 非 CUDA 构建'
              : '请先安装 CUDA 版 PyTorch',
        steps: [],
        abiHint: abiSummary,
        allowCustomWheel: os !== 'macos'
      }
    }

    const manifestEntry = matchManifestWheel(context.manifest, {
      pkg: id,
      os,
      arch,
      cpTag,
      torchMajorMinor,
      cudaTag
    })
    const resolvedAsset = manifestEntry
      ? resolveWheelAssetUrl(manifestEntry, context.manifest?.repoUrl || wheelRepoUrl, mirrorPrefix)
      : null

    if (resolvedAsset) {
      return {
        id,
        name,
        packageName: id,
        summary,
        status: 'available',
        actionLabel: '安装',
        targetVersionHint: `预编译 v${manifestEntry!.version}`,
        steps: [
          {
            title: `安装预编译 ${name} ${manifestEntry!.version}`,
            args: [
              resolvedAsset.installSpec,
              `torch==${torchFullVersion}`,
              '--only-binary',
              id,
              ...buildIndexArgs(defaultIndexUrl, torchIndexBase, fingerprint, true)
            ]
          }
        ],
        wheelUrl: resolvedAsset.rawUrl,
        wheelSha256: manifestEntry?.sha256,
        abiHint: abiSummary,
        allowCustomWheel: true
      }
    }

    return {
      id,
      name,
      packageName: id,
      summary,
      status: 'awaiting-wheel',
      reason: `预编译仓库暂未收录 ${abiSummary} 的 ${name} 轮子（为防止长时间源码编译失败，可在仓库发布后一键安装或在技术信息中指定本地 .whl）`,
      steps: [],
      abiHint: abiSummary,
      allowCustomWheel: true
    }
  }

  const flashAttnItem = buildManifestBackedCudaExtension(
    'flash-attn',
    'FlashAttention',
    '高吞吐精确注意力 CUDA 原生扩展，自动匹配预编译仓库轮子'
  )

  const nunchakuItem = buildManifestBackedCudaExtension(
    'nunchaku',
    'Nunchaku',
    'SVDQuant 4-bit 扩散量化推理引擎（FLUX / Qwen-Image 低显存加速）'
  )

  return {
    fingerprint,
    items: [
      tritonItem,
      sageItem,
      ortItem,
      insightfaceItem,
      xformersItem,
      flashAttnItem,
      nunchakuItem
    ]
  }
}

export function toAcceleratorInstallPlan(
  item: AcceleratorCatalogItem
): AcceleratorInstallPlan | null {
  if (!item.steps.length) return null
  return {
    id: item.id,
    title: `${item.actionLabel || '安装'} ${item.name}`,
    uninstallFirst: item.uninstallFirst ? [...item.uninstallFirst] : undefined,
    steps: item.steps.map((step) => ({ title: step.title, args: [...step.args] })),
    successMessage: `${item.name} 已安装完成`
  }
}

export function buildCustomWheelPlan(
  item: AcceleratorCatalogItem,
  wheelTarget: string,
  context: AcceleratorCatalogContext
): { plan?: AcceleratorInstallPlan; error?: string } {
  const trimmed = wheelTarget.trim()
  if (!trimmed) {
    return { error: '请选择本地 .whl 文件或输入有效的 .whl 链接地址' }
  }
  if (trimmed.startsWith('-')) {
    return { error: '轮子路径或链接不能以连字符开头' }
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return { error: '仅支持 HTTP 或 HTTPS 协议的 .whl 地址' }
      }
      if (!parsed.pathname.toLowerCase().endsWith('.whl')) {
        return { error: '远程链接需指向 .whl 预编译轮子文件' }
      }
    } catch {
      return { error: '请输入格式有效的 .whl 链接地址' }
    }
  } else if (!trimmed.toLowerCase().endsWith('.whl')) {
    return { error: '请选择扩展名为 .whl 的预编译轮子文件' }
  }

  const fingerprint = resolveAcceleratorFingerprint(context)
  const torchIndexBase = normalizeBaseUrl(context.torchIndexBase, DEFAULT_TORCH_INDEX_BASE)
  const args = [
    trimmed,
    ...(fingerprint.torchFullVersion ? [`torch==${fingerprint.torchFullVersion}`] : []),
    '--only-binary',
    item.packageName,
    ...buildIndexArgs(context.defaultIndexUrl, torchIndexBase, fingerprint, true)
  ]

  return {
    plan: {
      id: item.id,
      title: `安装 ${item.name} (.whl)`,
      uninstallFirst: item.uninstallFirst ? [...item.uninstallFirst] : undefined,
      steps: [{ title: `安装 ${item.name} 预编译轮子`, args }],
      successMessage: `${item.name} 已从预编译轮子安装完成`
    }
  }
}

export function formatShellArg(value: string): string {
  return /^[A-Za-z0-9_@%+=:,./\\~#-]+$/.test(value) ? value : `"${value.replace(/"/g, '\\"')}"`
}
