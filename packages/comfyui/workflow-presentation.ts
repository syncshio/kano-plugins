import { record } from './workflow'

const widgetKeys: Record<string, string[]> = {
  CLIPTextEncode: ['text'],
  KSampler: [
    'seed',
    'control_after_generate',
    'steps',
    'cfg',
    'sampler_name',
    'scheduler',
    'denoise'
  ],
  KSamplerAdvanced: [
    'add_noise',
    'noise_seed',
    'control_after_generate',
    'steps',
    'cfg',
    'sampler_name',
    'scheduler',
    'start_at_step',
    'end_at_step',
    'return_with_leftover_noise'
  ],
  EmptyLatentImage: ['width', 'height', 'batch_size'],
  CheckpointLoaderSimple: ['ckpt_name'],
  LoraLoader: ['lora_name', 'strength_model', 'strength_clip'],
  VAELoader: ['vae_name']
}
const labels: Record<string, string> = {
  text: '提示词',
  positive: '正向提示词',
  negative: '负向提示词',
  seed: '随机种子',
  noise_seed: '噪声种子',
  steps: '采样步数',
  cfg: '提示词引导系数',
  sampler_name: '采样器',
  scheduler: '调度器',
  denoise: '降噪强度',
  control_after_generate: '生成后种子操作',
  width: '宽度',
  height: '高度',
  batch_size: '批次数量',
  ckpt_name: '基础模型',
  lora_name: 'LoRA 模型',
  vae_name: 'VAE 模型',
  strength_model: '模型强度',
  strength_clip: '文本编码强度',
  add_noise: '添加噪声',
  start_at_step: '起始步数',
  end_at_step: '结束步数',
  return_with_leftover_noise: '保留剩余噪声',
  model: '模型',
  latent_image: '潜空间图像'
}
export function parameterRows(values: Record<string, unknown> | unknown[], nodeType?: string) {
  return Object.entries(values).map(([key, value]) => {
    const name = Array.isArray(values)
      ? (nodeType && widgetKeys[nodeType]?.[Number(key)]) || '参数 ' + (Number(key) + 1)
      : key
    const group = Array.isArray(value) || record(value) ? value : undefined
    const text = group
      ? ''
      : value === true
        ? '开启'
        : value === false
          ? '关闭'
          : value === null
            ? '未设置'
            : value === ''
              ? '空字符串'
              : String(value)
    return {
      key,
      label: labels[name] || name,
      group,
      text,
      copy: typeof value === 'number' || (typeof value === 'string' && !!value)
    }
  })
}
