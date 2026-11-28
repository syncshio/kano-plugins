import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const sdkRoot = existsSync(resolve(import.meta.dirname, '../kano-plugin-sdk/dist/index.js'))
  ? resolve(import.meta.dirname, '../kano-plugin-sdk/dist')
  : resolve(import.meta.dirname, 'node_modules/@syncshio/kano-plugin-sdk/dist')

const siblingPkg = resolve(import.meta.dirname, '../kano/package.json')
const localPkg = resolve(import.meta.dirname, 'package.json')
const useSibling =
  !existsSync(resolve(import.meta.dirname, 'node_modules/vitest')) && existsSync(siblingPkg)
const moduleRequire = createRequire(useSibling ? siblingPkg : localPkg)

const { default: vue } = (await import(
  pathToFileURL(moduleRequire.resolve('@vitejs/plugin-vue')).href
)) as { default: () => unknown }

export default {
  plugins: [
    vue(),
    ...(useSibling
      ? [
          {
            name: 'workspace-sibling-fallback',
            enforce: 'pre' as const,
            resolveId(source: string) {
              if (
                source.startsWith('\0') ||
                source.startsWith('.') ||
                source.startsWith('/') ||
                source.startsWith('node:') ||
                /^[A-Za-z]:/.test(source) ||
                source.startsWith('@syncshio/kano-plugin-sdk') ||
                source === 'vitest' ||
                source.startsWith('vitest/')
              ) {
                return null
              }
              try {
                return moduleRequire.resolve(source).replace(/\\/g, '/')
              } catch {
                return null
              }
            }
          }
        ]
      : [])
  ],
  resolve: {
    alias: {
      '@syncshio/kano-plugin-sdk/host': resolve(sdkRoot, 'host.js').replace(/\\/g, '/'),
      '@syncshio/kano-plugin-sdk/testing': resolve(sdkRoot, 'testing.js').replace(/\\/g, '/'),
      '@syncshio/kano-plugin-sdk/tailwind': resolve(sdkRoot, 'tailwind.js').replace(/\\/g, '/'),
      '@syncshio/kano-plugin-sdk/vite': resolve(sdkRoot, 'vite.js').replace(/\\/g, '/'),
      '@syncshio/kano-plugin-sdk': resolve(sdkRoot, 'index.js').replace(/\\/g, '/')
    }
  },
  test: {
    environment: './scripts/vitest-vue-environment.mjs',
    server: {
      deps: {
        inline: true
      }
    },
    include: ['packages/**/*.test.ts']
  }
}
