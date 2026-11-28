import { describe, it, expect, vi } from 'vitest'
import type { ModelMarketQuery } from '@syncshio/kano-plugin-sdk'
import plugin from './index'
const [hub, mirror] = plugin.modelMarkets!
const sha = 'a'.repeat(40),
  digest = 'b'.repeat(64)
const model = {
  id: 'author/example',
  sha,
  library_name: 'transformers',
  pipeline_tag: 'text-generation',
  siblings: [
    { rfilename: 'sub/量化 Q4.gguf', lfs: { sha256: digest, size: 888 } },
    { rfilename: 'full.safetensors', size: 999 },
    { rfilename: 'README.md' }
  ]
}
const query: ModelMarketQuery = {
  search: 'author',
  searchBy: 'author',
  types: ['llm'],
  baseModels: [],
  sort: 'likes',
  period: '',
  cursor: 'old cursor',
  limit: 20
}
describe('Hugging Face market', () => {
  it.each([hub, mirror])(
    'maps $name search, cursor, immutable files and exact download origin',
    async (p) => {
      const origin = p.homepage
      const pageResponse = {
        data: [model, { id: 'other/model' }],
        next: origin + '/api/models?cursor=next%20page'
      }
      const getJsonPage = vi.fn().mockResolvedValue(pageResponse)
      const http = {
        getJsonPage,
        getJson: vi.fn().mockResolvedValue(model),
        resolveDownload: vi.fn().mockResolvedValue('https://cdn.example/signed')
      }
      const ctx = {
        api: {} as import('@syncshio/kano-plugin-sdk').PluginApi,
        signal: new AbortController().signal,
        http
      }
      expect(p.apiOrigins).toEqual([origin])
      expect(await p.search(query, ctx)).toMatchObject({
        items: [{ id: model.id, type: 'llm' }],
        nextCursor: 'next page'
      })
      const url = new URL(getJsonPage.mock.calls[0][0])
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        author: 'author',
        cursor: 'old cursor',
        sort: 'likes',
        limit: '20'
      })
      const version = (await p.getDetail(model.id, ctx)).versions[0]
      expect(version.files.map((f) => f.id)).toEqual(['sub/量化 Q4.gguf', 'full.safetensors'])
      expect(version.files[0]).toMatchObject({ size: 888, sha256: digest, format: 'GGUF' })
      const selected = { modelId: model.id, versionId: version.id, fileId: version.files[0].id }
      expect(await p.resolveDownload(selected, ctx)).toEqual({
        filename: '量化 Q4.gguf',
        url: 'https://cdn.example/signed',
        size: 888
      })
      expect(http.getJson).toHaveBeenLastCalledWith(
        origin + '/api/models/author/example/revision/' + sha + '?blobs=true'
      )
      expect(http.resolveDownload).toHaveBeenCalledWith(
        origin +
          '/author/example/resolve/' +
          sha +
          '/sub/' +
          encodeURIComponent('量化 Q4.gguf') +
          '?download=true'
      )
      await expect(p.resolveDownload({ ...selected, fileId: 'absent.gguf' }, ctx)).rejects.toThrow(
        '没有此文件'
      )
      await expect(p.resolveDownload({ ...selected, versionId: 'main' }, ctx)).rejects.toThrow(
        '版本无效'
      )
      http.getJson.mockResolvedValue({ ...model, siblings: [{ rfilename: '../outside.gguf' }] })
      await expect(p.getDetail(model.id, ctx)).rejects.toThrow('路径无效')
    }
  )
  it('declares distinct identities and does not reuse a mirror cursor from the official origin', async () => {
    expect(hub.id).not.toBe(mirror.id)
    const ctx = {
      api: {} as import('@syncshio/kano-plugin-sdk').PluginApi,
      signal: new AbortController().signal,
      http: {
        getJsonPage: vi
          .fn()
          .mockResolvedValue({ data: [], next: hub.homepage + '/api/models?cursor=x' }),
        getJson: vi.fn(),
        resolveDownload: vi.fn()
      }
    }
    expect((await mirror.search(query, ctx)).nextCursor).toBeUndefined()
  })
})
