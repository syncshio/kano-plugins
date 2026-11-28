import './style.css'
import { definePlugin } from '@syncshio/kano-plugin-sdk'
import TitlebarHardwareWidget from './TitlebarHardwareWidget.vue'

export default definePlugin({
  activate(api) {
    api.contribute.slot({
      id: 'hardware-badge',
      slot: 'titlebar:status',
      label: '硬件状态',
      order: 10,
      component: TitlebarHardwareWidget
    })
  }
})
