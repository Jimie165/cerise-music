<div align="center">
  <img src="resources/icon.png" alt="Cerise Music" width="112" />

# Cerise Music

注重播放体验、界面设计的桌面音乐播放器

</div>

## 项目简介

Cerise Music 是一款桌面音乐播放器，在同一界面中管理本地音乐库与在线音乐，并提供逐字歌词和随音乐律动的播放页。

界面基于 Electron、React 和 TypeScript 构建，音频解码、播放与音乐库索引由独立的 C++23 进程 `cerise-core` 负责。

## 展示

### 播放页

<img src="docs/screenshots/now-playing.png" alt="播放页：封面、动态背景与逐字歌词" width="100%" />

<p><strong>播放队列</strong></p>
<img src="docs/screenshots/now-playing-queue.png" alt="播放页中的播放队列面板" width="100%" />

### 音乐库与在线音乐

<table>
  <tr>
    <th width="50%">首页</th>
    <th width="50%">音乐库</th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/home.png" alt="首页" width="100%" /></td>
    <td><img src="docs/screenshots/library.png" alt="音乐库" width="100%" /></td>
  </tr>
  <tr>
    <th>在线音乐</th>
    <th>播放列表</th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/online-search.png" alt="在线音乐搜索" width="100%" /></td>
    <td><img src="docs/screenshots/playlist.png" alt="播放列表详情" width="100%" /></td>
  </tr>
</table>

### 窄窗口布局

<table>
  <tr>
    <th width="50%">首页</th>
    <th width="50%">播放页</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/home-narrow.png" alt="窄窗口下的首页" width="280" /></td>
    <td align="center"><img src="docs/screenshots/now-playing-narrow.png" alt="窄窗口下的播放页" width="280" /></td>
  </tr>
</table>

## 核心能力

| 模块       | 说明                                                                                                                |
| :--------- | :------------------------------------------------------------------------------------------------------------------ |
| 逐字歌词   | 支持 TTML 与 LRC 格式，提供逐字符、逐词组两种上浮动画；无时间轴的歌词以纯文本显示。                                 |
| 播放页     | 背景由专辑封面生成，并随低频与鼓点律动；歌词与播放队列面板可分别开关，窄窗口下自动切换为单栏布局。                  |
| 音频播放   | 基于 FFmpeg 解码，支持 MP3、FLAC、WAV、OGG、Opus、M4A/AAC、ALAC、AIFF、WMA、APE；可选择输出设备，支持交叉渐入渐出。 |
| 本地音乐库 | 扫描指定文件夹并建立索引，按歌曲、专辑、艺人浏览；支持设置忽略目录，可在应用内编辑标签、封面与歌词。                |
| 在线音乐   | 登录网易云音乐、QQ 音乐、酷狗音乐，支持搜索、歌单与推荐内容；可设置默认音质，播放失败时自动切换音源。               |
| 歌词获取   | 播放时自动匹配并保存歌词，来源包括 AMLL TTML DB、QQ 音乐、酷狗音乐、网易云音乐与 LRCLIB，优先级可调，支持手动搜索。 |
| 播放列表   | 支持创建、编辑与拖拽排序，可同时收录本地与在线歌曲。                                                                |
| 收听历史   | 播放记录仅保存在本机，用于首页推荐与收听统计，支持导出、清除或关闭记录。                                            |
| 系统集成   | 接入 Windows 系统媒体控件，支持媒体键与系统浮层控制。                                                               |

在线音乐功能可在设置中整体关闭。

## 开发

### 环境要求

- Node.js 26.13 及以上（见 `.node-version`）、pnpm 12
- Visual Studio 或 Visual Studio Build Tools，安装“使用 C++ 的桌面开发”工作负载（包含 x64 MSVC、Windows SDK、CMake 和 Ninja）。格式化和静态分析需要 clang-format 22 或更新版本及 clang-tidy，可使用 Visual Studio 的 LLVM 工具或 PATH 中的独立安装。

### 构建与运行

```powershell
pnpm install
pnpm dev
```

`pnpm dev` 会先构建 `cerise-core` 再启动应用，并在 `native/` 源码变更时自动重新构建。首次构建会将 FFmpeg、SQLite 等依赖下载到 `build/deps`，依赖清单见 [native/DEPENDENCIES.md](native/DEPENDENCIES.md)。构建脚本通过 `vswhere` 查找已安装的 Visual Studio 工具，更新导致 MSVC 路径变化时会自动刷新对应的 CMake 配置缓存。

| 命令                                | 说明                                              |
| :---------------------------------- | :------------------------------------------------ |
| `pnpm check`                        | 格式检查、Oxlint（含类型检查）与 clang-tidy       |
| `pnpm format`                       | 使用 Oxfmt 与 clang-format 格式化代码             |
| `pnpm native:build [release\|asan]` | 单独构建 C++ 核心，默认为 Debug                   |
| `pnpm local:test`、`playback:test`  | 本地核心与播放逻辑测试，其余测试见 `package.json` |
| `pnpm package:win`                  | 构建 Windows x64 安装包，输出至 `dist/`           |

### 项目结构

```text
src/main/       Electron 主进程，包含在线音乐平台的请求实现
src/preload/    向渲染进程暴露的桌面 API
src/renderer/   React 界面
src/shared/     跨进程共享的类型定义
native/         cerise-core：解码、播放与音乐库（C++23，CMake）
scripts/        构建脚本与测试
```

渲染进程启用 `sandbox` 与 `contextIsolation`，仅通过 preload 暴露的具名接口与主进程通信。代码规范与提交约定见 [CONTRIBUTING.md](CONTRIBUTING.md)，C++ 部分另见 [native/SAFETY.md](native/SAFETY.md)。

## 许可证

[GPL-3.0-only](LICENSE)
