export interface OfficialRepoMirror {
  readonly id: string
  readonly label: string
  readonly source: string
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
    mirror: 'https://jihulab.com/hanamizuki/comfyui.git',
    provider: '极狐 GitLab'
  }
]
