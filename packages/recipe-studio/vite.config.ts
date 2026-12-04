import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { kanoPlugin } from '@syncshio/kano-plugin-sdk/vite'

export default defineConfig({
  plugins: [...kanoPlugin(), vue()]
})
