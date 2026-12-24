# Kano Official Plugins

Kano 官方开源插件合集（Monorepo），全部基于公开的 [`@syncshio/kano-plugin-sdk`](https://www.npmjs.com/package/@syncshio/kano-plugin-sdk) 构建、样式化与测试，同时作为第三方插件开发者的参考范本。

## 包含插件

| 目录                           | 插件 ID               | 包名                                        | 类型                                   |
| ------------------------------ | --------------------- | ------------------------------------------- | -------------------------------------- |
| `packages/comfyui`             | `comfyui`             | `@syncshio/kano-plugin-comfyui`             | 应用插件 + 工作流预览 + 环境快照       |
| `packages/sd-webui`            | `sd-webui`            | `@syncshio/kano-plugin-sd-webui`            | 应用插件 + 共享模型目录提供方          |
| `packages/output-gallery`      | `output-gallery`      | `@syncshio/kano-plugin-output-gallery`      | 全局页面 + 应用标签页 + 跨插件服务     |
| `packages/llamacpp`            | `llamacpp`            | `@syncshio/kano-plugin-llamacpp`            | 应用插件 + 流式对话 + 推理端点服务     |
| `packages/dsh`                 | `dsh`                 | `@syncshio/kano-plugin-dsh`                 | Node 应用插件 + 推理端点消费方         |
| `packages/civitai`             | `civitai`             | `@syncshio/kano-plugin-civitai`             | 模型市场数据源                         |
| `packages/huggingface`         | `huggingface`         | `@syncshio/kano-plugin-huggingface`         | 模型市场数据源（含镜像）               |
| `packages/system-monitor`      | `system-monitor`      | `@syncshio/kano-plugin-system-monitor`      | 顶栏状态槽位挂件                       |
| `packages/minecraft`           | `minecraft`           | `@syncshio/kano-plugin-minecraft`           | 自定义命令应用启动器                   |
| `packages/python-accelerators` | `python-accelerators` | `@syncshio/kano-plugin-python-accelerators` | Python 加速向导 + 跨插件服务           |
| `packages/recipe-studio`       | `recipe-studio`       | `@syncshio/kano-plugin-recipe-studio`       | 整合包制作工坊 + 跨插件服务            |
| `packages/git-mirror`          | `git-mirror`          | `@syncshio/kano-plugin-git-mirror`          | 传输层 Git 镜像加速（`insteadOf`）服务 |

## 本地开发与热更新

1. 安装依赖：
   ```bash
   npm install
   ```
2. 打开已安装的 Kano 客户端，进入 **设置 → 桌面客户端** 开启 **插件开发者模式**。
3. 进入任意插件目录启动本地热更新服务：
   ```bash
   cd packages/system-monitor
   npx kano-plugin dev
   ```
   `kano-plugin dev` 会自动连接运行中的 Kano 客户端并接管同名预装插件（`开发接管中`），修改 `.vue` / `.css` 即刻热更新，结束进程后自动恢复原预装版本。

## 构建、校验与测试

```bash
npm run check      # 校验全部插件 plugin.json 与 package.json
npm run build      # 构建全部官方插件至各自 dist/
npm run typecheck  # TypeScript + Vue SFC 类型检查
npm test           # 运行全部插件单元测试（基于 @syncshio/kano-plugin-sdk/testing）
```
