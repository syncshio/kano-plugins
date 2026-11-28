import { ref } from 'vue'

/**
 * Shared transient handoff state between Output Gallery preview and ComfyUI WorkflowRunner.
 * When the user clicks "设为参考图发送到运行器" on an output image, we upload it to ComfyUI's
 * input folder and store its uploaded filename here so the next opened WorkflowRunner can pick it up.
 */
export const pendingReferenceImages = ref<Record<string, { filename: string; uploadedAt: number }>>(
  {}
)

export function setPendingReferenceImage(appId: string, filename: string): void {
  pendingReferenceImages.value = {
    ...pendingReferenceImages.value,
    [appId]: { filename, uploadedAt: Date.now() }
  }
}

export function consumePendingReferenceImage(appId: string): string | undefined {
  const entry = pendingReferenceImages.value[appId]
  if (!entry) return undefined
  const next = { ...pendingReferenceImages.value }
  delete next[appId]
  pendingReferenceImages.value = next
  return entry.filename
}
