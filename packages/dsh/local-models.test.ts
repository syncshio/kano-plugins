import { afterEach, it, expect, vi } from 'vitest'
import { parse } from 'yaml'
import { configureEndpoint, useEndpoint } from './local-models'
const { fsApi, httpApi } = vi.hoisted(() => ({
  httpApi: { get: vi.fn(), postJson: vi.fn() },
  fsApi: {
    exists: vi.fn(async (path: string) => !path.endsWith('/dsh-config-editor/package.json')),
    readTextFile: vi.fn(),
    saveTextFile: vi.fn(),
    mkdir: vi.fn(),
    createFile: vi.fn()
  }
}))
const tools = {
  fs: fsApi,
  http: httpApi
} as unknown as import('@syncshio/kano-plugin-sdk').PluginApi
vi.mock('@syncshio/kano-plugin-sdk/host', () => ({
  buildLocalWebviewUrl: ({ port, defaultPort }: { port?: number; defaultPort: number }) =>
    'http://127.0.0.1:' + (port || defaultPort),
  resolvePath: (base: string, path: string) => base + '/' + path
}))
afterEach(() => vi.clearAllMocks())
it('merges a model into the selected dsh profile and preserves other patches before launch', async () => {
  const original =
    '# keep\n- id: other\n  disabled: true\n- id: llm-pi-ai\n  config:\n    providers:\n      previous: {apiKeyEnv: CUSTOM}\n'
  vi.mocked(httpApi.get).mockResolvedValueOnce({ status_code: 200, body: '{"data":[{"id":"a"}]}' })
  fsApi.exists.mockResolvedValueOnce(true).mockResolvedValueOnce(true)
  fsApi.readTextFile.mockResolvedValueOnce({ content: original, version: 'v1' })
  await useEndpoint(
    tools,
    {
      id: 'd',
      pluginId: 'dsh',
      name: 'dsh',
      path: '/d',
      status: 'stopped',
      params: { profile: 'my-web' }
    },
    { id: 'abc', name: 'Local', baseURL: 'http://localhost:8080/v1', apiKey: '' }
  )
  const [path, yaml, version] = fsApi.saveTextFile.mock.calls[0]
  expect([path, version]).toEqual(['/d/.kano/dsh/profiles/my-web/cordis.patch.yml', 'v1'])
  expect(yaml).toContain('# keep')
  expect(parse(yaml)).toEqual([
    { id: 'other', disabled: true },
    {
      id: 'llm-pi-ai',
      config: {
        providers: {
          previous: { apiKeyEnv: 'CUSTOM' },
          'kano-abc': expect.objectContaining({ models: [{ id: 'a' }] })
        }
      }
    }
  ])
  expect(httpApi.postJson).not.toHaveBeenCalled()
})

it('preserves existing providers, credentials and comments in dsh settings', async () => {
  const endpoint = {
    id: 'abc',
    name: 'My model',
    baseURL: 'http://localhost:8765/v1',
    apiKey: 'secret'
  }
  vi.mocked(httpApi.get).mockResolvedValueOnce({
    status_code: 200,
    body: '{"data":[{"id":"model-a"}]}',
    headers: {}
  })
  vi.mocked(httpApi.get).mockResolvedValueOnce({
    status_code: 302,
    body: '',
    headers: { 'Set-Cookie': 'session=fake; HttpOnly' }
  })
  vi.mocked(httpApi.postJson).mockResolvedValue({
    status_code: 200,
    body: '{"result":{"ok":true}}',
    headers: {}
  })
  vi.mocked(fsApi.readTextFile).mockResolvedValue({
    content: '# keep\nllm-pi-ai:\n  providers:\n    previous: {apiKeyEnv: CUSTOM}\n',
    version: 'v1'
  })
  await useEndpoint(
    tools,
    {
      id: 'd',
      name: 'd',
      pluginId: 'dsh',
      status: 'running',
      path: '/d',
      params: {},
      env: { DSH_HOME: '/overridden-by-dataDir' },
      webUrl: 'http://127.0.0.1:3080/?token=test'
    },
    endpoint
  )
  expect(httpApi.get).toHaveBeenCalledWith(
    'http://localhost:8765/v1/models',
    expect.objectContaining({ headers: { Authorization: 'Bearer secret' } })
  )
  expect(httpApi.postJson).toHaveBeenCalledWith(
    'http://127.0.0.1:3080/api/credentials/set',
    expect.objectContaining({ payload: { args: { ref: 'KANO_ABC_API_KEY', value: 'secret' } } }),
    expect.objectContaining({
      headers: { Origin: 'http://127.0.0.1:3080', Cookie: 'session=fake' },
      no_redirect: true
    })
  )
  const [path, yaml, version] = vi.mocked(fsApi.saveTextFile).mock.calls[0]
  expect([path, version]).toEqual(['/d/.kano/dsh/settings.yaml', 'v1'])
  expect(yaml).toContain('# keep')
  expect(yaml).not.toContain('secret')
  expect(parse(yaml)['llm-pi-ai'].providers).toMatchObject({
    previous: { apiKeyEnv: 'CUSTOM' },
    'kano-abc': {
      apiKeyEnv: 'KANO_ABC_API_KEY',
      baseURL: 'http://localhost:8765/v1',
      models: [{ id: 'model-a' }]
    }
  })
  expect(() => configureEndpoint('llm-pi-ai: [bad]', 'abc', 'url', [], 'x')).toThrow()
})
it('preserves manual credentials and unrelated headers; unauthenticated OpenAI routes get a nonsecret placeholder', () => {
  const original = 'llm-pi-ai:\n  providers:\n    kano-abc:\n      headers: {X-User: keep}\n'
  const plain = configureEndpoint(original, 'abc', 'http://local/v1', ['a'], 'Local')
  expect(parse(plain)['llm-pi-ai'].providers['kano-abc'].headers).toEqual({
    'X-User': 'keep',
    Authorization: 'Bearer kano-local'
  })
  const secured = parse(configureEndpoint(plain, 'abc', 'http://local/v1', ['a'], 'Local', true))[
    'llm-pi-ai'
  ].providers['kano-abc']
  expect(secured).toMatchObject({ headers: { 'X-User': 'keep' }, apiKeyEnv: 'KANO_ABC_API_KEY' })
  expect(secured.headers.Authorization).toBeUndefined()
  expect(() =>
    configureEndpoint(
      original.replace('headers:', 'apiKeyEnv: MY_PRIVATE_REF\n      headers:'),
      'abc',
      'url',
      [],
      'Local',
      true
    )
  ).toThrow('手动配置')
})

it.each(['offline', 'exchange', 'store'] as const)(
  'does not publish an unusable provider after a %s failure',
  async (failure) => {
    const sensitive = 'never-display-secret'
    vi.mocked(httpApi.get).mockResolvedValueOnce({
      status_code: 200,
      body: '{"data":[{"id":"model"}]}',
      headers: {}
    })
    if (failure === 'exchange') vi.mocked(httpApi.get).mockRejectedValueOnce(Error('private-token'))
    if (failure === 'store') {
      vi.mocked(httpApi.get).mockResolvedValueOnce({
        status_code: 302,
        body: '',
        headers: { 'set-cookie': 'session=fake; HttpOnly' }
      })
      vi.mocked(httpApi.postJson).mockRejectedValueOnce(Error(sensitive))
    }
    vi.mocked(fsApi.readTextFile).mockResolvedValue({ content: '', version: 'v1' })
    const promise = useEndpoint(
      tools,
      {
        id: 'd',
        pluginId: 'dsh',
        name: 'd',
        path: '/d',
        status: failure === 'offline' ? 'stopped' : 'running',
        webUrl: 'http://127.0.0.1:3080/?token=private-token',
        params: {}
      },
      { id: 'abc', name: 'm', baseURL: 'http://localhost:8080/v1', apiKey: sensitive }
    )
    await expect(promise).rejects.toThrow(/启动 dsh|登录会话|保存模型凭据/)
    await expect(promise).rejects.not.toThrow(/private-token|never-display-secret/)
    expect(fsApi.saveTextFile).not.toHaveBeenCalled()
  }
)
