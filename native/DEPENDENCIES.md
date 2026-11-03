# Local audio dependencies

- SQLite 3.50.4, public domain: https://sqlite.org/copyright.html
- nlohmann/json 3.12.0, MIT: https://github.com/nlohmann/json/tree/v3.12.0
- miniaudio 0.11.23, MIT-0 / public domain: https://github.com/mackron/miniaudio/tree/0.11.23

`pnpm native:deps` downloads source dependencies to ignored `build/deps`, verifies pinned SHA-256 values and generates the miniaudio implementation translation unit. Source headers carry their original licenses. Third-party targets are compiled separately from Cerise's warning policy.

FFmpeg and ffprobe are external media tools; their binaries are not committed. Supply a matching Windows x64 pair using `pnpm native:deps --media-dir <directory>`. Both standard executable names and the legacy Simple Player sidecar names are accepted. The preparation command records the supplied FFmpeg build configuration and license in `build/runtime`; these records accompany packaged tools. FFmpeg source/build information is provided by the distributor identified in that build configuration; retain the matching source and license material when distributing a release. The build used for local validation was the existing Simple Player FFmpeg 9.0.1 GPLv3 build from gyan.dev, not a newly downloaded executable.

This core invokes only local file/pipe protocols for decode and metadata. No video library, video playback surface, transcoding settings or online music protocols are exposed.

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
