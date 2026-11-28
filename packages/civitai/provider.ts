import type {
  MarketModelFile,
  MarketModelItem,
  MarketModelVersion,
  ModelMarketContext,
  ModelMarketProvider,
  ModelMarketQuery,
  ModelType
} from '@syncshio/kano-plugin-sdk'

const ORIGIN = 'https://civitai.com'
const API = `${ORIGIN}/api/v1`
const types: Partial<Record<ModelType, string>> = {
  checkpoint: 'Checkpoint',
  lora: 'LORA',
  lycoris: 'LoCon',
  vae: 'VAE',
  embedding: 'TextualInversion',
  hypernetwork: 'Hypernetwork',
  controlnet: 'Controlnet',
  upscaler: 'Upscaler'
}
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}
function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}
function id(value: unknown): string {
  const result = typeof value === 'number' ? String(value) : str(value)
  if (!/^\d+$/.test(result)) throw new Error('Civitai 返回了无效的模型标识')
  return result
}
function strings(value: unknown): string[] {
  return list(value).filter((v): v is string => typeof v === 'string')
}

/** Convert untrusted platform HTML to plain text; never feed it into v-html. */
export function civitaiText(value: unknown): string {
  return str(value)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?\s*>|<\/(?:p|div|h[1-6]|li)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(
      /&(?:amp|lt|gt|quot|apos|nbsp);/g,
      (entity) =>
        ({
          '&amp;': '&',
          '&lt;': '<',
          '&gt;': '>',
          '&quot;': '"',
          '&apos;': "'",
          '&nbsp;': ' '
        })[entity] || entity
    )
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, code: string) => {
      const n = code.toLowerCase().startsWith('x') ? parseInt(code.slice(1), 16) : Number(code)
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Preserve structural markup for host DOMPurify rendering while stripping active tags. */
export function civitaiRichHtml(value: unknown): string | undefined {
  const raw = str(value)
    .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .trim()
  if (!raw || !/<[a-z][\s\S]*>/i.test(raw)) return undefined
  return raw
}
function https(value: unknown): string {
  try {
    const url = new URL(str(value))
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''
  } catch {
    return ''
  }
}
export function civitaiPreviewUrl(value: unknown): string {
  const source = https(value)
  if (!source) return ''
  const url = new URL(source)
  if (url.hostname === 'image.civitai.com') {
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts.length >= 4) {
      // Keep one derivative for both cards and the 420px detail preview.
      url.pathname = `/${parts[0]}/${parts[1]}/anim=false,width=450,optimized=true/preview.jpeg`
    }
  }
  return url.href
}
function previews(value: unknown): string[] {
  return [
    ...new Set(
      list(value)
        .filter((image) => {
          const r = record(image)
          return (
            r.type !== 'video' &&
            r.nsfw !== true &&
            (!r.nsfwLevel || r.nsfwLevel === 'None' || r.nsfwLevel === 1)
          )
        })
        .map((image) => civitaiPreviewUrl(record(image).url))
        .filter(Boolean)
    )
  ]
}
function file(value: unknown): MarketModelFile {
  const r = record(value)
  return {
    id: id(r.id),
    name: str(r.name),
    size: count(r.sizeKB ?? r.sizeKb) * 1024,
    format: str(record(r.metadata).format) || str(r.type) || '未知格式',
    primary: r.primary === true,
    downloadable: !!https(r.downloadUrl),
    sha256: str(record(r.hashes).SHA256) || undefined,
    metadata: record(r.metadata)
  }
}
export function normalizeCivitaiVersion(value: unknown): MarketModelVersion {
  const r = record(value)
  const changelogHtml = civitaiRichHtml(r.description)
  return {
    id: id(r.id),
    name: str(r.name) || '未命名版本',
    baseModel: str(r.baseModel),
    createdAt: str(r.publishedAt) || str(r.createdAt),
    changelog: civitaiText(r.description),
    ...(changelogHtml ? { changelogHtml } : {}),
    triggerWords: strings(r.trainedWords),
    thumbnails: previews(r.images),
    files: list(r.files)
      .map(file)
      .sort((a, b) => Number(!!b.primary) - Number(!!a.primary) || a.name.localeCompare(b.name))
  }
}
export function normalizeCivitaiModel(value: unknown): MarketModelItem {
  const r = record(value)
  const modelId = id(r.id)
  const versions = list(r.modelVersions).map(normalizeCivitaiVersion)
  const type = Object.entries(types).find(
    ([, value]) => value?.toLowerCase() === str(r.type).toLowerCase()
  )?.[0] as ModelType | undefined
  const stats = record(r.stats)
  const descriptionHtml = civitaiRichHtml(r.description)
  return {
    id: modelId,
    name: str(r.name) || '未命名模型',
    author: str(record(r.creator).username) || '未知作者',
    description: civitaiText(r.description),
    ...(descriptionHtml ? { descriptionHtml, descriptionFormat: 'html' as const } : {}),
    type: type ?? 'other',
    baseModel: versions[0]?.baseModel || '未标注',
    tags: strings(r.tags),
    thumbnails:
      r.nsfw === true ? [] : [...new Set(versions.flatMap((v) => v.thumbnails || []))].slice(0, 12),
    downloadCount: count(stats.downloadCount),
    rating: count(stats.rating),
    createdAt: str(r.createdAt) || versions.at(-1)?.createdAt || '',
    updatedAt: str(r.updatedAt) || versions[0]?.createdAt || '',
    pageUrl: `${ORIGIN}/models/${modelId}`,
    availability:
      r.mode === 'Archived'
        ? '此模型已归档，暂不提供下载'
        : r.mode === 'TakenDown'
          ? '此模型已下架'
          : undefined,
    versions: versions.map((v) => ({ ...v, thumbnails: r.nsfw === true ? [] : v.thumbnails }))
  }
}
export function buildCivitaiSearchUrl(query: ModelMarketQuery): string {
  const url = new URL(`${API}/models`)
  url.searchParams.set('limit', String(Math.min(100, Math.max(1, query.limit))))
  url.searchParams.set('nsfw', 'false')
  url.searchParams.set('primaryFileOnly', 'true')
  if (query.search.trim()) {
    url.searchParams.set(
      { name: 'query', author: 'username', tag: 'tag' }[query.searchBy],
      query.search.trim()
    )
  }
  for (const type of query.types) {
    if (types[type]) url.searchParams.append('types', types[type]!)
  }
  for (const base of query.baseModels) url.searchParams.append('baseModels', base)
  if (query.sort) url.searchParams.set('sort', query.sort)
  if (query.period) url.searchParams.set('period', query.period)
  if (query.cursor?.startsWith('cursor:')) url.searchParams.set('cursor', query.cursor.slice(7))
  else if (query.cursor?.startsWith('page:')) url.searchParams.set('page', query.cursor.slice(5))
  return url.href
}
function nextCursor(metadata: Record<string, unknown>): string | undefined {
  if (
    metadata.nextCursor !== undefined &&
    metadata.nextCursor !== null &&
    metadata.nextCursor !== ''
  ) {
    return `cursor:${String(metadata.nextCursor)}`
  }
  if (!metadata.nextPage) return undefined
  const url = new URL(str(metadata.nextPage), ORIGIN)
  if (url.origin !== ORIGIN || url.pathname !== '/api/v1/models')
    throw new Error('Civitai 返回了无效的分页地址')
  const cursor = url.searchParams.get('cursor')
  if (cursor) return `cursor:${cursor}`
  const page = url.searchParams.get('page')
  return page && /^\d+$/.test(page) ? `page:${page}` : undefined
}

export const civitaiProvider: ModelMarketProvider = {
  id: 'civitai',
  name: 'Civitai',
  homepage: ORIGIN,
  apiOrigins: [ORIGIN],
  capabilities: {
    types: Object.keys(types) as ModelType[],
    baseModels: [
      'SD 1.5',
      'SD 2.1',
      'SDXL 1.0',
      'Pony',
      'Illustrious',
      'NoobAI',
      'Flux.1 D',
      'Flux.1 S',
      'Pony V7',
      'SDXL Lightning',
      'SDXL Turbo',
      'SD 3.5 Medium',
      'SD 3.5 Large',
      'SD 3.5 Large Turbo',
      'Flux.1 Krea',
      'Flux.1 Kontext',
      'Flux.2 D',
      'Qwen',
      'HiDream',
      'Chroma',
      'Hunyuan Video',
      'Wan Video',
      'Wan Video 1.3B t2v',
      'Wan Video 14B t2v',
      'Wan Video 14B i2v 480p',
      'Wan Video 14B i2v 720p',
      'Wan Video 2.2 T2V-A14B',
      'Wan Video 2.2 I2V-A14B',
      'Wan Video 2.2 TI2V-5B'
    ],
    searchBy: ['name', 'author', 'tag'],
    sorts: [
      { label: '下载最多', value: 'Most Downloaded' },
      { label: '最新发布', value: 'Newest' },
      { label: '评分最高', value: 'Highest Rated' }
    ],
    periods: [
      { label: '全部时间', value: 'AllTime' },
      { label: '本月', value: 'Month' },
      { label: '本周', value: 'Week' },
      { label: '今天', value: 'Day' }
    ],
    apiKey: { label: 'Civitai API Key', helpUrl: `${ORIGIN}/user/account` }
  },
  async search(query, context) {
    const r = record(await context.http.getJson(buildCivitaiSearchUrl(query)))
    if (!Array.isArray(r.items)) throw new Error('Civitai 返回了无效的模型列表')
    const metadata = record(r.metadata)
    return {
      items: r.items.map(normalizeCivitaiModel),
      nextCursor: nextCursor(metadata),
      total: typeof metadata.totalItems === 'number' ? metadata.totalItems : undefined
    }
  },
  async getDetail(modelId, context) {
    return normalizeCivitaiModel(await context.http.getJson(`${API}/models/${id(modelId)}`))
  },
  async resolveDownload(selection, context: ModelMarketContext) {
    const raw = record(
      await context.http.getJson(`${API}/model-versions/${id(selection.versionId)}`)
    )
    if (id(raw.modelId) !== selection.modelId) throw new Error('文件所属模型已变更，请刷新详情')
    const rawFile = list(raw.files).find((f) => id(record(f).id) === selection.fileId)
    if (!rawFile || !https(record(rawFile).downloadUrl))
      throw new Error('此文件已不可下载，请刷新详情或查看原站')
    const selected = file(rawFile)
    const url = new URL(https(record(rawFile).downloadUrl))
    if (url.origin !== ORIGIN || !url.pathname.startsWith('/api/download/models/')) {
      throw new Error('Civitai 返回了无效的文件下载地址')
    }
    url.searchParams.set('fileId', selected.id)
    return {
      url: await context.http.resolveDownload(url.href),
      filename: selected.name,
      size: selected.size
    }
  }
}
