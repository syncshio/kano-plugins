import type {
  AppInstance,
  GalleryDetails,
  GalleryLora,
  GalleryRoot,
  GallerySource,
  PluginApi
} from '@syncshio/kano-plugin-sdk'
import { parseShellArgs, resolvePath } from '@syncshio/kano-plugin-sdk/host'
import { readWebUIConfig } from './config'

function option(args: string[], flag: string) {
  let value: string | undefined
  for (const [i, arg] of args.entries()) {
    if (arg === flag) value = args[i + 1]
    if (arg.startsWith(flag + '=')) value = arg.slice(flag.length + 1)
  }
  return value
}

export function sdGallerySource(getApp: () => AppInstance, api: PluginApi): GallerySource {
  const app = getApp()
  const { args, error } = parseShellArgs(String(app.params.extraArgs ?? ''))
  const dataDir = option(args, '--data-dir')
  const base = dataDir ? resolvePath(app.path, dataDir) : app.path
  const root = resolvePath(base, 'outputs')
  const customConfig = option(args, '--ui-settings-file')
  const configPath = customConfig
    ? resolvePath(app.path, customConfig)
    : resolvePath(base, 'config.json')
  return {
    root,
    configPath,
    appId: app.id,
    appName: app.name,
    pluginId: 'sd-webui',
    openModelMarket(query: string) {
      return api.models?.openMarket(query, getApp().id)
    },
    describe: (metadata) => describeParameters(metadata.parameters ?? ''),
    async extraRoots() {
      if (error) throw new Error(error)
      const config = await readWebUIConfig(configPath, api)
      const paths: GalleryRoot[] = []
      const key = (path: string) => {
        const normalized = path
          .replaceAll('\\', '/')
          .replace(/\/\.\//g, '/')
          .replace(/\/+$/, '')
        return /^(?:[a-z]:|\/\/)/i.test(normalized) ? normalized.toLowerCase() : normalized
      }
      const seen = new Set([key(root)])
      function add(label: string, value: unknown) {
        if (typeof value !== 'string' || !value.trim()) return
        const path = resolvePath(app.path, value)
        if (seen.has(key(path))) return
        seen.add(key(path))
        paths.push({ label, path })
      }
      if (config.outdir_samples) add('生成图片', config.outdir_samples)
      else {
        add('文生图', config.outdir_txt2img_samples)
        add('图生图', config.outdir_img2img_samples)
        add('后期处理', config.outdir_extras_samples)
      }
      if (config.outdir_grids) add('网格图', config.outdir_grids)
      else {
        add('文生图网格', config.outdir_txt2img_grids)
        add('图生图网格', config.outdir_img2img_grids)
      }
      add('手动保存', config.outdir_save)
      add('图生图原图', config.outdir_init_images)
      return paths
    }
  }
}

const labels: Record<string, string> = {
  Steps: '步数',
  Sampler: '采样器',
  'Schedule type': '调度器',
  'CFG scale': 'CFG',
  'Distilled CFG Scale': '蒸馏 CFG',
  Seed: '种子',
  Size: '尺寸',
  'Denoising strength': '降噪强度',
  'Clip skip': 'CLIP 跳层',
  'Hires upscale': '高清放大',
  'Hires steps': '高清步数',
  'Hires upscaler': '放大算法',
  Refiner: 'Refiner',
  'Refiner switch at': 'Refiner 切换点'
}

export function describeParameters(raw: string): GalleryDetails {
  const trimmed = raw.trim()
  if (!trimmed) {
    return {
      sourceFormat: 'none',
      positive: '',
      negative: '',
      samples: [],
      models: [],
      loras: []
    }
  }
  const lines = trimmed.split(/\r?\n/)
  const settings = /^Steps:\s*\d+\s*(?:,|$)/i.test(lines.at(-1) ?? '') ? lines.pop()! : ''
  const divider = lines.findIndex((line) => /^Negative prompt:/i.test(line))
  const positive = (divider < 0 ? lines : lines.slice(0, divider)).join('\n').trim()
  const negative =
    divider < 0
      ? ''
      : lines
          .slice(divider)
          .join('\n')
          .replace(/^Negative prompt:\s*/i, '')
          .trim()
  const values: { label: string; value: string }[] = []
  const models: string[] = []
  const modelSeen = new Set<string>()
  const addModel = (value: string) => {
    const cleaned = value.trim()
    if (cleaned && !modelSeen.has(cleaned)) {
      modelSeen.add(cleaned)
      models.push(cleaned)
    }
  }
  const loraMap = new Map<string, GalleryLora>()
  const addLora = (name: string, weight?: string) => {
    const cleaned = name.trim()
    if (!cleaned) return
    const key = cleaned.toLowerCase()
    const existing = loraMap.get(key)
    if (existing) {
      if (!existing.weight && weight) existing.weight = weight.trim()
      return
    }
    loraMap.set(key, { name: cleaned, ...(weight?.trim() ? { weight: weight.trim() } : {}) })
  }

  for (const match of positive.matchAll(/<(?:lora|lyco):([^:>]+):([^>]+)>/gi)) {
    addLora(match[1], match[2])
  }

  for (const match of settings.matchAll(/(?:^|,)\s*([\w][\w /-]*):\s*("(?:\\.|[^"\\])*"|[^,]*)/g)) {
    const name = match[1].trim()
    let value = match[2].trim()
    if (value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1).replace(/\\(["\\])/g, '$1')
    }
    if (name === 'Model' && value) addModel(value)
    if (name === 'VAE' && value) addModel('vae/' + value)
    if (name === 'Refiner' && value) addModel(value)
    if (name === 'Lora hashes' && value) {
      for (const pair of value.split(',')) {
        const idx = pair.indexOf(':')
        if (idx > 0) addLora(pair.slice(0, idx))
      }
    }
    if (Object.hasOwn(labels, name) && value) values.push({ label: labels[name], value })
  }

  return {
    sourceFormat: 'sd-webui',
    positive,
    negative,
    samples: values.length ? [{ title: '生成参数', values }] : [],
    models,
    loras: [...loraMap.values()],
    raw: settings || undefined,
    rawMetadata: { parameters: trimmed }
  }
}
