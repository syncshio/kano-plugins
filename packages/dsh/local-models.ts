import { providerId, configureAuth, saveEndpointCredential } from './endpoint-auth'
import { isMap, isSeq, parseDocument, type Document } from 'yaml'
import { resolvePath } from '@syncshio/kano-plugin-sdk/host'
import { isWebProfile } from './params'

import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'

interface Endpoint {
  id: string
  name: string
  baseURL: string
  apiKey: string
}

function profileConfigPath(doc: Document): (number | string)[] {
  if (!doc.contents) doc.contents = doc.createNode([])
  if (!isSeq(doc.contents)) throw new Error('dsh 配置补丁需要使用 YAML 列表')
  const entries = doc.contents.items
  let index = entries.findLastIndex((entry) => isMap(entry) && entry.get('id') === 'llm-pi-ai')
  if (index < 0) {
    index = entries.length
    doc.contents.add(doc.createNode({ id: 'llm-pi-ai' }))
  }
  return [index, 'config']
}

export function configureEndpoint(
  source: string,
  id: string,
  baseURL: string,
  models: string[],
  name: string,
  protectedEndpoint = false,
  profilePatch = false
) {
  const doc = parseDocument(source)
  if (doc.errors.length || (!profilePatch && doc.contents && !isMap(doc.contents)))
    throw new Error('dsh 设置不是有效的 YAML 映射')
  const section = profilePatch ? profileConfigPath(doc) : ['llm-pi-ai']
  const key = [...section, 'providers', providerId(id)]
  for (let i = 1; i <= key.length; i++) {
    const existing = doc.getIn(key.slice(0, i), true)
    if (existing !== undefined && !isMap(existing)) throw new Error('dsh 提供方配置格式无效')
  }
  configureAuth(doc, key, id, protectedEndpoint)
  for (const [field, value] of Object.entries({
    displayName: name,
    api: 'openai-completions',
    baseURL,
    models: models.map((id) => ({ id }))
  }))
    doc.setIn([...key, field], value)
  return doc.toString()
}
export async function useEndpoint(
  { fs: fsApi, http: httpApi }: PluginApi,
  app: AppInstance,
  endpoint: Endpoint
) {
  const reply = await httpApi.get(endpoint.baseURL + '/models', {
    headers: endpoint.apiKey ? { Authorization: 'Bearer ' + endpoint.apiKey } : undefined,
    no_redirect: true,
    timeout: 10
  })
  if (reply.status_code !== 200) throw new Error('模型服务返回 HTTP ' + reply.status_code)
  let data: unknown
  try {
    data = JSON.parse(reply.body)?.data
  } catch {
    throw new Error('模型服务未返回有效的模型列表')
  }
  const ids = Array.isArray(data)
    ? data.map((item) => item?.id).filter((id): id is string => typeof id === 'string' && !!id)
    : []
  if (!ids.length) throw new Error('该端点未返回可用模型')
  const home = resolvePath(app.path, String(app.params.dataDir || '.kano/dsh'))
  const profilePatch = await fsApi.exists(
    resolvePath(app.path, 'node_modules/@deepseek-ai/dsh-config-editor/package.json')
  )
  const profile = String(app.params.profile || 'web')
  if (profilePatch && !isWebProfile(profile)) throw new Error('请检查 dsh 的 Web 配置名称')
  const dir = profilePatch ? resolvePath(home, `profiles/${profile}`) : home
  const path = resolvePath(dir, profilePatch ? 'cordis.patch.yml' : 'settings.yaml')
  let file = (await fsApi.exists(path)) ? await fsApi.readTextFile(path) : undefined
  const render = (content: string) =>
    configureEndpoint(
      content,
      endpoint.id,
      endpoint.baseURL,
      ids,
      endpoint.name,
      !!endpoint.apiKey,
      profilePatch
    )
  let settings = render(file?.content || '')
  if (endpoint.apiKey) await saveEndpointCredential(httpApi, app, endpoint.id, endpoint.apiKey)
  if (!file) {
    await fsApi.mkdir(dir)
    try {
      await fsApi.createFile(path)
    } catch (error) {
      if (!(await fsApi.exists(path))) throw error
    }
    file = await fsApi.readTextFile(path)
    settings = render(file.content)
  }
  await fsApi.saveTextFile(path, settings, file.version)
}
