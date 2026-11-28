/**
 * ComfyUI 插件特定类型
 */

/** 显存模式 */
export enum VramMode {
  Normal = 'normal',
  Low = 'low',
  High = 'high',
  NoVram = 'novram',
  GpuOnly = 'gpu-only',
  CPU = 'cpu'
}

/** VAE 精度 */
export enum VaePrecision {
  Auto = 'auto',
  FP16 = 'fp16',
  FP32 = 'fp32',
  BF16 = 'bf16'
}

/** UNet 精度 */
export enum UnetPrecision {
  Auto = 'auto',
  FP32 = 'fp32',
  FP64 = 'fp64',
  FP16 = 'fp16',
  BF16 = 'bf16',
  FP8E4M3FN = 'fp8_e4m3fn',
  FP8E5M2 = 'fp8_e5m2',
  FP8E8M0FNU = 'fp8_e8m0fnu'
}

/** 预览方法 */
export enum PreviewMethod {
  Auto = 'auto',
  Latent2RGB = 'latent2rgb',
  TAESD = 'taesd',
  None = 'none'
}
