/**
 * ComfyUI 版本提供者
 */

import type { VersionProvider } from '@syncshio/kano-plugin-sdk'

export const versionProvider: VersionProvider = {
  kind: 'git',
  defaultBranch: 'master',

  recommendedRemotes: [
    {
      id: 'official',
      name: 'ComfyUI 官方',
      url: 'https://github.com/comfyanonymous/ComfyUI.git',
      description: '官方仓库',
      isDefault: true
    }
  ],

  presets: [
    {
      id: 'latest',
      name: '最新版',
      description: '跟随主分支，包含最新功能',
      branch: 'master',
      isRecommended: true
    }
  ],

  getChangelogUrl() {
    return 'https://github.com/comfyanonymous/ComfyUI/commits/master'
  }
}
