# 开发指南

## 1. 提交规范

Commit 消息建议遵循 Conventional Commits 格式，简明记录每次改动的目的（支持中文）：

格式：`<type>(<scope>): <subject>`

常用前缀：

- `feat`: 新功能（如 `feat(player): 添加播放列表`）
- `fix`: 缺陷修复（如 `fix(audio): 修复切换曲目时的爆音问题`）
- `refactor`: 重构（如 `refactor(renderer): 优化播放控制栏组件`）
- `chore`: 构建配置、依赖更新或工具链维护（如 `chore: 升级依赖版本`）

## 2. 路径别名与模块规范

全项目统一禁止使用相对路径（如 `../` 或 `./foo`）跨目录引用，必须使用预设别名：

| 别名        | 映射路径            | 说明                             |
| :---------- | :------------------ | :------------------------------- |
| `@/`        | `src/renderer/src/` | 渲染进程（UI 组件、样式、页面）  |
| `@main/`    | `src/main/`         | 主进程（窗口管理、应用生命周期） |
| `@preload/` | `src/preload/`      | 预加载脚本（IPC 桥接层）         |
| `@shared/`  | `src/shared/`       | 跨进程公共类型与通信契约         |

> **提示**：在主进程（`src/main`）与预加载层（`src/preload`）中，遵循 NodeNext 规范，模块导入需保留 `.js` 扩展名。

## 3. 架构分层职责

- **`src/main`（主进程）**：管理原生窗口、系统托盘、全局快捷键及应用生命周期。
- **`src/preload`（预加载层）**：主进程与渲染进程间的安全隔离带，仅通过 `contextBridge` 暴露具名、受限且强类型的桌面 API，禁止直接暴露 Node.js 原生模块或通用 IPC。
- **`src/renderer`（渲染进程）**：负责 UI 与播放交互，运行于标准浏览器沙箱环境，不直接访问 Node.js。
- **`src/shared`（共享层）**：存放跨进程通信的数据结构、枚举和类型契约，保持环境无关（不依赖 Node.js 或 DOM API）。
- **`native/`（C++ 原生模块）**：负责底层音频解码、高性能音频流处理及本地媒体库分析，开发时请遵循 [native/SAFETY.md](native/SAFETY.md)。

## 4. 代码风格与工具链

- **格式化**：前端及配置文件使用 **Oxfmt**（2 空格、单引号、分号），C++ 使用 **clang-format 23**（4 空格、100 列）。
- **静态分析**：使用 **Oxlint** 进行 TS 类型感知与代码检查。
- **Python 工具**：统一使用 [uv](https://docs.astral.sh/uv/)（如 `uv run`、`uv tool run`），避免污染全局 Python 环境。

Git Hooks 保持轻量：

- `pre-commit`：仅格式化暂存文件；对暂存的 TS/JS 执行 Oxlint 快速规则检查，不加载类型信息；C++ 仅运行 clang-format。
- `commit-msg`：检查 Conventional Commits 提交格式。
- 不设置 `pre-push`，提交和推送时不自动运行全量类型检查、clang-tidy、构建或 ASan。

完整检查通过 `pnpm check` 主动执行，提交 PR 后 CI 也会运行（见第 6 节）。快速规则继承主 Oxlint 配置，类型错误和类型感知规则由完整检查负责。

## 5. 本地常用命令

```powershell
# 代码检查与格式化
pnpm format       # 自动格式化前端与 C++ 代码
pnpm check        # 运行格式检查、TS 类型感知检查与 C++ clang-tidy

# 测试
pnpm test         # 逻辑测试，不需要构建原生模块
pnpm dom:test     # 在 Electron 中运行的界面测试，耗时数分钟

# 应用构建
pnpm build        # 构建 Electron 主进程、preload 与前端产物

# 原生 C++ 模块（涉及 native 修改时）
pnpm native:build # 构建 Debug 原生模块
pnpm native:asan  # 构建启用了 AddressSanitizer 的版本进行内存安全自测
```

## 6. 提交 PR 与测试

提交前请运行 `pnpm format`、`pnpm lint` 和 `pnpm test`，改动界面时再运行 `pnpm dom:test`。

| CI 任务          | 触发条件                         | 内容                                   |
| :--------------- | :------------------------------- | :------------------------------------- |
| `CI / check`     | 每个 PR，以及推送到 `main`       | 格式、Oxlint（含类型检查）、逻辑测试   |
| `CI / dom`       | 每个 PR，或手动运行              | 界面测试                               |
| `Native / build` | 改动 `native/` 或其构建脚本的 PR | clang-tidy、Release 构建、PCM 管线测试 |
| `CI / package`   | 在 Actions 页面手动运行          | Debug 与 ASan 构建、打包应用           |

`pnpm local:test` 和 `pnpm automix:test` 需要构建好的原生核心和可用的音频输出设备，CI 不运行。改动播放核心时，请先执行 `pnpm native:build release`，再在本地运行它们。

编写测试时：

- 测试用户能感受到的行为和必须成立的规则，不绑定内部实现。例如验证混音不切断人声，而不是验证它从第 48 秒开始。
- 精确数值只用于规则本身就是该数值的情况，或少数有代表性的例子。
- 测试失败时，先判断行为是否有意改变：是则更新测试，否则修复代码。

## 7. 发布新版本

应用从 GitHub Release 检查和下载更新。

1. 运行 `pnpm bump patch`（或 `minor`、`major`、具体版本号）更新版本号，提交并推送。
2. 在 GitHub 的 Actions 页面运行 Release 工作流，它会打包 Windows 安装包并创建草稿 Release。
3. 检查草稿并编辑更新说明，然后公开。公开后应用才能检查到新版本。

草稿中的安装包、`.exe.blockmap` 和 `latest.yml` 都用于应用内更新，不要改名或删除；旧 Release 中的 `.blockmap` 也要保留，差量下载需要用它与新版本比对。
