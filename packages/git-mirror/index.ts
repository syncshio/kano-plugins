import './style.css'
import { defineComponent, h } from 'vue'
import { definePlugin, GitMirror } from '@syncshio/kano-plugin-sdk'
import GitMirrorDrawer from './GitMirrorDrawer.vue'
import { createGitMirrorController } from './state'

export const gitMirrorPlugin = definePlugin({
  activate(api) {
    const controller = createGitMirrorController(api)

    api.services.provide(GitMirror, {
      resolveGitUrl: controller.resolveGitUrl,
      resolveRawUrl: controller.resolveRawUrl,
      getStatus: controller.getStatus,
      openSettings: controller.openSettings
    })

    const OverlaySlot = defineComponent({
      name: 'GitMirrorOverlaySlot',
      setup() {
        return () => h(GitMirrorDrawer, { controller })
      }
    })

    api.contribute.slot({
      id: 'mirror-drawer',
      slot: 'workspace:overlays',
      component: OverlaySlot
    })

    api.contribute.command({
      id: 'open-settings',
      label: 'Git 镜像设置',
      icon: 'i-lucide-git-branch',
      keywords: ['git', 'mirror', '镜像', '极狐', 'jihulab', 'github', 'insteadof'],
      run: () => {
        controller.openSettings()
      }
    })
  }
})

export default gitMirrorPlugin
