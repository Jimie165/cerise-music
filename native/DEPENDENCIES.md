# Native dependencies

| Dependency                                                     | Version | License               |
| -------------------------------------------------------------- | ------- | --------------------- |
| [SQLite](https://sqlite.org/copyright.html)                    | 3.55.0  | Public domain         |
| [nlohmann/json](https://github.com/nlohmann/json/tree/v3.12.0) | 3.12.0  | MIT (full text below) |
| [miniaudio](https://github.com/mackron/miniaudio/tree/0.11.26) | 0.11.26 | MIT-0 / public domain |

`pnpm native:deps` downloads these sources to `build/deps` and verifies their SHA-256 hashes.

## FFmpeg

Playback and metadata reading use the FFmpeg 9.1 shared libraries (avformat, avcodec, avutil and swresample); embedded and custom artwork is processed with the Windows Imaging Component. On macOS, `pnpm native:deps` builds them from the official FFmpeg 9.1 source with the Rubber Band 4.0.0 library (GPL-2.0-or-later) built in, for the Mac's own architecture, and artwork goes through Image I/O. AutoMix analysis is not available there. The rest of this section describes Windows. `pnpm native:deps` verifies and extracts the Windows x64 shared build. The build copies the four runtime DLLs beside cerise-core.exe, and the installer ships them with the FFmpeg license. The native tests generate fixtures with the `ffmpeg.exe` from the same build (override the directory with `CERISE_MEDIA_TEST_DIR`). When distributing a GPL build of FFmpeg, make sure its corresponding source code is available to users. [Shared build](https://github.com/GyanD/codexffmpeg/releases/tag/9.1) · [Corresponding FFmpeg source](https://github.com/FFmpeg/FFmpeg/commit/74e4393595)

## AutoMix runtime and model resources

AutoMix runs Beat This! and UVR-MDX vocal activity inference in the separate `cerise-analyze.exe` process, using the DirectML build of [ONNX Runtime 1.24.4](https://www.nuget.org/packages/Microsoft.ML.OnnxRuntime.DirectML/1.24.4) (MIT) with [DirectML 1.15.4](https://www.nuget.org/packages/Microsoft.AI.DirectML/1.15.4) (Microsoft Software License Terms, which permit redistribution in Windows applications). Inference runs on the high-performance GPU and falls back to the CPU execution provider in the same runtime when no usable Direct3D 12 adapter is available. Both license and third-party notice files are shipped alongside the native runtime. Playback uses the existing pinned FFmpeg build's `avfilter` Rubber Band filter for continuous pitch-preserving tempo control; the installer also ships `avfilter` and `swscale` and the FFmpeg license.

Model exports are pinned by SHA-256 in `scripts/native-deps.ts` and verified again before inference. The [Beat This! ONNX export](https://huggingface.co/musetric/beat-this-onnx/tree/25308706dda545c0d5950065bb0604ad71bcf1f5) (including its mel filterbank) and [UVR-MDX-NET-Voc_FT export](https://huggingface.co/Blane187/all_public_uvr_models/tree/fddec39677560e41e3194f24a9e4c4cd32ef0e83) declare MIT licenses in their repository cards. These are third-party exports, not official upstream ONNX releases. The C++ preprocessing was compared with a Python research baseline; that does not establish parity with the official training implementation or calibrated prediction confidence. `scripts/native-deps.ts` converts both networks to float16 weights with `scripts/automix-fp16.py` (float32 inputs and outputs) and pins the converted files.

## nlohmann/json license text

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
