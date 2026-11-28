import type {
  CliArgument,
  CliValue,
  ParamDefinition,
  ParamGroup,
  ParamOption,
  ParamRule
} from '@syncshio/kano-plugin-sdk'
import { getManagedCliFlags } from '@syncshio/kano-plugin-sdk'
import { DEVICE_ARGS } from './bindings'
import { VramMode, VaePrecision, UnetPrecision, PreviewMethod } from './types'
import { OMNIXPU_PARAMS, OMNIXPU_RULES } from './omnixpu'

export const PARAM_GROUPS: ParamGroup[] = [
  { id: 'general', label: '常规设置', icon: 'i-lucide-settings-2', order: 0 },
  { id: 'network', label: '网络设置', icon: 'i-lucide-globe', order: 1 },
  { id: 'performance', label: '显存与性能', icon: 'i-lucide-gauge', order: 2, collapsed: true },
  {
    id: 'precision',
    label: '精度与注意力',
    icon: 'i-lucide-sliders-horizontal',
    order: 3,
    collapsed: true
  },
  { id: 'cache', label: '节点缓存', icon: 'i-lucide-database', order: 4, collapsed: true },
  { id: 'paths', label: '路径设置', icon: 'i-lucide-folder', order: 5, collapsed: true },
  { id: 'nodes', label: '节点与管理器', icon: 'i-lucide-puzzle', order: 6, collapsed: true },
  { id: 'advanced', label: '高级选项', icon: 'i-lucide-wrench', order: 7, collapsed: true }
]

function flag(
  id: string,
  label: string,
  description: string,
  group: string,
  arg: string
): ParamDefinition {
  return {
    id,
    label,
    description,
    group,
    type: 'boolean',
    default: false,
    audience: 'advanced',
    cli: arg
  }
}

function value(
  id: string,
  label: string,
  description: string,
  group: string,
  arg: string,
  extra: Partial<ParamDefinition> = {}
): ParamDefinition {
  return {
    id,
    label,
    description,
    group,
    type: 'string',
    default: '',
    audience: 'advanced',
    cli: { arg, format: 'value', when: 'changed' },
    ...extra
  }
}

function number(
  id: string,
  label: string,
  description: string,
  group: string,
  arg: string,
  defaultValue: number | '',
  min: number,
  step = 1
): ParamDefinition {
  return value(id, label, description, group, arg, {
    type: 'number',
    default: defaultValue,
    min,
    step,
    integer: step === 1,
    optional: defaultValue === '',
    cli: { arg, when: 'changed' }
  })
}

function choice(
  id: string,
  label: string,
  description: string,
  group: string,
  entries: Array<[string, string, (string | CliArgument)?]>,
  defaultValue = 'auto'
): ParamDefinition {
  return {
    id,
    label,
    description,
    group,
    type: 'select',
    default: defaultValue,
    audience: 'advanced',
    options: entries.map(([key, text, cli]) => ({ value: key, label: text, cli }))
  }
}

function toggle(
  id: string,
  label: string,
  description: string,
  group: string,
  enable: string,
  disable: string,
  enabledValues?: CliValue[]
): ParamDefinition {
  return choice(id, label, description, group, [
    ['auto', '自动'],
    [
      'enabled',
      '开启',
      enabledValues ? { arg: enable, format: 'values', values: enabledValues } : enable
    ],
    ['disabled', '关闭', disable]
  ])
}

export function lines(input: unknown): string[] {
  return String(input ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

function lineList(
  id: string,
  label: string,
  description: string,
  group: string,
  arg: string,
  repeated = false
): ParamDefinition {
  return value(id, label, description, group, arg, {
    type: 'text',
    cli: { arg, format: repeated ? 'repeat' : 'values', split: 'lines' }
  })
}

const logOptions: ParamOption[] = ['DEBUG', 'DETAIL', 'INFO', 'WARNING', 'ERROR', 'CRITICAL'].map(
  (level) => ({ label: level, value: level })
)

export const PARAM_DEFINITIONS: ParamDefinition[] = [
  ...OMNIXPU_PARAMS,
  value(
    'previewMethod',
    '预览方法',
    '采样节点的默认预览方式；ComfyUI 默认不生成预览',
    'general',
    '--preview-method',
    {
      type: 'select',
      default: PreviewMethod.None,
      options: Object.values(PreviewMethod).map((method) => ({
        value: method,
        label: { none: '禁用', auto: '自动', latent2rgb: 'Latent2RGB', taesd: 'TAESD' }[method]
      })),
      audience: 'basic'
    }
  ),
  number('previewSize', '预览尺寸上限（像素）', '', 'general', '--preview-size', 512, 1),
  {
    ...flag('autoLaunch', '启动时打开浏览器', '', 'general', '--auto-launch'),
    audience: 'basic',
    cli: { arg: '--auto-launch', format: 'flag', falseArg: '--disable-auto-launch', when: 'always' }
  },
  flag('multiUser', '多用户存储', '为不同用户分别保存设置与工作流', 'general', '--multi-user'),
  flag(
    'disableMetadata',
    '禁用输出元数据',
    '不在生成文件中保存提示词与工作流元数据',
    'general',
    '--disable-metadata'
  ),

  {
    ...number('port', '监听端口', '', 'network', '--port', 8188, 1),
    type: 'port',
    max: 65535,
    audience: 'basic'
  },
  value(
    'listen',
    '监听地址',
    '支持逗号分隔的多个 IP；0.0.0.0,:: 监听所有 IPv4 和 IPv6 地址',
    'network',
    '--listen',
    {
      default: '127.0.0.1',
      required: true,
      placeholder: '127.0.0.1',
      validate: (input) =>
        typeof input === 'string' && input.split(',').every((host) => host.trim())
          ? null
          : '请填写监听地址，多个地址用逗号分隔',
      cli: { arg: '--listen', split: 'comma', join: ',', when: 'changed' }
    }
  ),
  value(
    'enableCorsHeader',
    '允许跨域来源',
    '留空不启用 CORS；* 允许所有来源',
    'network',
    '--enable-cors-header',
    { placeholder: '*' }
  ),
  number(
    'maxUploadSize',
    '上传大小上限（MB）',
    '',
    'network',
    '--max-upload-size',
    100,
    0.001,
    0.1
  ),
  value(
    'tlsKeyfile',
    'TLS 私钥',
    '启用 HTTPS 时需同时配置证书和私钥文件',
    'network',
    '--tls-keyfile'
  ),
  value('tlsCertfile', 'TLS 证书', '与 TLS 私钥配套的证书文件', 'network', '--tls-certfile'),
  flag(
    'enableCompressResponseBody',
    '压缩 HTTP 响应',
    '',
    'network',
    '--enable-compress-response-body'
  ),
  value(
    'comfyApiBase',
    'Comfy API 地址',
    'API 节点的服务地址，可填写本机、局域网或代理地址',
    'network',
    '--comfy-api-base',
    {
      default: 'https://api.comfy.org',
      required: true,
      validate: (input) => {
        try {
          return ['http:', 'https:'].includes(new URL(String(input)).protocol)
            ? null
            : '请输入 HTTP 或 HTTPS 地址'
        } catch {
          return '请输入有效的 HTTP 或 HTTPS 地址'
        }
      }
    }
  ),

  {
    ...choice(
      'vramMode',
      '显存模式',
      '自动模式由 ComfyUI 管理；低显存在动态显存启用时无效',
      'performance',
      [
        [VramMode.Normal, '自动'],
        [VramMode.Low, '低显存', '--lowvram'],
        [VramMode.NoVram, '极低显存', '--novram'],
        [VramMode.High, '保留模型在显存', '--highvram'],
        [VramMode.GpuOnly, '全部使用 GPU', '--gpu-only'],
        [VramMode.CPU, '全部使用 CPU', '--cpu']
      ],
      VramMode.Normal
    ),
    audience: 'basic'
  },
  toggle(
    'dynamicVram',
    '动态显存',
    '自动按设备与 PyTorch 支持情况启用；关闭后使用估算式模型加载',
    'performance',
    '--enable-dynamic-vram',
    '--disable-dynamic-vram'
  ),
  number(
    'reserveVram',
    '预留显存（GB）',
    '为系统和其他软件预留；留空由 ComfyUI 决定',
    'performance',
    '--reserve-vram',
    '',
    0,
    0.1
  ),
  number(
    'vramHeadroom',
    '动态显存额外余量（GB）',
    '在默认余量之外保持空闲，也计入其他应用占用',
    'performance',
    '--vram-headroom',
    0,
    0,
    0.1
  ),
  flag(
    'disableNvmlPressure',
    '禁用 NVML 压力检测',
    '动态显存使用 CUDA 查询内存压力',
    'performance',
    '--disable-nvml-pressure'
  ),
  toggle(
    'asyncOffload',
    '异步权重卸载',
    'NVIDIA 和 AMD 默认启用；可显式开启或关闭',
    'performance',
    '--async-offload',
    '--disable-async-offload',
    [{ param: 'offloadStreams' }]
  ),
  {
    ...number(
      'offloadStreams',
      '卸载流数量',
      '异步卸载的并发流数',
      'performance',
      '--async-offload',
      2,
      1
    ),
    showWhen: { param: 'asyncOffload', equals: 'enabled' },
    cli: undefined
  },
  toggle(
    'cudaMalloc',
    'CUDA 内存分配器',
    '自动遵循 ComfyUI 的 cudaMallocAsync 决策',
    'performance',
    '--cuda-malloc',
    '--disable-cuda-malloc'
  ),
  flag(
    'disableSmartMemory',
    '积极卸载模型',
    '尽可能将模型卸载到系统内存',
    'performance',
    '--disable-smart-memory'
  ),
  flag(
    'disablePinnedMemory',
    '禁用锁页内存',
    '关闭 pinned memory',
    'performance',
    '--disable-pinned-memory'
  ),
  flag(
    'forceNonBlocking',
    '强制非阻塞传输',
    '可能改善部分非 NVIDIA 设备的性能，也可能影响工作流',
    'performance',
    '--force-non-blocking'
  ),
  flag(
    'fastDisk',
    '优先使用快速磁盘',
    '动态加载和卸载时优先使用磁盘而非未锁页内存，适合快速 NVMe',
    'performance',
    '--fast-disk'
  ),
  flag(
    'mmapTorchFiles',
    '映射 Torch 模型文件',
    '加载 ckpt / pt 文件时使用 mmap',
    'performance',
    '--mmap-torch-files'
  ),
  flag(
    'disableMmap',
    '禁用 safetensors 映射',
    '加载 safetensors 时不使用 mmap',
    'performance',
    '--disable-mmap'
  ),
  flag(
    'disableCudaGraphs',
    '禁用 CUDA Graphs',
    '关闭模型编译器的 CUDA Graphs 子功能',
    'performance',
    '--disable-cuda-graphs'
  ),
  flag(
    'disableComfyCompiler',
    '禁用模型编译器',
    '关闭 Comfy 模型编译器，同时关闭 CUDA Graphs',
    'performance',
    '--disable-comfy-compiler'
  ),
  flag(
    'deterministic',
    '确定性算法',
    '尽可能使用较慢的确定性算法，仍不保证所有图像完全一致',
    'performance',
    '--deterministic'
  ),
  value(
    'fast',
    '实验性优化',
    '空白关闭；all 开启全部，或以空格分隔 fp16_accumulation、fp8_matrix_mult、cublas_ops、autotune',
    'performance',
    '--fast',
    {
      audience: 'expert',
      ownedArgs: ['--fast'],
      cli: (input) =>
        !String(input).trim()
          ? []
          : String(input).trim() === 'all'
            ? ['--fast']
            : ['--fast', ...String(input).trim().split(/\s+/)],
      validate: (input) =>
        String(input).trim() === 'all' ||
        String(input)
          .trim()
          .split(/\s+/)
          .every((item) =>
            ['', 'fp16_accumulation', 'fp8_matrix_mult', 'cublas_ops', 'autotune'].includes(item)
          )
          ? null
          : '请填写 all 或列出的优化名称'
    }
  ),
  toggle(
    'tritonBackend',
    'Triton 后端',
    '控制 comfy-kitchen 的 Triton 后端，默认关闭',
    'performance',
    '--enable-triton-backend',
    '--disable-triton-backend'
  ),

  choice('forcePrecision', '全局精度', '强制 FP16 同时将扩散模型设为 FP16', 'precision', [
    ['auto', '自动'],
    ['fp32', 'FP32', '--force-fp32'],
    ['fp16', 'FP16', '--force-fp16']
  ]),
  choice(
    'unetPrecision',
    '扩散模型精度',
    '设置扩散模型的计算精度或 FP8 权重存储格式',
    'precision',
    Object.values(UnetPrecision).map((precision) => [
      precision,
      precision === 'auto' ? '自动' : precision.toUpperCase(),
      precision === 'auto' ? undefined : `--${precision}-unet`
    ])
  ),
  choice(
    'vaePrecision',
    'VAE 精度',
    'FP16 可能产生黑图，可改用 FP32 或 BF16',
    'precision',
    Object.values(VaePrecision).map((precision) => [
      precision,
      precision === 'auto' ? '自动' : precision.toUpperCase(),
      precision === 'auto' ? undefined : `--${precision}-vae`
    ])
  ),
  choice(
    'textEncoderPrecision',
    '文本编码器权重精度',
    '',
    'precision',
    ['auto', 'fp16', 'fp32', 'bf16', 'fp8_e4m3fn', 'fp8_e5m2'].map((precision) => [
      precision,
      precision === 'auto' ? '自动' : precision.toUpperCase(),
      precision === 'auto' ? undefined : `--${precision}-text-enc`
    ])
  ),
  flag('cpuVae', '在 CPU 上运行 VAE', '', 'precision', '--cpu-vae'),
  flag(
    'fp16Intermediates',
    'FP16 中间张量',
    '实验性：节点之间使用 FP16 中间张量',
    'precision',
    '--fp16-intermediates'
  ),
  flag('forceChannelsLast', 'Channels Last 格式', '', 'precision', '--force-channels-last'),
  flag(
    'supportsFp8Compute',
    '强制 FP8 计算支持',
    '让 ComfyUI 假定设备支持 FP8 计算，仅用于已确认兼容的设备',
    'precision',
    '--supports-fp8-compute'
  ),
  choice(
    'attention',
    '注意力实现',
    'Sage / Flash 需要对应 Python 包；split / quad 在 xformers 启用时会被忽略',
    'precision',
    [
      ['auto', '自动'],
      ['pytorch', 'PyTorch', '--use-pytorch-cross-attention'],
      ['split', 'Split', '--use-split-cross-attention'],
      ['quad', 'Sub-quadratic', '--use-quad-cross-attention'],
      ['sage', 'SageAttention', '--use-sage-attention'],
      ['flash', 'FlashAttention', '--use-flash-attention'],
      ['ck', 'Comfy Kitchen', '--use-ck-attention']
    ]
  ),
  flag('disableXformers', '禁用 xformers', '', 'precision', '--disable-xformers'),
  toggle(
    'attentionUpcast',
    '注意力升精度',
    '自动由 ComfyUI 决定；黑图时可尝试开启',
    'precision',
    '--force-upcast-attention',
    '--dont-upcast-attention'
  ),

  choice(
    'cacheMode',
    '缓存模式',
    '默认按系统 RAM 压力缓存；LRU 可能使用更多 RAM / VRAM',
    'cache',
    [
      [
        'ram',
        'RAM 压力缓存',
        {
          arg: '--cache-ram',
          format: 'values',
          values: [
            { param: 'cacheRam', optional: true },
            { param: 'cacheRamInactive', optional: true }
          ]
        }
      ],
      ['classic', '经典缓存', '--cache-classic'],
      ['lru', 'LRU 缓存', { arg: '--cache-lru', values: [{ param: 'cacheLru' }] }],
      ['none', '禁用缓存', '--cache-none'],
      ['high-ram', '高 RAM 模式', '--high-ram']
    ],
    'ram'
  ),
  {
    ...number(
      'cacheRam',
      '活跃缓存 RAM 余量（GB）',
      '留空按总 RAM 的 10%，最低 2 GB、最高 10 GB',
      'cache',
      '--cache-ram',
      '',
      0,
      0.1
    ),
    showWhen: { param: 'cacheMode', equals: 'ram' },
    cli: undefined
  },
  {
    ...number(
      'cacheRamInactive',
      '非活跃缓存 RAM 余量（GB）',
      '留空按总 RAM，最高 128 GB',
      'cache',
      '--cache-ram',
      '',
      0,
      0.1
    ),
    showWhen: { param: 'cacheMode', equals: 'ram' },
    cli: undefined
  },
  {
    ...number('cacheLru', 'LRU 节点结果数量', '', 'cache', '--cache-lru', 10, 1),
    showWhen: { param: 'cacheMode', equals: 'lru' },
    cli: undefined
  },

  ...[
    [
      'baseDirectory',
      '基础目录',
      '模型、custom_nodes、输入、输出、临时和用户目录的基础路径',
      '--base-directory'
    ],
    ['outputDirectory', '输出目录', '生成文件的保存目录，覆盖基础目录', '--output-directory'],
    ['inputDirectory', '输入目录', '输入文件目录，覆盖基础目录', '--input-directory'],
    [
      'tempDirectory',
      '临时目录的父目录',
      'ComfyUI 在此目录下使用 temp 子目录，并在启动和退出时清空该子目录',
      '--temp-directory'
    ],
    ['userDirectory', '用户目录', '已存在的用户目录，覆盖基础目录', '--user-directory'],
    [
      'modelsDirectory',
      '模型目录',
      '已存在的模型目录，覆盖基础目录中的 models',
      '--models-directory'
    ],
    ['frontEndRoot', '本地前端目录', '已存在的前端文件目录，优先于前端版本设置', '--front-end-root']
  ].map(([id, label, description, arg]) =>
    value(id, label, id === 'tempDirectory' ? '' : description, 'paths', arg, {
      type: 'path',
      warning: id === 'tempDirectory' ? description : undefined,
      cli: { arg, resolvePath: true }
    })
  ),
  lineList(
    'extraModelPathsConfig',
    '额外模型路径配置',
    '每行一个 YAML 文件路径，包含空格的路径无需引号',
    'paths',
    '--extra-model-paths-config',
    true
  ),

  flag(
    'disableAllCustomNodes',
    '禁用自定义节点',
    '排查节点问题时停止加载所有自定义节点，白名单除外',
    'nodes',
    '--disable-all-custom-nodes'
  ),
  {
    ...lineList(
      'whitelistCustomNodes',
      '自定义节点白名单',
      '每行一个节点文件夹名称，仍加载这些节点',
      'nodes',
      '--whitelist-custom-nodes'
    ),
    showWhen: { param: 'disableAllCustomNodes', truthy: true }
  },
  flag(
    'disableApiNodes',
    '禁用 API 节点',
    '不加载 API 节点，并阻止前端与互联网通信',
    'nodes',
    '--disable-api-nodes'
  ),
  flag(
    'enableManager',
    '启用 ComfyUI Manager',
    '需要安装 manager_requirements.txt 中的管理器依赖',
    'nodes',
    '--enable-manager'
  ),
  choice(
    'managerUi',
    '管理器界面',
    '旧版界面会隐式启用管理器；关闭界面仍保留后台安装任务',
    'nodes',
    [
      ['auto', '默认'],
      ['disabled', '关闭界面', '--disable-manager-ui'],
      ['legacy', '旧版界面', '--enable-manager-legacy-ui']
    ]
  ),

  value(
    'cudaDevices',
    '可见 CUDA / ROCm 设备',
    '留空使用生成引擎选择的 GPU；可填写 0,1 或 all 覆盖单卡选择',
    'advanced',
    '--cuda-device',
    {
      audience: 'expert',
      cli: undefined,
      validate: (input) =>
        /^(?:|all|\d+(?:,\d+)*)$/.test(String(input))
          ? null
          : '请填写设备序号、逗号分隔的序号或 all'
    }
  ),
  {
    ...number(
      'defaultDevice',
      '默认设备序号',
      '保留其他设备可见并选择默认设备；留空由 ComfyUI 决定',
      'advanced',
      '--default-device',
      '',
      0
    ),
    max: 31
  },
  value(
    'oneapiDeviceSelector',
    'oneAPI 设备选择器',
    '留空使用生成引擎选择的 Intel GPU；可填写自定义选择表达式',
    'advanced',
    '--oneapi-device-selector',
    { cli: undefined, audience: 'expert' }
  ),
  value(
    'frontEndVersion',
    '前端版本',
    '留空使用安装的前端；指定 owner/repo@版本 时从 GitHub 获取',
    'advanced',
    '--front-end-version',
    {
      placeholder: 'Comfy-Org/ComfyUI_frontend@latest',
      validate: (input) =>
        !input || /^[^/\s]+\/[^@\s]+@[^\s]+$/.test(String(input))
          ? null
          : '格式应为 owner/repo@版本'
    }
  ),
  value(
    'defaultHashingFunction',
    '文件比较哈希',
    '重复文件名或内容比较所用的哈希算法',
    'advanced',
    '--default-hashing-function',
    {
      type: 'select',
      default: 'sha256',
      options: ['md5', 'sha1', 'sha256', 'sha512'].map((hash) => ({ label: hash, value: hash }))
    }
  ),
  value(
    'databaseUrl',
    '数据库 URL',
    '留空使用有效用户目录中的 comfyui.db；内存数据库可填 sqlite:///:memory:',
    'advanced',
    '--database-url'
  ),
  flag(
    'enableAssets',
    '启用资源系统',
    '启用资源 API、数据库同步与后台扫描',
    'advanced',
    '--enable-assets'
  ),
  flag(
    'enableAssetHashing',
    '资源内容哈希',
    '扫描时计算 blake3 哈希，会增加大型模型目录扫描与输出成本',
    'advanced',
    '--enable-asset-hashing'
  ),
  lineList(
    'featureFlags',
    '服务特性开关',
    '每行一个 KEY 或 KEY=VALUE，重复传递给 ComfyUI',
    'advanced',
    '--feature-flag',
    true
  ),
  value('verbose', '控制台日志级别', '', 'advanced', '--verbose', {
    type: 'select',
    default: 'INFO',
    options: logOptions
  }),
  value(
    'logFile',
    '日志文件',
    '额外写入的日志文件路径；留空仅输出控制台',
    'advanced',
    '--verbose',
    {
      cli: {
        arg: '--verbose',
        format: 'values',
        values: [{ param: 'logFileLevel' }, { param: 'logFile' }]
      }
    }
  ),
  {
    id: 'logFileLevel',
    label: '文件日志级别',
    type: 'select',
    default: 'INFO',
    options: logOptions,
    group: 'advanced',
    audience: 'advanced',
    showWhen: { param: 'logFile', truthy: true }
  },
  flag(
    'logStdout',
    '日志输出到 stdout',
    '将普通日志从 stderr 改为 stdout',
    'advanced',
    '--log-stdout'
  ),
  flag('dontPrintServer', '隐藏服务地址输出', '', 'advanced', '--dont-print-server'),
  flag(
    'debugHang',
    '卡住时输出调用栈',
    '使用 Ctrl+C 输出调用栈以排查卡住问题',
    'advanced',
    '--debug-hang'
  ),
  flag(
    'assertGraphBreaks',
    '编译图中断时报错',
    '模型编译器发生 graph break 时直接失败，供调试使用',
    'advanced',
    '--assert-graph-breaks'
  ),
  {
    id: 'extraArgs',
    label: '额外启动参数',
    description: '追加当前页面未提供的参数；已有选项请在对应设置中修改',
    type: 'text',
    default: '',
    group: 'advanced',
    audience: 'expert'
  }
]

export const MANAGED_ARGS = getManagedCliFlags({
  params: PARAM_DEFINITIONS,
  ownedArgs: DEVICE_ARGS
})

export const PARAM_RULES: ParamRule[] = [
  ...OMNIXPU_RULES,
  {
    id: 'tls-pair',
    params: ['tlsKeyfile', 'tlsCertfile'],
    message: 'HTTPS 需要同时设置 TLS 证书和私钥',
    when: {
      or: [
        {
          and: [
            { param: 'tlsKeyfile', set: true },
            { param: 'tlsCertfile', set: false }
          ]
        },
        {
          and: [
            { param: 'tlsKeyfile', set: false },
            { param: 'tlsCertfile', set: true }
          ]
        }
      ]
    }
  },
  {
    id: 'cache-ram-pair',
    params: ['cacheRam', 'cacheRamInactive'],
    message: '设置非活跃缓存余量时，请同时填写活跃缓存余量',
    when: {
      and: [
        { param: 'cacheMode', equals: 'ram' },
        { param: 'cacheRam', set: false },
        { param: 'cacheRamInactive', set: true }
      ]
    }
  },
  {
    id: 'precision-conflict',
    params: ['forcePrecision', 'unetPrecision'],
    message: '全局 FP16 会覆盖扩散模型精度，请将扩散模型精度设为自动或 FP16',
    when: {
      and: [
        { param: 'forcePrecision', equals: 'fp16' },
        { not: { param: 'unetPrecision', in: ['auto', 'fp16'] } }
      ]
    }
  },
  {
    id: 'default-device-ignored',
    params: ['defaultDevice', 'cudaDevices'],
    severity: 'warning',
    message: '可见 CUDA / ROCm 设备设置会覆盖默认设备序号',
    when: {
      and: [
        { param: 'defaultDevice', set: true },
        { param: 'cudaDevices', set: true }
      ]
    }
  }
]
