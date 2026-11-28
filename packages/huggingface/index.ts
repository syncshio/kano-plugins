import { definePlugin } from '@syncshio/kano-plugin-sdk'
import { createHubProvider } from './provider'
export default definePlugin({
  modelMarkets: [
    createHubProvider('hub', 'Hugging Face', 'https://huggingface.co'),
    createHubProvider('hf-mirror', 'HF Mirror', 'https://hf-mirror.com')
  ]
})
