import { describe, expect, it, vi } from 'vitest'
import type { ModelMarketContext, ModelMarketQuery } from '@syncshio/kano-plugin-sdk'
import {
  buildCivitaiSearchUrl,
  civitaiProvider,
  civitaiText,
  normalizeCivitaiModel
} from './provider'

const query: ModelMarketQuery = {
  search: '',
  searchBy: 'name',
  types: [],
  baseModels: [],
  sort: 'Newest',
  period: 'Month',
  limit: 24
}
const remoteFile = {
  id: 81,
  name: 'model.fp16.safetensors',
  sizeKB: 1024,
  primary: true,
  metadata: { format: 'SafeTensor', fp: 'fp16' },
  hashes: { SHA256: 'abc' },
  downloadUrl: 'https://civitai.com/api/download/models/7?type=Model&format=SafeTensor&fp=fp16'
}
const remote = {
  id: 3,
  type: 'LORA',
  name: 'Example',
  creator: { username: 'Author' },
  description: '<p>First</p><p>Second &amp; third</p>',
  modelVersions: [
    {
      id: 7,
      modelId: 3,
      name: 'v2',
      baseModel: 'SDXL 1.0',
      trainedWords: ['style'],
      files: [remoteFile],
      images: [
        { url: 'https://images.example.com/a.png', nsfwLevel: 1 },
        { url: 'https://images.example.com/private.png', nsfw: true },
        { url: 'https://images.example.com/video.mp4', type: 'video' }
      ]
    }
  ]
}
function context(data: unknown): ModelMarketContext {
  return {
    api: {} as import('@syncshio/kano-plugin-sdk').PluginApi,
    signal: new AbortController().signal,
    http: {
      getJson: vi.fn().mockResolvedValue(data),
      resolveDownload: vi.fn().mockResolvedValue('https://cdn.example.com/signed')
    }
  }
}

describe('Civitai model market adapter', () => {
  it('shows the primary file followed by individually addressable companion files', () => {
    const data = normalizeCivitaiModel({
      ...remote,
      modelVersions: [
        {
          ...remote.modelVersions[0],
          files: [{ ...remoteFile, id: 83, primary: false, name: 'vae.safetensors' }, remoteFile]
        }
      ]
    })
    expect(data.versions[0].files.map((f) => f.id)).toEqual(['81', '83'])
    expect(civitaiProvider.capabilities.baseModels).toContain('SD 3.5 Medium')
  })
  it('maps model, version and file semantics including KiB to bytes', () => {
    const model = normalizeCivitaiModel(remote)
    expect(model).toMatchObject({
      id: '3',
      type: 'lora',
      author: 'Author',
      description: 'First\nSecond & third',
      pageUrl: 'https://civitai.com/models/3'
    })
    expect(model.versions[0]).toMatchObject({
      id: '7',
      baseModel: 'SDXL 1.0',
      triggerWords: ['style']
    })
    expect(model.versions[0].files[0]).toMatchObject({
      id: '81',
      primary: true,
      size: 1048576,
      sha256: 'abc'
    })
    expect(model.thumbnails).toEqual(['https://images.example.com/a.png'])
    expect(model.versions[0].files[0]).not.toHaveProperty('downloadUrl')
  })
  it('retains model identity when versions, creator and stats are absent', () => {
    expect(normalizeCivitaiModel({ id: 4, mode: 'Archived' })).toMatchObject({
      id: '4',
      type: 'other',
      versions: [],
      downloadCount: 0,
      availability: '此模型已归档，暂不提供下载'
    })
    expect(() => normalizeCivitaiModel({ error: 'unavailable' })).toThrow('标识')
  })
  it('converts remote markup into inert plain text', () => {
    expect(civitaiText('<script>evil()</script><p>A<br>B &#x4E2D;</p><img onerror="evil()">')).toBe(
      'A\nB 中'
    )
  })
  it.each([
    ['name', 'query'],
    ['author', 'username'],
    ['tag', 'tag']
  ] as const)('maps %s search to the platform field', (searchBy, field) => {
    const url = new URL(
      buildCivitaiSearchUrl({
        ...query,
        searchBy,
        search: ' a & b ',
        types: ['lora', 'checkpoint'],
        baseModels: ['Pony', 'SDXL 1.0'],
        cursor: 'cursor:score|123'
      })
    )
    expect(url.searchParams.get(field)).toBe('a & b')
    expect(url.searchParams.getAll('types')).toEqual(['LORA', 'Checkpoint'])
    expect(url.searchParams.getAll('baseModels')).toEqual(['Pony', 'SDXL 1.0'])
    expect(url.searchParams.get('cursor')).toBe('score|123')
    expect(url.searchParams.get('page')).toBeNull()
    expect(url.searchParams.get('nsfw')).toBe('false')
  })
  it('supports both cursor and page metadata without fetching arbitrary next-page URLs', async () => {
    expect(
      (
        await civitaiProvider.search(
          query,
          context({ items: [remote], metadata: { nextCursor: '99|score' } })
        )
      ).nextCursor
    ).toBe('cursor:99|score')
    expect(
      (
        await civitaiProvider.search(
          query,
          context({ items: [], metadata: { nextPage: 'https://civitai.com/api/v1/models?page=2' } })
        )
      ).nextCursor
    ).toBe('page:2')
    await expect(
      civitaiProvider.search(
        query,
        context({
          items: [],
          metadata: { nextPage: 'https://evil.example.com/api/v1/models?page=2' }
        })
      )
    ).rejects.toThrow('分页')
  })
  it('refreshes the version and resolves the exact file including format parameters', async () => {
    const ctx = context({
      ...remote.modelVersions[0],
      files: [{ ...remoteFile, id: 80 }, remoteFile]
    })
    const result = await civitaiProvider.resolveDownload(
      { modelId: '3', versionId: '7', fileId: '81' },
      ctx
    )
    expect(ctx.http.getJson).toHaveBeenCalledWith('https://civitai.com/api/v1/model-versions/7')
    expect(ctx.http.resolveDownload).toHaveBeenCalledWith(`${remoteFile.downloadUrl}&fileId=81`)
    expect(result).toEqual({
      url: 'https://cdn.example.com/signed',
      filename: remoteFile.name,
      size: 1048576
    })
  })
  it('replaces originals and large previews with a single static 450px derivative and deduplicates versions', () => {
    const model = normalizeCivitaiModel({
      ...remote,
      modelVersions: [
        {
          ...remote.modelVersions[0],
          images: [
            { url: 'https://image.civitai.com/account/image-id/original=true/source.png' },
            { url: 'https://image.civitai.com/account/image-id/width=2000,quality=90/other.jpeg' }
          ]
        },
        {
          ...remote.modelVersions[0],
          id: 8,
          images: [
            {
              url: 'https://image.civitai.com/account/image-id/anim=false,width=450,optimized=true/another.jpeg'
            }
          ]
        }
      ]
    })
    const thumbnail =
      'https://image.civitai.com/account/image-id/anim=false,width=450,optimized=true/preview.jpeg'
    expect(model.thumbnails).toEqual([thumbnail])
    expect(model.versions[0].thumbnails).toEqual([thumbnail])
    expect(model.versions[1].thumbnails).toEqual([thumbnail])
  })
  it('rejects removed files, foreign models and foreign download endpoints', async () => {
    const selection = { modelId: '3', versionId: '7', fileId: '81' }
    await expect(
      civitaiProvider.resolveDownload(selection, context({ ...remote.modelVersions[0], files: [] }))
    ).rejects.toThrow('不可下载')
    await expect(
      civitaiProvider.resolveDownload(
        selection,
        context({ ...remote.modelVersions[0], modelId: 9 })
      )
    ).rejects.toThrow('所属模型')
    await expect(
      civitaiProvider.resolveDownload(
        selection,
        context({
          ...remote.modelVersions[0],
          files: [{ ...remoteFile, downloadUrl: 'https://evil.example.com/file' }]
        })
      )
    ).rejects.toThrow('下载地址')
  })
})
