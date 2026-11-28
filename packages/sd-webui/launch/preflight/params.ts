export const OWNED_ARGS = [
  '--backend',
  '--device-name',
  '--device-id',
  '--use-cpu',
  '--use-directml',
  '--use-ipex',
  '--lowvram',
  '--medvram',
  '--medvram-sdxl',
  '--lowram',
  '--xformers',
  '--force-enable-xformers',
  '--xformers-flash-attention',
  '--opt-sdp-attention',
  '--opt-sdp-no-mem-attention',
  '--opt-sub-quad-attention',
  '--opt-split-attention',
  '--opt-split-attention-invokeai',
  '--opt-split-attention-v1',
  '--disable-opt-split-attention',
  '--precision',
  '--skip-torch-cuda-test',
  '--skip-install'
]

export function readNumberParam(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value
  }

  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed
    }
  }

  return fallback
}
