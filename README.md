# Cerise Music

Cerise Music 是一款注重播放体验、界面设计与性能表现的现代桌面音乐播放器。

前端基于 Electron、React 19 和 TypeScript 7 构建，底层音频引擎与核心能力采用 C++23 编写。

将逐步接入音频播放引擎、本地媒体库、多平台在线音乐与个性化推荐/AutoMix。

## 环境要求

- **Node.js**：`>= 26.13.0`（见 `.node-version`）
- **pnpm**：`12.x`（见 `package.json`）
- **Windows C++ 工具链**：Visual Studio 2022（需安装“使用 C++ 的桌面开发”工作负载，包含 MSVC、Windows SDK、CMake、Ninja 和 C++ AddressSanitizer）
- **代码检查工具**：clang-format 22 与 clang-tidy 22（Visual Studio 已自带；CI 中统一通过 uv 隔离管理）
- **Python / 命令行工具**：统一使用 [uv](https://docs.astral.sh/uv/) 管理

构建脚本会自动通过 `vswhere` 定位 Visual Studio 并加载 x64 开发环境，无需手动将 MSVC 或 Ninja 添加到全局 PATH。也可以通过 `CMAKE_EXECUTABLE` 或 `CLANG_FORMAT` 环境变量自定义工具路径。

## 快速起步

```powershell
# 安装依赖（会自动下载 Electron 并配置本地 Git hooks）
pnpm install

# 启动开发服务器与桌面窗口
pnpm native:build release
pnpm dev
```

### 常用命令

| 类别                 | 命令                        | 说明                                         |
| :------------------- | :-------------------------- | :------------------------------------------- |
| **开发与运行**       | `pnpm dev`                  | 启动开发服务器并运行桌面应用                 |
|                      | `pnpm start`                | 预览并运行已构建的产物                       |
| **代码检查与格式化** | `pnpm check`                | 统一运行格式化、TS 类型与 C++ 静态检查       |
|                      | `pnpm lint`                 | 运行 Oxlint 静态分析与类型检查               |
|                      | `pnpm lint:fix`             | 自动修复 Oxlint 规则问题                     |
|                      | `pnpm format`               | 运行 Oxfmt 与 clang-format 格式化代码        |
| **C++ 原生模块**     | `pnpm native:configure`     | 生成 C++ Debug 构建配置                      |
|                      | `pnpm native:build`         | 构建 C++ Debug 目标（首次会自动配置）        |
|                      | `pnpm native:build release` | 构建 C++ Release 目标                        |
|                      | `pnpm native:lint`          | 执行 clang-tidy 静态代码分析                 |
|                      | `pnpm native:test`          | 验证已构建原生探针的协议与错误退出           |
|                      | `pnpm native:asan`          | 构建启用 AddressSanitizer 的内存安全检测版本 |
| **应用打包**         | `pnpm build`                | 编译 TypeScript 与打包 Electron 各入口       |
|                      | `pnpm package:dir`          | 生成免安装的可执行程序目录                   |
|                      | `pnpm package:win`          | 构建 Windows x64 NSIS 安装包                 |

## 项目结构

```text
src/
  main/             # Electron 主进程与窗口生命周期管理
  preload/          # 隔离的预加载桥接层（仅暴露具名桌面 API）
  renderer/         # React 界面与交互逻辑
  shared/           # 跨进程数据契约与共享类型定义
native/             # C++23 原生核心与音频引擎（CMake 工程）
scripts/            # 工程与自动化构建脚本
.github/            # GitHub Actions CI 工作流
```

### 架构原则

- **进程沙箱与隔离**：渲染进程强制开启 `sandbox` 与 `contextIsolation`，禁止直接访问 Node.js API；跨进程通信仅通过 `preload` 暴露具名、受限且强类型的接口。
- **严格类型与模块规范**：TypeScript 按运行环境（Node/Electron vs 浏览器）分别配置。全工程禁止相对路径（如 `../`）跨层导入，统一使用 `@/`、`@main/`、`@preload/` 和 `@shared/` 别名。
- **原生安全与性能**：C++ 原生模块使用 Modern C++23，静态分析接入 clang-tidy，内存安全配置 AddressSanitizer（ASan）。详细规范请阅读 [native/SAFETY.md](native/SAFETY.md)。

## 开发规范与协议

- 当前界面使用示例数据，真实音频播放尚未迁移。
- 详细开发规范与架构说明见 [CONTRIBUTING.md](CONTRIBUTING.md)。
- 本项目采用 [GPL-3.0-only](LICENSE) 许可证。
