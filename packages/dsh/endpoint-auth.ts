import { buildLocalWebviewUrl } from '@syncshio/kano-plugin-sdk/host'

import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import { isMap, type Document } from 'yaml'

export function providerId(id: string) {
  // dsh credential references use uppercase letters, digits and underscores.
  // Escape each other code point so distinct service/endpoint IDs never share credentials.
  return (
    'kano-' + id.replace(/[^a-z0-9]/gu, (char) => '-' + char.codePointAt(0)!.toString(16) + '-')
  )
}
export function endpointCredentialRef(id: string) {
  return providerId(id).replaceAll('-', '_').toUpperCase() + '_API_KEY'
}

export function configureAuth(
  doc: Document,
  key: (string | number)[],
  id: string,
  protectedEndpoint: boolean
) {
  const placeholder = 'Bearer kano-local'
  const ref = endpointCredentialRef(id)
  const refPath = [...key, 'apiKeyEnv'],
    headerPath = [...key, 'headers']
  const existingRef = doc.getIn(refPath)
  const headers = doc.getIn(headerPath, true)
  if (headers !== undefined && !isMap(headers))
    throw new Error('dsh 提供方的 headers 不是有效的映射')
  const authHeader = isMap(headers)
    ? headers.items
        .map((pair) => String(pair.key))
        .find((name) => name.toLowerCase() === 'authorization')
    : undefined
  const authPath = [...headerPath, authHeader || 'Authorization']
  if (protectedEndpoint) {
    if ((existingRef && existingRef !== ref) || (authHeader && doc.getIn(authPath) !== placeholder))
      throw new Error('该提供方已有手动配置的认证，请在 dsh 模型设置中更新，以保留原有凭据。')
    if (authHeader) doc.deleteIn(authPath)
    doc.setIn(refPath, ref)
  } else {
    if (existingRef === ref) doc.deleteIn(refPath)
    if (!doc.getIn(refPath) && !authHeader) doc.setIn(authPath, placeholder)
  }
}

export async function saveEndpointCredential(
  httpApi: PluginApi['http'],
  app: AppInstance,
  id: string,
  secret: string
) {
  let login: URL
  try {
    login = new URL(app.webUrl || '')
    const target = new URL(
      buildLocalWebviewUrl({ host: app.params.host, port: app.params.port, defaultPort: 3080 })
    )
    if (
      app.status !== 'running' ||
      login.origin !== target.origin ||
      login.pathname !== '/' ||
      !login.searchParams.get('token')
    )
      throw new Error()
  } catch {
    throw new Error('请先启动 dsh 并等待其 WebUI 就绪，以便保存模型访问凭据。')
  }
  let cookie: string | undefined
  try {
    const exchange = await httpApi.get(login.href, { no_redirect: true, timeout: 10 })
    const issued = Object.entries(exchange.headers).find(
      ([name]) => name.toLowerCase() === 'set-cookie'
    )?.[1]
    if (exchange.status_code >= 300 && exchange.status_code < 400) cookie = issued?.split(';')[0]
  } catch {
    /* Login RPC failures can contain the tokenized URL. */
  }
  if (!cookie) throw new Error('无法取得 dsh 登录会话，请重新启动 dsh 后再试。')
  try {
    const method = 'credentials/set'
    const response = await httpApi.postJson(
      login.origin + '/api/' + method,
      {
        type: 'client-request',
        rpcId: crypto.randomUUID(),
        method,
        payload: { args: { ref: endpointCredentialRef(id), value: secret } }
      },
      { headers: { Origin: login.origin, Cookie: cookie }, no_redirect: true, timeout: 10 }
    )
    if (response.status_code === 200 && JSON.parse(response.body)?.result?.ok === true) return
  } catch {
    /* Never surface the credential request or upstream diagnostics. */
  }
  throw new Error('dsh 未能保存模型凭据，请检查其凭据存储及同名只读环境变量。')
}
