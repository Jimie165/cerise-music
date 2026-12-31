[中文](README.md) | **English**

<div align="center">
  <img src="resources/icon.png" alt="Cerise Music" width="108" />

# Cerise Music

A desktop music player built around playback experience and interface design

[Screenshots](#screenshots) · [Features](#features) · [Development](#development) · [Acknowledgements](#acknowledgements)

</div>

Cerise Music brings your local music and several online platforms together in one desktop interface, with word-by-word lyrics, a Now Playing view that moves with the music, and on-device AutoMix.

The interface is built with Electron, React and TypeScript. Audio decoding, playback and library indexing run in `cerise-core`, a separate C++23 process.

## Screenshots

### Now Playing

<img src="docs/screenshots/now-playing.png" alt="Now Playing: artwork, animated background and word-by-word lyrics" width="100%" />

<p><strong>Playing Next</strong></p>
<img src="docs/screenshots/now-playing-queue.png" alt="The queue panel in Now Playing" width="100%" />

### Library and Online Music

<table>
  <tr>
    <th width="50%">Home</th>
    <th width="50%">Library</th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/home.png" alt="Home" width="100%" /></td>
    <td><img src="docs/screenshots/library.png" alt="Library" width="100%" /></td>
  </tr>
  <tr>
    <th>Online Music</th>
    <th>Playlist</th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/online-search.png" alt="Online music search" width="100%" /></td>
    <td><img src="docs/screenshots/playlist.png" alt="Playlist details" width="100%" /></td>
  </tr>
</table>

### Narrow Window Layout

<table>
  <tr>
    <th width="50%">Home</th>
    <th width="50%">Now Playing</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/home-narrow.png" alt="Home in a narrow window" width="280" /></td>
    <td align="center"><img src="docs/screenshots/now-playing-narrow.png" alt="Now Playing in a narrow window" width="280" /></td>
  </tr>
</table>

## Features

### Now Playing and Word-by-Word Lyrics

- **Animated Now Playing**: the background is generated from the album artwork in real time and pulses with the bass; animated artwork is supported. Lyrics and the queue can be shown or hidden independently, and narrow windows switch to a single-column layout.
- **Word-by-word lyrics**: TTML and LRC, with translations, romanization, duets and background vocals. The rising animation can run per character or per word group.
- **Lyric matching**: lyrics are fetched and cached automatically during playback from AMLL TTML DB, QQ Music, Kugou Music, NetEase Cloud Music and LRCLIB, with configurable source priority and manual search.

### Audio Engine and AutoMix

- **Broad format support**: decoding via FFmpeg for MP3, FLAC, WAV, OGG, Opus, M4A/AAC, ALAC, AIFF, WMA, APE, AC-3, E-AC-3 and Dolby Atmos, with Sound Check.
- **AutoMix**: beats and vocals are analyzed on your device to pick transition points and match tempo, in Conservative, Standard and Aggressive styles. A plain crossfade is also available.

### Library and Online Music

- **Local library**: scans chosen folders and indexes them for browsing by song, album and artist, with built-in tag, artwork and lyric editing.
- **Multiple online platforms**: after signing in, search, play and browse playlists and recommendations from NetEase Cloud Music, QQ Music and Kugou Music. If a track fails to play, the same version is played from another platform.
- **Mixed playlists**: create, edit and reorder by dragging; a playlist can hold local and online songs together.

### Recommendations, Stats and System Integration

- **Local history and recommendations**: listening history stays on your device and powers personal recommendations, stations and listening stats. It can be exported, cleared or turned off.
- **Desktop integration**: Windows System Media Transport Controls (SMTC), media keys and the system media overlay.

<details>
<summary><strong>Keyboard shortcuts</strong></summary>

<br />

| Keys                       | Action                   |
| :------------------------- | :----------------------- |
| `Space`                    | Play / Pause             |
| `Ctrl` + `←` / `→`         | Previous / Next          |
| `Ctrl` + `Alt` + `←` / `→` | Rewind / Fast forward    |
| `Ctrl` + `↑` / `↓`         | Volume                   |
| `Ctrl` + `F`               | Search                   |
| `Ctrl` + `,`               | Settings                 |
| `Alt` + `←`                | Back                     |
| `Ctrl` + `Shift` + `F`     | Open / Close Now Playing |
| `Ctrl` + `Shift` + `U`     | Show / Hide Playing Next |
| `Ctrl` + `Shift` + `L`     | Show / Hide Lyrics       |
| `F11`                      | Full-screen Now Playing  |

</details>

## Development

### Requirements

- Node.js and pnpm (versions in `.node-version` and `package.json`)
- [uv](https://docs.astral.sh/uv/) (used on the first build to convert the AutoMix models)
- Visual Studio or Visual Studio Build Tools with the "Desktop development with C++" workload (x64 MSVC, Windows SDK, CMake and Ninja). Formatting and static analysis also need clang-format and clang-tidy, either the LLVM tools bundled with Visual Studio or a standalone install on `PATH`.

### Getting Started

```powershell
pnpm install
pnpm dev
```

`pnpm dev` builds `cerise-core` before launching the app and rebuilds it when sources under `native/` change. The first build downloads FFmpeg, SQLite, ONNX Runtime and the AutoMix models into `build/deps` (see [native/DEPENDENCIES.md](native/DEPENDENCIES.md)). The build scripts locate the Visual Studio toolchain with `vswhere` and refresh the CMake cache when the compiler path changes.

### Common Commands

| Command                             | Description                                                    |
| :---------------------------------- | :------------------------------------------------------------- |
| `pnpm check`                        | Format check, Oxlint (with type checking) and clang-tidy       |
| `pnpm format`                       | Format code with Oxfmt and clang-format                        |
| `pnpm native:build [release\|asan]` | Build the C++ core alone; Debug by default                     |
| `pnpm local:test`, `playback:test`  | Local core and playback tests; see `package.json` for the rest |
| `pnpm package:win`                  | Build the Windows x64 installer into `dist/`                   |

### Project Structure

```text
src/main/       Electron main process (online platform requests, AutoMix planning)
src/preload/    Named desktop APIs exposed to the renderer
src/renderer/   React interface
src/shared/     Types shared across processes
native/         cerise-core: decoding, playback and library (C++23, CMake)
scripts/        Build scripts and tests
```

The renderer runs with `sandbox` and `contextIsolation` enabled and talks to the main process only through the named APIs exposed by the preload script. See [CONTRIBUTING.md](CONTRIBUTING.md) for coding and commit conventions, and [native/SAFETY.md](native/SAFETY.md) for the C++ code.

## Acknowledgements

Cerise Music is made possible by these open-source projects and services:

| Category         | Project                                                                                                                                                                                                                          | Used for                                                                             |
| :--------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------- |
| API reference    | [NeteaseCloudMusicApiEnhanced](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced) (MIT), [KuGouMusicApi](https://github.com/MakcRe/KuGouMusicApi) (MIT), [QQMusicApi](https://github.com/L-1124/QQMusicApi) (GPL-3.0) | NetEase Cloud Music, Kugou Music and QQ Music API reference                          |
| Lyric processing | [Lyricify Lyrics Helper](https://github.com/WXRIW/Lyricify-Lyrics-Helper) (Apache-2.0), [OpenCC](https://github.com/BYVoid/OpenCC) (Apache-2.0)                                                                                  | QRC lyric decryption; Traditional/Simplified and Japanese glyph mapping for matching |
| Lyric services   | [AMLL TTML DB](https://github.com/amll-dev/amll-ttml-db), [LRCLIB](https://lrclib.net)                                                                                                                                           | Word-by-word and open lyric databases (thanks to all contributors)                   |
| Design reference | [AndroidLiquidGlass](https://github.com/Kyant0/AndroidLiquidGlass)                                                                                                                                                               | Liquid glass effect and switch/slider interaction animations                         |

Exact versions and licenses of the native dependencies and inference models are listed in [native/DEPENDENCIES.md](native/DEPENDENCIES.md); other dependencies are in [package.json](package.json).

## Disclaimer

This project is not affiliated with NetEase Cloud Music, QQ Music, Kugou Music or any other content platform. Copyright in online streams, lyrics, album artwork and other third-party content accessed through the app belongs to the respective rights holders.

Use the online features only for lawful personal listening, study and exchange. Users are solely responsible for any copyright disputes or other liability arising from distributing, modifying or redistributing online resources. Please respect copyright and support artists through official platforms whenever you can.

## License

Released under the [GPL-3.0-only](LICENSE) license.
