import type { ParamDefinition, ParamGroup } from '@syncshio/kano-plugin-sdk'

export const groups: ParamGroup[] = [
  { id: 'server', label: '服务', order: 1 },
  { id: 'runtime', label: '运行环境', order: 2 },
  { id: 'advanced', label: '高级参数', order: 3, collapsed: true }
]

export function isWebProfile(name: string): boolean {
  return (
    /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name) &&
    !['node_modules', 'desktop', 'headless', 'sdk', 'sdk-minimal', 'acp'].includes(name)
  )
}

// dsh parses profile options before passing the remaining arguments to the WebUI.
export const params: ParamDefinition[] = [
  {
    id: 'profile',
    label: 'Web 配置名称',
    type: 'string',
    default: 'web',
    group: 'advanced',
    required: true,
    cli: '--profile',
    description:
      '默认 web。自定义配置必须已存在且包含 Web 应用；模型和 API 密钥在 dsh 的 Settings → Models 中配置。',
    validate: (value) => (isWebProfile(String(value)) ? null : '请填写 web 或自定义 Web 配置名称')
  },
  {
    id: 'patches',
    label: '配置补丁',
    type: 'text',
    default: '',
    group: 'advanced',
    cli: { arg: '--patch', format: 'repeat', split: 'lines', resolvePath: true, when: 'set' },
    description: '每行一个 Cordis 配置补丁文件，按顺序合并；相对路径以应用目录为基准。'
  },
  {
    id: 'dataDir',
    label: '配置与会话目录',
    type: 'path',
    pathKind: 'directory',
    default: '.kano/dsh',
    group: 'runtime',
    required: true,
    env: { name: 'DSH_HOME', format: 'path' },
    description: '保存 dsh 配置、会话和凭据。工作目录在 dsh WebUI 中选择。'
  },
  {
    id: 'host',
    label: '监听地址',
    type: 'string',
    default: '127.0.0.1',
    required: true,
    group: 'server',
    cli: '--host',
    description: '默认仅本机访问。保留 dsh 自身对监听地址和可信主机的限制。',
    validate: (value) =>
      String(value).trim() === '0.0.0.0' ? 'dsh 不支持监听 0.0.0.0，请指定具体地址' : null
  },
  {
    id: 'port',
    label: '端口',
    type: 'port',
    default: 3080,
    min: 1,
    max: 65535,
    integer: true,
    group: 'server',
    cli: '--port'
  },
  {
    id: 'noOpen',
    label: '不打开外部浏览器',
    type: 'boolean',
    default: true,
    group: 'server',
    cli: '--no-open',
    description: '启动后可直接使用 Kano 的 WebUI 页面。'
  },
  {
    id: 'trustedHosts',
    label: '额外可信主机',
    type: 'text',
    default: '',
    group: 'advanced',
    cli: { arg: '--trusted-host', format: 'repeat', split: 'lines', when: 'set' },
    description:
      '可选，每行一个 host:port，用于访问 dsh 的明确主机地址。默认使用 dsh 的本机信任规则。'
  },
  {
    id: 'nodeOptions',
    label: 'Node 选项',
    type: 'string',
    default: '',
    group: 'advanced',
    env: 'NODE_OPTIONS',
    placeholder: '--max-old-space-size=4096',
    description: '通过 NODE_OPTIONS 传递，例如限制 Node 堆内存。'
  },
  {
    id: 'extraArgs',
    label: '额外 Web 参数',
    type: 'text',
    default: '',
    group: 'advanced',
    description: '传递给 dsh Web 应用的额外参数；不能覆盖上面已经配置的选项。'
  }
]
