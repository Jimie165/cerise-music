**中文** | [English](README.en.md)

<div align="center">
  <img src="resources/icon.png" alt="Cerise Music" width="108" />

# Cerise Music

注重播放体验与界面设计的桌面音乐播放器

[界面展示](#界面展示) · [主要特性](#主要特性) · [开发指南](#开发指南) · [致谢](#致谢)

</div>

Cerise Music 将本地音乐与多个在线平台整合于同一桌面界面，提供逐字歌词、随音乐律动的播放页以及本机智能混音。

界面基于 Electron、React 与 TypeScript 构建，音频解码、播放与资料库索引由独立的 C++23 进程 `cerise-core` 负责。

## 界面展示

### 播放页

<img src="docs/screenshots/now-playing.png" alt="播放页：封面、动态背景与逐字歌词" width="100%" />

<p><strong>播放队列</strong></p>
<img src="docs/screenshots/now-playing-queue.png" alt="播放页中的播放队列面板" width="100%" />

### 资料库与在线音乐

<table>
  <tr>
    <th width="50%">首页</th>
    <th width="50%">资料库</th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/home.png" alt="首页" width="100%" /></td>
    <td><img src="docs/screenshots/library.png" alt="资料库" width="100%" /></td>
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

## 主要特性

### 播放页与逐字歌词

- **动态播放页**：背景由专辑封面实时生成并随低频律动，支持动态封面；歌词与播放队列可独立开关，窄窗口下自动切换为单栏布局。
- **逐字歌词**：支持 TTML 与 LRC，呈现翻译、音译、对唱与和声，上浮动画可选逐字符或逐词组。
- **歌词匹配**：播放时自动拉取并缓存歌词，来源覆盖 AMLL TTML DB、QQ 音乐、酷狗音乐、网易云音乐与 LRCLIB，支持自定义优先级与手动搜索。

### 音频引擎与智能混音

- **多格式解码**：基于 FFmpeg，支持 MP3、FLAC、WAV、OGG、Opus、M4A/AAC、ALAC、AIFF、WMA、APE、AC-3、E-AC-3 及杜比全景声，支持音量平衡。
- **智能混音（AutoMix）**：在本机分析节拍与人声，自动选择衔接点并对齐速度，提供保守、标准、激进三种风格；亦可切换为交叉渐入渐出。

### 资料库与在线音乐

- **本地资料库**：扫描指定目录并建立索引，按歌曲、专辑、艺人浏览，内置标签、封面与歌词编辑。
- **多平台在线音乐**：登录后可搜索、播放并浏览网易云音乐、QQ 音乐、酷狗音乐的歌单与推荐；播放失败时自动切换至其他平台的同版本音源。
- **混合播放列表**：支持创建、编辑与拖拽排序，可同时收录本地与在线歌曲。

### 推荐、统计与系统集成

- **本地历史与推荐**：收听记录仅保存在本机，用于生成个性化推荐、电台与收听统计，支持导出、清除或关闭记录。
- **桌面集成**：接入 Windows 系统媒体控件（SMTC），支持媒体键与系统浮层控制。

<details>
<summary><strong>快捷键</strong></summary>

<br />

| 按键                       | 操作                |
| :------------------------- | :------------------ |
| `Space`                    | 播放 / 暂停         |
| `Ctrl` + `←` / `→`         | 上一首 / 下一首     |
| `Ctrl` + `Alt` + `←` / `→` | 快退 / 快进         |
| `Ctrl` + `↑` / `↓`         | 调节音量            |
| `Ctrl` + `F`               | 搜索                |
| `Ctrl` + `,`               | 设置                |
| `Alt` + `←`                | 返回                |
| `Ctrl` + `Shift` + `F`     | 打开 / 关闭播放页   |
| `Ctrl` + `Shift` + `U`     | 显示 / 隐藏播放队列 |
| `Ctrl` + `Shift` + `L`     | 显示 / 隐藏歌词     |
| `F11`                      | 播放页全屏          |

</details>

## 开发指南

### 环境要求

- Node.js 与 pnpm（版本要求见 `.node-version` 与 `package.json`）
- [uv](https://docs.astral.sh/uv/)（首次构建时用于转换智能混音模型）
- Visual Studio 或 Visual Studio Build Tools，安装“使用 C++ 的桌面开发”工作负载（含 x64 MSVC、Windows SDK、CMake 与 Ninja）；格式化和静态分析另需 clang-format 与 clang-tidy（可使用 VS 自带的 LLVM 工具或 `PATH` 中的独立安装）

在 macOS 14 及以上构建时（实验性，尚未发布）：安装 Xcode 26 或更新版本，以及 Homebrew 的 `cmake ninja pkgconf nasm`，首次构建会从源码编译 FFmpeg。智能混音、空间音频与自动更新暂不可用；运行测试另需 Homebrew 的 `ffmpeg-full`，并将 `CERISE_MEDIA_TEST_DIR` 设为其 `bin` 目录。打包使用 `pnpm package:mac`，产物未经公证。

### 快速开始

```powershell
pnpm install
pnpm dev
```

`pnpm dev` 会先构建 `cerise-core` 再启动应用，并在 `native/` 源码变更时自动重新构建。首次构建会将 FFmpeg、SQLite、ONNX Runtime 与智能混音模型下载至 `build/deps`（清单见 [native/DEPENDENCIES.md](native/DEPENDENCIES.md)）。构建脚本通过 `vswhere` 自动定位 Visual Studio 工具链，编译器路径变更时会自动刷新 CMake 缓存。

### 常用命令

| 命令                                | 说明                                          |
| :---------------------------------- | :-------------------------------------------- |
| `pnpm check`                        | 格式检查、Oxlint（含类型检查）与 clang-tidy   |
| `pnpm format`                       | 使用 Oxfmt 与 clang-format 格式化代码         |
| `pnpm native:build [release\|asan]` | 单独构建 C++ 核心，默认为 Debug               |
| `pnpm test`、`dom:test`             | 逻辑测试与界面测试，其余测试见 `package.json` |
| `pnpm package:win`                  | 构建 Windows x64 安装包，输出至 `dist/`       |

### 项目结构

```text
src/main/       Electron 主进程（在线平台请求、智能混音规划）
src/preload/    向渲染进程暴露的具名桌面 API
src/renderer/   React 界面
src/shared/     跨进程共享的类型定义
native/         cerise-core：解码、播放与资料库（C++23，CMake）
scripts/        构建脚本与测试
```

渲染进程启用 `sandbox` 与 `contextIsolation`，仅通过 preload 暴露的具名接口与主进程通信。代码规范与提交约定见 [CONTRIBUTING.md](CONTRIBUTING.md)，C++ 部分另见 [native/SAFETY.md](native/SAFETY.md)。

## 致谢

Cerise Music 的实现离不开以下开源项目与服务：

| 类别     | 项目                                                                                                                                                                                                                                | 用途                                     |
| :------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------- |
| 接口参考 | [NeteaseCloudMusicApiEnhanced](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced)（MIT）、[KuGouMusicApi](https://github.com/MakcRe/KuGouMusicApi)（MIT）、[QQMusicApi](https://github.com/L-1124/QQMusicApi)（GPL-3.0） | 网易云音乐、酷狗音乐、QQ 音乐接口参考    |
| 歌词处理 | [Lyricify Lyrics Helper](https://github.com/WXRIW/Lyricify-Lyrics-Helper)（Apache-2.0）、[OpenCC](https://github.com/BYVoid/OpenCC)（Apache-2.0）                                                                                   | QRC 歌词解密、匹配时的繁简与日文字形对照 |
| 歌词服务 | [AMLL TTML DB](https://github.com/amll-dev/amll-ttml-db)、[LRCLIB](https://lrclib.net)                                                                                                                                              | 逐字歌词库与开放歌词库（感谢所有贡献者） |
| 设计参考 | [AndroidLiquidGlass](https://github.com/Kyant0/AndroidLiquidGlass)                                                                                                                                                                  | 液态玻璃效果及开关、滑块交互动画         |

原生依赖与推理模型的精确版本和许可证见 [native/DEPENDENCIES.md](native/DEPENDENCIES.md)，其余依赖见 [package.json](package.json)。

## 声明

本项目与网易云音乐、QQ 音乐、酷狗音乐及其他内容平台无关。应用中涉及的在线音乐流媒体、歌词、专辑封面及其他第三方内容，其版权均归对应权利人所有。

请仅将本项目的在线功能用于个人合法收听与学习交流；因对在线资源的传播、加工或再分发而引发的版权纠纷及其他责任，均由使用者自行承担。请尊重数字版权，并在条件允许时通过官方平台支持正版音乐。

## 许可证

本项目基于 [GPL-3.0-only](LICENSE) 许可证发布。
