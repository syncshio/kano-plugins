import type { AppInstance, InferenceEndpoint } from '@syncshio/kano-plugin-sdk'
import { firstApiKey } from './chat-api'
import { serverUrl } from './launch'

export function listInferenceEndpoints(apps: readonly AppInstance[]): InferenceEndpoint[] {
  return apps.map((app) => ({
    id: app.id,
    name: app.name,
    status: app.status,
    baseURL: new URL('/v1', app.webUrl || serverUrl(app.params)).href,
    requiresApiKey: !!firstApiKey(app.params.apiKey)
  }))
}
