# Kano 官方插件仓库开发约定

- 本仓库所有插件仅依赖公开的 `@syncshio/kano-plugin-sdk`（及其子路径 `/host`、`/vite`、`/tailwind`、`/testing`），严禁引用 Kano 客户端闭源内部模块或私有 DOM 结构。
- `package.json` 不得声明运行时 `dependencies` 或 `optionalDependencies`；`peerDependencies` 仅可声明 `vue`。需要随插件分发的纯前端库放入 `devDependencies` 由 Vite 打包进 `dist/`。
- UI 优先复用 `@syncshio/kano-plugin-sdk/host` 共享组件与 `@syncshio/kano-plugin-sdk/tailwind` 主题预设（`var(--kano-*)` token），保持三层视觉权重与深浅色主题自适应。
- 修改插件版本时同步更新插件目录下的 `package.json` 与 `plugin.json`。
- 提交前执行 `npm run check`、`npm run typecheck`、`npm test` 并使用 Prettier 格式化修改文件。
