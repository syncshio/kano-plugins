import { defineConfig } from 'vite'
import { kanoPlugin } from '@syncshio/kano-plugin-sdk/vite'

export default defineConfig({
  plugins: [kanoPlugin({ entry: './index.ts' })]
})
