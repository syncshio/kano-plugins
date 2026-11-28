import { definePlugin } from '@syncshio/kano-plugin-sdk'
import { launchProvider, versionFile } from './launch'

export default definePlugin({
  app: {
    icon: 'i-lucide-box',
    color: '#578044',
    identifiers: [{ type: 'file', pattern: versionFile, weight: 50 }],
    async discoverImport() {
      return { suggestedName: 'Minecraft 26.1 试玩' }
    },
    launchProvider
  }
})
