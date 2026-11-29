import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const deps = join(root, 'build/deps');
mkdirSync(join(deps, 'nlohmann'), { recursive: true });
const files = [
  [
    'https://raw.githubusercontent.com/nlohmann/json/v3.12.0/single_include/nlohmann/json.hpp',
    'nlohmann/json.hpp',
    'aaf127c04cb31c406e5b04a63f1ae89369fccde6d8fa7cdda1ed4f32dfc5de63',
  ],
  [
    'https://raw.githubusercontent.com/mackron/miniaudio/0.11.23/miniaudio.h',
    'miniaudio.h',
    '7e4f3f13c8fe66df2080ac3dd12a89193e3c2463cb7f067c798abd7331cd8ee6',
  ],
  [
    'https://github.com/GyanD/codexffmpeg/releases/download/9.0.1/ffmpeg-9.0.1-full_build-shared.7z',
    'ffmpeg-shared.7z',
    'cb4d5e8db6a3353bffdb2100d3eb4b76733457fa443215e236f57c99f9ffdca4',
  ],
  [
    'https://sqlite.org/2025/sqlite-amalgamation-3500400.zip',
    'sqlite.zip',
    '1d3049dd0f830a025a53105fc79fd2ab9431aea99e137809d064d8ee8356b032',
  ],
  [
    'https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime.directml/1.24.1/microsoft.ml.onnxruntime.directml.1.24.1.nupkg',
    'onnxruntime-directml.nupkg',
    'd5521507b32c638f1f29de42cb18f21182d40a7541398786d44e38f4a1d869f1',
  ],
  [
    'https://api.nuget.org/v3-flatcontainer/microsoft.ai.directml/1.15.4/microsoft.ai.directml.1.15.4.nupkg',
    'directml.nupkg',
    '4e7cb7ddce8cf837a7a75dc029209b520ca0101470fcdf275c1f49736a3615b9',
  ],
  [
    'https://huggingface.co/musetric/beat-this-onnx/resolve/25308706dda545c0d5950065bb0604ad71bcf1f5/beat_this.onnx',
    'automix-sources/beat_this.onnx',
    '1337dc6c21257ed6b803418efc320df42b5d8eb296ef16648ef60457cd4b9e55',
  ],
  [
    'https://huggingface.co/musetric/beat-this-onnx/resolve/25308706dda545c0d5950065bb0604ad71bcf1f5/mel-filterbank.bin',
    'automix-models/mel-filterbank.bin',
    '1ee975d96f44ccf2c3bfe37825c1c1f0b089f5703c7a12a84b1f0a3bce004533',
  ],
  [
    'https://huggingface.co/Blane187/all_public_uvr_models/resolve/fddec39677560e41e3194f24a9e4c4cd32ef0e83/UVR-MDX-NET-Voc_FT.onnx',
    'automix-sources/UVR-MDX-NET-Voc_FT.onnx',
    '534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111',
  ],
] as const;
const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
for (const [url, name, hash] of files) {
  const destination = join(deps, name);
  mkdirSync(resolve(destination, '..'), { recursive: true });
  if (existsSync(destination) && sha256(destination) === hash) continue;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== hash)
    throw new Error(`Dependency hash mismatch: ${name}`);
  writeFileSync(destination, bytes);
}
for (const [archive, directory, marker] of [
  [
    'onnxruntime-directml.nupkg',
    'onnxruntime-directml-1.24.1',
    'build/native/include/dml_provider_factory.h',
  ],
  ['directml.nupkg', 'directml-1.15.4', 'bin/x64-win/DirectML.dll'],
] as const) {
  if (existsSync(join(deps, directory, marker))) continue;
  mkdirSync(join(deps, directory), { recursive: true });
  execFileSync('tar', ['-xf', join(deps, archive), '-C', join(deps, directory)]);
}
// DirectML runs float16 weights many times faster with near-identical predictions.
for (const [name, hash] of [
  ['beat_this.onnx', 'bf9885805ce12990bdbf85ebf334eda13ee6323d19b38ea7625897c6611a03bf'],
  ['UVR-MDX-NET-Voc_FT.onnx', '1f902f374ddd851582ff116487dfc3dc7187f0e919aa71bdc8071e9daac7ec53'],
] as const) {
  const destination = join(deps, 'automix-models', name);
  if (existsSync(destination) && sha256(destination) === hash) continue;
  execFileSync(
    'uv',
    [
      'run',
      '--no-project',
      '--python=3.12',
      '--with=onnx==1.17.0',
      '--with=onnxconverter-common==1.14.0',
      '--with=numpy==1.26.4',
      'python',
      '-I',
      join(root, 'scripts/automix-fp16.py'),
      join(deps, 'automix-sources', name),
      destination,
    ],
    { windowsHide: true, stdio: 'inherit' },
  );
  if (sha256(destination) !== hash) throw new Error(`Converted model hash mismatch: ${name}`);
}
if (!existsSync(join(deps, 'ffmpeg-9.0.1-full_build-shared/lib/avformat.lib')))
  execFileSync('tar', ['-xf', join(deps, 'ffmpeg-shared.7z'), '-C', deps]);
if (!existsSync(join(deps, 'sqlite/sqlite-amalgamation-3500400/sqlite3.c'))) {
  if (process.platform !== 'win32')
    throw new Error('Local native backend currently targets Windows x64');
  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Expand-Archive -LiteralPath ${quote(join(deps, 'sqlite.zip'))} -DestinationPath ${quote(join(deps, 'sqlite'))} -Force`,
    ],
    { windowsHide: true, stdio: 'inherit' },
  );
}
writeFileSync(
  join(deps, 'miniaudio.c'),
  '#define MA_NO_DECODING\n#define MA_NO_ENCODING\n#define MA_NO_ENGINE\n#define MA_NO_RESOURCE_MANAGER\n#define MINIAUDIO_IMPLEMENTATION\n#include <miniaudio.h>\n',
);
console.log('Pinned native source dependencies ready.');
