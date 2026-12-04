import './style.css'
import { defineComponent, h, type PropType } from 'vue'
import {
  definePlugin,
  PythonAccelerators,
  type AppInstance,
  type PublicAppInstance
} from '@syncshio/kano-plugin-sdk'
import AcceleratorsDrawerHost from './AcceleratorsDrawerHost.vue'
import { createAcceleratorsController } from './state'
import ToolbarButton from './ToolbarButton.vue'

export const pythonAcceleratorsPlugin = definePlugin({
  activate(api) {
    const controller = createAcceleratorsController(api)

    api.services.provide(PythonAccelerators, {
      resolvePackage: controller.resolvePackage,
      open: controller.open,
      registerAppProvider: controller.registerAppProvider
    })

    const ToolbarSlot = defineComponent({
      name: 'PythonAcceleratorsToolbarSlot',
      props: {
        app: { type: Object as PropType<AppInstance | PublicAppInstance>, default: undefined }
      },
      emits: ['changed'],
      setup(props, { emit }) {
        return () =>
          h(ToolbarButton, {
            app: props.app,
            controller,
            onChanged: () => emit('changed')
          })
      }
    })

    const OverlaySlot = defineComponent({
      name: 'PythonAcceleratorsOverlaySlot',
      setup() {
        return () => h(AcceleratorsDrawerHost, { controller })
      }
    })

    api.contribute.slot({
      id: 'python-toolbar',
      slot: 'app:python:toolbar',
      order: 10,
      component: ToolbarSlot
    })

    api.contribute.slot({
      id: 'workspace-drawer',
      slot: 'workspace:overlays',
      component: OverlaySlot
    })
  }
})

export default pythonAcceleratorsPlugin
