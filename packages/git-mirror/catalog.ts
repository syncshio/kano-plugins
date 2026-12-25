export interface OfficialRepoMirror {
  readonly id: string
  readonly label: string
  readonly source: string
  readonly sourceAliases?: readonly string[]
  readonly mirror: string
  readonly provider: string
}

/**
 * Curated official repository mirrors synced and maintained for Kano users.
 * Matches canonical upstream repositories and rewrites transport URLs only
 * (local `.git/config` keeps the upstream `origin`).
 */
export const OFFICIAL_REPO_MIRRORS: readonly OfficialRepoMirror[] = [
  {
    id: 'comfyui-jihulab',
    label: 'ComfyUI（极狐镜像）',
    source: 'https://github.com/comfyanonymous/ComfyUI',
    sourceAliases: ['https://github.com/Comfy-Org/ComfyUI'],
    mirror: 'https://jihulab.com/hanamizuki/comfyui.git',
    provider: '极狐 GitLab'
  },
  {
    id: 'comfyui-manager-jihulab',
    label: 'ComfyUI-Manager（极狐镜像）',
    source: 'https://github.com/Comfy-Org/ComfyUI-Manager',
    sourceAliases: ['https://github.com/ltdrdata/ComfyUI-Manager'],
    mirror: 'https://jihulab.com/hunter0726/comfyui-manager.git',
    provider: '极狐 GitLab'
  },
  {
    id: 'comfyui-controlnet-aux-jihulab',
    label: 'comfyui_controlnet_aux（极狐镜像）',
    source: 'https://github.com/Fannovel16/comfyui_controlnet_aux',
    mirror: 'https://jihulab.com/hunter0726/comfyui_controlnet_aux.git',
    provider: '极狐 GitLab'
  }
]
