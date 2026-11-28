<script lang="ts">
import hljs from 'highlight.js/lib/core'
import javascript from 'highlight.js/lib/languages/javascript'
import typescript from 'highlight.js/lib/languages/typescript'
import python from 'highlight.js/lib/languages/python'
import json from 'highlight.js/lib/languages/json'
import bash from 'highlight.js/lib/languages/bash'
import cpp from 'highlight.js/lib/languages/cpp'
import xml from 'highlight.js/lib/languages/xml'
import css from 'highlight.js/lib/languages/css'
import yaml from 'highlight.js/lib/languages/yaml'
import go from 'highlight.js/lib/languages/go'
import rust from 'highlight.js/lib/languages/rust'

for (const [name, language] of Object.entries({
  javascript,
  typescript,
  python,
  json,
  bash,
  cpp,
  xml,
  css,
  yaml,
  go,
  rust
}))
  hljs.registerLanguage(name, language)
</script>

<script setup lang="ts">
import { h } from 'vue'
import { CopyButton } from '@syncshio/kano-plugin-sdk/host'

const props = defineProps<{ source: string; language: string }>()
function CodeContent() {
  if (!props.language || !hljs.getLanguage(props.language)) return h('code', props.source)
  // Only highlight.js output enters the HTML path. Plain source remains a text node.
  return h('code', {
    innerHTML: hljs.highlight(props.source, { language: props.language, ignoreIllegals: true })
      .value
  })
}
</script>

<template>
  <div class="kano-chat-code min-w-0 overflow-hidden border border-border-light">
    <div
      class="flex min-w-0 items-center justify-between gap-3 border-b border-border-light px-3 py-1.5"
    >
      <span class="truncate font-mono text-xs text-text-secondary">{{ language || '纯文本' }}</span>
      <CopyButton :text="source" label="复制代码" class="shrink-0" />
    </div>
    <pre
      class="max-w-full overflow-x-auto px-3 py-3 font-mono text-sm leading-6"
      tabindex="0"
      aria-label="代码"
    ><CodeContent /></pre>
  </div>
</template>
