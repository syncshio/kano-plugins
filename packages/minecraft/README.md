# Minecraft 26.1 试玩

Kano 直接用 Java 25 启动原版 Minecraft 26.1 图形客户端，进入游戏自带的试玩模式。[Minecraft 26.1 发行说明](https://www.minecraft.net/en-us/article/minecraft-java-edition-26-1)

1. 在有图形桌面的执行机上准备 Java 25 和一份完整的原版 26.1 客户端。可以使用已有的游戏安装，或先用 Minecraft 官方启动器运行一次 26.1，下载客户端、依赖库和资源。
2. 在 Kano 选择「安装新应用 → 从本地目录导入」，选中包含 `versions/26.1/26.1.json`、`libraries` 和 `assets` 的游戏根目录。Windows 官方安装通常位于 `%APPDATA%\.minecraft`。
3. 在配置步骤选择 Java 25 的 `bin/java.exe`（Windows）或 `bin/java`（Linux、macOS）。添加应用后点击「启动」，即可从游戏主菜单进入试玩世界。存档和游戏设置位于所选目录的 `.kano/minecraft-demo/`。

插件包 `@syncshio/kano-plugin-minecraft` 通过 SDK 的 `binary` 入口提交 Java 可执行文件（申请 `fs.readTextFile` 与 `fs.exists` 权限）。启动前严格校验原版清单 `id === '26.1'` 及核心文件与资源索引，按当前操作系统筛选依赖库并构建类路径，附加 `-Xmx4G`、`--sun-misc-unsafe-memory-access=allow`、`--enable-native-access=ALL-UNNAMED`（macOS 另加 `-XstartOnFirstThread`）后将客户端主类和试玩参数交给 JVM。Kano 直接跟踪游戏进程，控制台和停止按钮沿用宿主能力。
