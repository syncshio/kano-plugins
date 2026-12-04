import './style.css'
import { defineComponent, h } from 'vue'
import { definePlugin, RecipeStudio } from '@syncshio/kano-plugin-sdk'
import RecipeStudioDialog from './RecipeStudioDialog.vue'
import { createRecipeStudioController } from './state'

export const recipeStudioPlugin = definePlugin({
  activate(api) {
    const controller = createRecipeStudioController(api)

    api.services.provide(RecipeStudio, {
      open: controller.open,
      hasAppTarget: controller.hasAppTarget,
      registerAppProvider: controller.registerAppProvider
    })

    const OverlaySlot = defineComponent({
      name: 'RecipeStudioOverlaySlot',
      setup() {
        return () => h(RecipeStudioDialog, { controller })
      }
    })

    api.contribute.slot({
      id: 'studio-dialog',
      slot: 'workspace:overlays',
      component: OverlaySlot
    })

    api.contribute.command({
      id: 'open-studio',
      label: '制作应用整合包',
      icon: 'i-lucide-package-plus',
      keywords: ['recipe', 'bundle', '整合包', 'studio'],
      run: async () => {
        await controller.open()
      }
    })

    api.contribute.action({
      id: 'export-bundle',
      label: '导出为整合包',
      icon: 'i-lucide-package-plus',
      placements: ['context-menu'],
      order: 60,
      filter: (app) => controller.hasAppTarget(app.id),
      run: async (app) => {
        await controller.open({ appId: app.id })
      }
    })
  }
})

export default recipeStudioPlugin
