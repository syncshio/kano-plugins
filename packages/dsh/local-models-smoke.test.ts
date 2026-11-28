import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { it, expect, vi } from 'vitest'
import { useEndpoint } from './local-models'

async function request(url: string, init: RequestInit) {
  const r = await fetch(url, { ...init, redirect: 'manual' })
  return { status_code: r.status, headers: Object.fromEntries(r.headers), body: await r.text() }
}
const tools = {
  fs: {
    exists: async (p: string) =>
      access(p).then(
        () => true,
        () => false
      ),
    mkdir: (dir: string) => mkdir(dir, { recursive: true }),
    createFile: (p: string) => writeFile(p, '', { flag: 'wx' }),
    readTextFile: async (p: string) => ({ content: await readFile(p, 'utf8'), version: 'test' }),
    saveTextFile: (p: string, text: string) => writeFile(p, text)
  },
  http: {
    get: (url: string, o: { headers?: Record<string, string> }) =>
      request(url, { headers: o.headers }),
    postJson: (url: string, body: unknown, o: { headers: Record<string, string> }) =>
      request(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...o.headers },
        body: JSON.stringify(body)
      })
  }
}

const installed = process.env.KANO_DSH_SMOKE_APP
it.skipIf(!installed).each([true, false])(
  'sends a real dsh chat request to a loopback provider (protected: %s)',
  async (protectedEndpoint) => {
    const dir = await mkdtemp(join(tmpdir(), 'kano-dsh-catalog-'))
    const home = join(dir, 'profile')
    const model = 'kano-loopback-test.gguf'
    const method = 'session/modelCatalog'
    const manifest = JSON.parse(
      await readFile(join(installed!, 'node_modules/@deepseek-ai/dsh/package.json'), 'utf8')
    )
    expect(manifest.version).toBe('0.2.2-rc.5')
    const secret = 'test-' + crypto.randomUUID()
    let chatAuthorized = false
    const models = createServer((req, res) => {
      if (
        (protectedEndpoint || req.url === '/v1/chat/completions') &&
        req.headers.authorization !== (protectedEndpoint ? 'Bearer ' + secret : 'Bearer kano-local')
      ) {
        res.writeHead(401)
        res.end()
        return
      }
      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        chatAuthorized = true
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.end(
          'data: ' +
            JSON.stringify({
              id: 'kano',
              object: 'chat.completion.chunk',
              created: 1,
              model,
              choices: [
                { index: 0, delta: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }
              ]
            }) +
            '\n\ndata: [DONE]\n\n'
        )
        return
      }
      if (req.url !== '/v1/models') {
        res.writeHead(404)
        res.end()
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: model }] }))
    })
    await new Promise<void>((r) => models.listen(0, '127.0.0.1', r))
    let child: ReturnType<typeof spawn> | undefined
    let exited: Promise<void> | undefined
    let diagnostic = ''
    try {
      const base = 'http://127.0.0.1:' + (models.address() as AddressInfo).port + '/v1'
      await mkdir(home, { recursive: true })
      const probe = createServer()
      await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r))
      const port = (probe.address() as AddressInfo).port
      await new Promise<void>((r, reject) => probe.close((err) => (err ? reject(err) : r())))
      child = spawn(
        process.env.KANO_DSH_SMOKE_NODE || process.execPath,
        [
          resolve(installed!, 'node_modules/@deepseek-ai/dsh/lib/bin.js'),
          '--profile',
          'web',
          '--host',
          '127.0.0.1',
          '--port',
          String(port),
          '--no-open'
        ],
        {
          cwd: dir,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, DSH_HOME: home }
        }
      )
      exited = new Promise<void>((resolve, reject) => {
        child!.once('close', () => resolve())
        child!.once('error', reject)
      })
      child.stderr!.on('data', (line) => {
        diagnostic = (diagnostic + line).slice(-3500)
      })
      let output = '',
        entry = '',
        cookie = ''
      child.stdout!.on('data', (line) => {
        output = (output + line).slice(-4096)
        entry = output.match(/dsh web: (https?:\/\/[^\s]+)/)?.[1] || ''
      })
      const url = 'http://127.0.0.1:' + port
      let configured = false
      await vi.waitFor(
        async () => {
          if (child!.exitCode !== null) throw new Error('dsh exited: ' + diagnostic)
          if (!entry) throw new Error('waiting for dsh readiness')
          if (!cookie) {
            const exchange = await fetch(entry, {
              redirect: 'manual',
              signal: AbortSignal.timeout(3000)
            })
            cookie = (exchange.headers.get('set-cookie') ?? '').split(';')[0]
            if (!cookie) throw new Error('dsh did not issue a browser session cookie')
          }
          if (!configured) {
            await useEndpoint(
              tools as unknown as import('@syncshio/kano-plugin-sdk').PluginApi,
              {
                id: 'test',
                pluginId: 'dsh',
                name: 'dsh',
                path: installed!,
                status: 'running',
                params: { port, dataDir: home },
                webUrl: entry
              },
              {
                id: 'loopback',
                name: 'Kano 本地推理',
                baseURL: base,
                apiKey: protectedEndpoint ? secret : ''
              }
            )
            configured = true
          }
          const res = await fetch(url + '/api/' + method, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: url, Cookie: cookie },
            body: JSON.stringify({
              type: 'client-request',
              rpcId: 'kano-smoke',
              method,
              payload: { args: {} }
            }),
            signal: AbortSignal.timeout(3000)
          })
          expect(res.status).toBe(200)
          const response = await res.json()
          expect(response.result, response.result?.error?.message).toMatchObject({ ok: true })
          expect(response.result.value).toMatchObject({
            groups: expect.arrayContaining([
              expect.objectContaining({
                id: 'kano-loopback',
                name: 'Kano 本地推理',
                models: expect.arrayContaining([expect.objectContaining({ id: model })])
              })
            ])
          })
        },
        { timeout: 45000, interval: 500 }
      )
      async function rpc(method: string, request: Record<string, unknown>) {
        const r = await fetch(url + '/api/' + method, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: url, Cookie: cookie },
          body: JSON.stringify({
            type: 'client-request',
            rpcId: crypto.randomUUID(),
            method,
            payload: { args: { request } }
          }),
          signal: AbortSignal.timeout(5000)
        })
        const reply = await r.json()
        expect(reply.result, reply.result?.error?.message).toMatchObject({ ok: true })
        return reply.result.value
      }
      const { sessionId } = await rpc('session/create', { cwd: dir })
      await rpc('session/selectModel', { sessionId, provider: 'kano-loopback', model })
      await rpc('session/prompt', {
        sessionId,
        requestId: crypto.randomUUID(),
        mode: 'queue',
        content: [{ type: 'text', text: 'Reply ok' }]
      })
      await vi.waitFor(() => expect(chatAuthorized).toBe(true), { timeout: 30000 })
      expect(await readFile(join(home, 'profiles/web/cordis.patch.yml'), 'utf8')).not.toContain(
        secret
      )
    } finally {
      if (child && child.exitCode === null) child.kill()
      await exited
      await new Promise<void>((r, reject) => models.close((err) => (err ? reject(err) : r())))
      await rm(dir, { recursive: true, force: true })
    }
  },
  60000
)
