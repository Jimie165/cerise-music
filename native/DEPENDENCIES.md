# Native dependencies

| Dependency                                                     | Version | License               |
| -------------------------------------------------------------- | ------- | --------------------- |
| [SQLite](https://sqlite.org/copyright.html)                    | 3.50.4  | Public domain         |
| [nlohmann/json](https://github.com/nlohmann/json/tree/v3.12.0) | 3.12.0  | MIT (full text below) |
| [miniaudio](https://github.com/mackron/miniaudio/tree/0.11.23) | 0.11.23 | MIT-0 / public domain |

`pnpm native:deps` downloads these sources to `build/deps` and verifies their SHA-256 hashes.

## FFmpeg

Playback uses the FFmpeg 9.0.1 shared libraries (avformat, avcodec, avutil and swresample). `pnpm native:deps` verifies and extracts the Windows x64 SDK. The build copies the four runtime DLLs beside cerise-core.exe. [Shared build](https://github.com/GyanD/codexffmpeg/releases/tag/9.0.1) · [Corresponding FFmpeg source](https://github.com/FFmpeg/FFmpeg/commit/bf1b838f2a)

Metadata, library operations and test fixtures also use the FFmpeg command-line tools. Provide a Windows x64 `ffmpeg.exe` and `ffprobe.exe` pair, then run:

```bash
pnpm native:deps --media-dir <directory>
```

The script copies them to `build/runtime` and writes `BUILD.txt` (build configuration) and `LICENSE.txt`, both of which ship with the installer. When distributing a GPL build of FFmpeg, make sure its corresponding source code is available to users.

## nlohmann/json license

Copyright (c) 2013-2025 Niels Lohmann <https://nlohmann.me>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
