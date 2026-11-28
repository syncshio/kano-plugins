import { existsSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const packagesRoot = join(repoRoot, 'packages')

const sdkDistRoot = existsSync(resolve(repoRoot, '../kano-plugin-sdk/dist/index.js'))
  ? resolve(repoRoot, '../kano-plugin-sdk/dist')
  : resolve(repoRoot, 'node_modules/@syncshio/kano-plugin-sdk/dist')

const siblingPkg = resolve(repoRoot, '../kano/package.json')
const localPkg = resolve(repoRoot, 'package.json')
const moduleRequire = createRequire(
  existsSync(join(repoRoot, 'node_modules/vite')) || !existsSync(siblingPkg) ? localPkg : siblingPkg
)

const { checkPluginProject, kanoPlugin } = await import(
  pathToFileURL(join(sdkDistRoot, 'vite.js')).href
)
const { kanoTailwindPreset } = await import(pathToFileURL(join(sdkDistRoot, 'tailwind.js')).href)

function discoverPluginDirs(selected) {
  const dirs = readdirSync(packagesRoot, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && existsSync(join(packagesRoot, entry.name, 'plugin.json'))
    )
    .map((entry) => entry.name)
    .sort()
  if (!selected) return dirs
  if (!dirs.includes(selected)) {
    throw new Error(`未找到官方插件目录: ${selected}`)
  }
  return [selected]
}

async function buildOne(pluginDir) {
  const precheck = await checkPluginProject(pluginDir, {
    requireDist: false,
    requireStableVersion: true
  })
  if (!precheck.valid) {
    throw new Error(`${pluginDir} 预检失败:\n  - ${precheck.errors.join('\n  - ')}`)
  }

  const viteEntry = moduleRequire.resolve('vite')
  const vuePluginEntry = moduleRequire.resolve('@vitejs/plugin-vue')
  const { build } = await import(pathToFileURL(viteEntry).href)
  const { default: vue } = await import(pathToFileURL(vuePluginEntry).href)

  let cssOption
  if (existsSync(join(pluginDir, 'tailwind.config.js'))) {
    const tailwindcss = moduleRequire('tailwindcss')
    const autoprefixer = moduleRequire('autoprefixer')
    cssOption = {
      postcss: {
        plugins: [
          tailwindcss({
            presets: [kanoTailwindPreset],
            content: [join(pluginDir, './**/*.{ts,vue}').replace(/\\/g, '/')]
          }),
          autoprefixer()
        ]
      }
    }
  }

  await build({
    configFile: false,
    root: pluginDir,
    logLevel: 'warn',
    ...(cssOption ? { css: cssOption } : {}),
    resolve: {
      alias: {
        '@syncshio/kano-plugin-sdk/tailwind': join(sdkDistRoot, 'tailwind.js'),
        '@syncshio/kano-plugin-sdk/vite': join(sdkDistRoot, 'vite.js'),
        '@syncshio/kano-plugin-sdk': join(sdkDistRoot, 'index.js')
      }
    },
    plugins: [
      ...kanoPlugin({ entry: './index.ts', sourcemap: true }),
      vue(),
      {
        name: 'workspace-bare-resolver',
        enforce: 'pre',
        async resolveId(source, _importer, options) {
          if (
            source === 'vue' ||
            source === '@syncshio/kano-plugin-sdk/host' ||
            source.startsWith('@syncshio/kano-plugin-sdk') ||
            source.startsWith('\0') ||
            source.startsWith('.') ||
            source.startsWith('/') ||
            source.startsWith('node:') ||
            /^[A-Za-z]:/.test(source)
          ) {
            return null
          }
          const anchor =
            existsSync(join(repoRoot, 'node_modules/vite')) || !existsSync(siblingPkg)
              ? localPkg
              : siblingPkg
          return this.resolve(source, anchor, { ...options, skipSelf: true })
        }
      }
    ]
  })

  const postcheck = await checkPluginProject(pluginDir, {
    requireDist: true,
    requireStableVersion: true
  })
  if (!postcheck.valid) {
    throw new Error(`${pluginDir} 产物校验失败:\n  - ${postcheck.errors.join('\n  - ')}`)
  }
  process.stdout.write(
    `[ok] ${postcheck.manifest.id}@${postcheck.manifest.version} -> ${postcheck.manifest.runtime.entry}\n`
  )
}

async function checkOne(pluginDir, requireDist) {
  const res = await checkPluginProject(pluginDir, {
    requireDist,
    requireStableVersion: true
  })
  for (const warn of res.warnings) {
    process.stdout.write(`[warn] (${res.manifest?.id ?? pluginDir}) ${warn}\n`)
  }
  if (!res.valid) {
    throw new Error(`${pluginDir} 校验未通过:\n  - ${res.errors.join('\n  - ')}`)
  }
  process.stdout.write(`[ok] check ${res.manifest.id}@${res.manifest.version}\n`)
}

const [action = 'build', targetFlag] = process.argv.slice(2)
const requireDist = process.argv.includes('--dist')
const target = targetFlag && !targetFlag.startsWith('-') ? targetFlag : undefined
const ids = discoverPluginDirs(target)

for (const id of ids) {
  const dir = join(packagesRoot, id)
  if (action === 'build') {
    await buildOne(dir)
  } else if (action === 'check') {
    await checkOne(dir, requireDist)
  } else {
    throw new Error(`未知操作: ${action}`)
  }
}
