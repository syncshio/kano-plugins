import type { ParamDefinition, ParamGroup } from '@syncshio/kano-plugin-sdk'

const number = (
  id: string,
  label: string,
  arg: string,
  value: number | '',
  min: number,
  group: string,
  extra: Partial<ParamDefinition> = {}
): ParamDefinition => ({
  id,
  label,
  type: 'number',
  default: value,
  min,
  integer: true,
  optional: value === '',
  group,
  cli: { arg, when: 'set' },
  ...extra
})
const select = (
  id: string,
  label: string,
  arg: string,
  value: string,
  values: string[],
  group: string
): ParamDefinition => ({
  id,
  label,
  type: 'select',
  default: value,
  group,
  options: values.map((value) => ({ value, label: value })),
  cli: { arg, when: 'set' }
})
export const groups: ParamGroup[] = [
  { id: 'model', label: '模型与程序', order: 1 },
  { id: 'compute', label: '计算与内存', order: 2 },
  { id: 'server', label: '服务', order: 3 },
  { id: 'sampling', label: '采样默认值', order: 4, collapsed: true },
  { id: 'advanced', label: '高级参数', order: 5, collapsed: true }
]

export const params: ParamDefinition[] = [
  {
    id: 'executable',
    label: 'llama-server 路径',
    type: 'path',
    required: true,
    group: 'model',
    pathKind: 'file',
    defaultFn: (ctx) => (ctx.os === 'windows' ? 'llama-server.exe' : 'llama-server'),
    description: '可使用应用目录内的相对路径或绝对路径。商店安装会自动填写。'
  },
  {
    id: 'modelSource',
    label: '模型来源',
    type: 'select',
    default: 'local',
    group: 'model',
    options: [
      { value: 'local', label: '本地 GGUF' },
      { value: 'huggingface', label: 'Hugging Face' }
    ]
  },
  {
    id: 'model',
    label: 'GGUF 模型文件',
    type: 'path',
    default: '',
    required: true,
    group: 'model',
    pathKind: 'file',
    fileFilters: [{ name: 'GGUF 模型', extensions: ['gguf'] }],
    showWhen: { param: 'modelSource', equals: 'local' },
    cli: { arg: '--model', resolvePath: true },
    description: '选择 GGUF 文件；分片模型选择第一个分片。路径相对于应用目录。'
  },
  {
    id: 'hfRepo',
    label: 'Hugging Face 仓库',
    type: 'string',
    default: '',
    required: true,
    group: 'model',
    showWhen: { param: 'modelSource', equals: 'huggingface' },
    cli: '--hf-repo',
    placeholder: '作者/仓库:Q4_K_M',
    description: '首次启动由 llama.cpp 下载模型，需要能访问 Hugging Face。'
  },
  {
    id: 'hfFile',
    label: '仓库内文件名',
    type: 'string',
    default: '',
    group: 'model',
    showWhen: { param: 'modelSource', equals: 'huggingface' },
    cli: '--hf-file',
    description: '可选；填写时优先于仓库的量化后缀。'
  },
  {
    id: 'mmproj',
    label: '多模态投影文件',
    type: 'path',
    default: '',
    group: 'model',
    audience: 'advanced',
    pathKind: 'file',
    fileFilters: [{ name: 'GGUF 模型', extensions: ['gguf'] }],
    cli: { arg: '--mmproj', resolvePath: true },
    description:
      '可选；视觉模型对应的多模态投影文件（mmproj），配置后可在聊天页及 WebUI 中发送图片。'
  },
  {
    id: 'gpuLayers',
    label: 'GPU 卸载层数',
    type: 'string',
    default: 'auto',
    group: 'compute',
    cli: '--gpu-layers',
    description: 'auto 自动分配，all 全部卸载，0 使用 CPU，也可填写具体层数。',
    validate: (value) =>
      /^(auto|all|\d+)$/.test(String(value)) ? null : '请填写 auto、all 或非负整数'
  },
  number('ctxSize', '上下文长度', '--ctx-size', 4096, 0, 'compute', {
    description: '0 从模型读取；并行槽位会共享上下文预算。'
  }),
  number('threads', '生成线程数', '--threads', '', 1, 'compute', {
    description: '留空由 llama.cpp 自动选择。'
  }),
  number('threadsBatch', '提示词处理线程数', '--threads-batch', '', 1, 'compute', {
    audience: 'advanced'
  }),
  number('batchSize', '逻辑批次大小', '--batch-size', 2048, 1, 'compute', { audience: 'advanced' }),
  number('ubatchSize', '物理批次大小', '--ubatch-size', 512, 1, 'compute', {
    audience: 'advanced',
    validate: (value, ctx) =>
      Number(value) <= ctx.getParam<number>('batchSize') ? null : '物理批次不能大于逻辑批次'
  }),
  select(
    'flashAttention',
    'Flash Attention',
    '--flash-attn',
    'auto',
    ['auto', 'on', 'off'],
    'compute'
  ),
  select(
    'loadMode',
    '模型加载方式',
    '--load-mode',
    'auto',
    ['auto', 'none', 'mmap', 'mlock', 'mmap+mlock', 'dio'],
    'compute'
  ),
  select(
    'cacheTypeK',
    'K 缓存类型',
    '--cache-type-k',
    'f16',
    ['f32', 'f16', 'bf16', 'q8_0', 'q4_0', 'q4_1', 'iq4_nl', 'q5_0', 'q5_1'],
    'compute'
  ),
  select(
    'cacheTypeV',
    'V 缓存类型',
    '--cache-type-v',
    'f16',
    ['f32', 'f16', 'bf16', 'q8_0', 'q4_0', 'q4_1', 'iq4_nl', 'q5_0', 'q5_1'],
    'compute'
  ),
  select(
    'splitMode',
    '多 GPU 分配方式',
    '--split-mode',
    'layer',
    ['none', 'layer', 'row', 'tensor'],
    'compute'
  ),
  {
    id: 'devices',
    label: '计算设备',
    type: 'string',
    default: '',
    group: 'compute',
    audience: 'advanced',
    cli: '--device',
    description: '如 CUDA0,CUDA1 或 Vulkan0；none 禁用卸载。留空自动选择。'
  },
  {
    id: 'tensorSplit',
    label: 'GPU 分配比例',
    type: 'string',
    default: '',
    group: 'compute',
    audience: 'advanced',
    cli: '--tensor-split',
    placeholder: '3,1',
    validate: (value) =>
      !value ||
      (/^\d+(?:\.\d+)?(?:,\d+(?:\.\d+)?)*$/.test(String(value)) &&
        String(value)
          .split(',')
          .some((v) => Number(v) > 0))
        ? null
        : '请填写逗号分隔的非负比例，且至少一个大于 0'
  },
  number('mainGpu', '主 GPU 序号', '--main-gpu', 0, 0, 'compute', { audience: 'advanced' }),
  {
    id: 'host',
    label: '监听地址',
    type: 'string',
    default: '127.0.0.1',
    required: true,
    group: 'server',
    cli: '--host',
    description: '127.0.0.1 仅本机；0.0.0.0 允许局域网访问。',
    validate: (value) =>
      /^[a-zA-Z0-9.:-]+$/.test(String(value)) ? null : '请填写 IP 地址或主机名，不含协议和路径'
  },
  { id: 'port', label: '服务端口', type: 'port', default: 8080, group: 'server', cli: '--port' },
  number('parallel', '并行槽位', '--parallel', 1, 1, 'server'),
  {
    id: 'continuousBatching',
    label: '连续批处理',
    type: 'boolean',
    default: true,
    group: 'server',
    cli: { arg: '--cont-batching', falseArg: '--no-cont-batching', when: 'always' }
  },
  {
    id: 'apiKey',
    label: 'API 密钥',
    type: 'string',
    default: '',
    group: 'server',
    env: 'LLAMA_API_KEY',
    description: '可选。通过环境变量传递；聊天页使用同一密钥。多个密钥用逗号分隔，聊天使用第一个。'
  },
  number('temperature', '温度', '--temp', 0.8, 0, 'sampling', { integer: false, step: 0.05 }),
  number('topK', 'Top K', '--top-k', 40, 0, 'sampling'),
  number('topP', 'Top P', '--top-p', 0.95, 0, 'sampling', { max: 1, integer: false, step: 0.01 }),
  number('minP', 'Min P', '--min-p', 0.05, 0, 'sampling', { max: 1, integer: false, step: 0.01 }),
  number('repeatPenalty', '重复惩罚', '--repeat-penalty', 1, 0, 'sampling', {
    integer: false,
    step: 0.05
  }),
  number('seed', '随机种子', '--seed', -1, -1, 'sampling', { description: '-1 使用随机种子。' }),
  number('predict', '回复 token 上限', '--predict', 1024, -1, 'sampling', {
    validate: (value) => (Number(value) === -1 || Number(value) > 0 ? null : '请填写 -1 或正整数'),
    description: '-1 不限制。'
  }),
  {
    id: 'jinja',
    label: 'Jinja 聊天模板',
    type: 'boolean',
    default: true,
    group: 'advanced',
    cli: { arg: '--jinja', falseArg: '--no-jinja', when: 'always' }
  },
  {
    id: 'chatTemplate',
    label: '自定义聊天模板',
    type: 'text',
    default: '',
    group: 'advanced',
    cli: '--chat-template',
    description: '留空使用模型内置模板。'
  },
  {
    id: 'extraArgs',
    label: '额外启动参数',
    type: 'text',
    default: '',
    group: 'advanced',
    description: '用于未列出的 llama.cpp 参数；已由表单管理的选项请直接在上方设置。'
  }
]
