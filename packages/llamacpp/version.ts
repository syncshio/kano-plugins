import type { BinaryVersionProvider } from '@syncshio/kano-plugin-sdk'

export const versionProvider = {
  kind: 'binary',
  executableParam: 'executable',
  source: { type: 'github', repository: 'ggml-org/llama.cpp' },
  variants: [
    {
      id: 'cpu',
      label: 'CPU',
      os: 'linux',
      arch: 'amd64',
      executable: 'llama-server',
      archives: [
        { name: 'llama-{version}-bin-ubuntu-x64.tar.gz', format: 'tar.gz', stripComponents: 1 }
      ]
    },
    {
      id: 'cpu',
      label: 'CPU',
      os: 'linux',
      arch: 'arm64',
      executable: 'llama-server',
      archives: [
        { name: 'llama-{version}-bin-ubuntu-arm64.tar.gz', format: 'tar.gz', stripComponents: 1 }
      ]
    },
    ...(
      [
        ['amd64', 'x64', '12.8'],
        ['amd64', 'x64', '13.5'],
        ['arm64', 'arm64', '13.5'],
        // Older releases such as b10978 have CUDA 13.3 archives.
        ['amd64', 'x64', '13.3'],
        ['arm64', 'arm64', '13.3']
      ] as const
    ).map(([arch, assetArch, cuda]) => ({
      id: `cuda${cuda.replace('.', '')}`,
      label: `NVIDIA CUDA ${cuda}（glibc 2.38 / Ubuntu 24.04+）`,
      os: 'linux' as const,
      arch,
      executable: 'llama-server',
      archives: [
        {
          name: `llama-{version}-bin-ubuntu-cuda-${cuda}-${assetArch}.tar.gz`,
          format: 'tar.gz' as const,
          stripComponents: 1
        },
        {
          name: `cudart-llama-{version}-bin-ubuntu-cuda-${cuda}-${assetArch}.tar.gz`,
          format: 'tar.gz' as const,
          stripComponents: 1
        }
      ]
    })),
    {
      id: 'macos',
      label: 'CPU / Metal',
      os: 'macos',
      arch: 'amd64',
      executable: 'llama-server',
      archives: [
        { name: 'llama-{version}-bin-macos-x64.tar.gz', format: 'tar.gz', stripComponents: 1 }
      ]
    },
    {
      id: 'macos',
      label: 'CPU / Metal',
      os: 'macos',
      arch: 'arm64',
      executable: 'llama-server',
      archives: [
        { name: 'llama-{version}-bin-macos-arm64.tar.gz', format: 'tar.gz', stripComponents: 1 }
      ]
    },
    {
      id: 'cpu',
      label: 'CPU',
      os: 'windows',
      arch: 'amd64',
      executable: 'llama-server.exe',
      archives: [{ name: 'llama-{version}-bin-win-cpu-x64.zip', format: 'zip' }]
    },
    {
      id: 'cuda',
      label: 'NVIDIA CUDA 12.4',
      os: 'windows',
      arch: 'amd64',
      executable: 'llama-server.exe',
      archives: [
        { name: 'llama-{version}-bin-win-cuda-12.4-x64.zip', format: 'zip' },
        { name: 'cudart-llama-bin-win-cuda-12.4-x64.zip', format: 'zip' }
      ]
    },
    {
      id: 'vulkan',
      label: 'Vulkan',
      os: 'windows',
      arch: 'amd64',
      executable: 'llama-server.exe',
      archives: [{ name: 'llama-{version}-bin-win-vulkan-x64.zip', format: 'zip' }]
    }
  ]
} satisfies BinaryVersionProvider
