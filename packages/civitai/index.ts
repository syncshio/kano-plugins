import { definePlugin } from '@syncshio/kano-plugin-sdk'
import { civitaiProvider } from './provider'

export const civitaiPlugin = definePlugin({ modelMarkets: [civitaiProvider] })
export default civitaiPlugin
