import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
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
] as const;
for (const [url, name, hash] of files) {
  const destination = join(deps, name);
  if (
    existsSync(destination) &&
    createHash('sha256').update(readFileSync(destination)).digest('hex') === hash
  )
    continue;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== hash)
    throw new Error(`Dependency hash mismatch: ${name}`);
  writeFileSync(destination, bytes);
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
const mediaIndex = process.argv.indexOf('--media-dir');
if (mediaIndex >= 0) {
  const source = process.argv[mediaIndex + 1];
  if (!source) throw new Error('--media-dir requires a directory');
  const runtime = join(root, 'build/runtime');
  mkdirSync(runtime, { recursive: true });
  for (const name of ['ffmpeg', 'ffprobe']) {
    const input = join(source, `${name}.exe`);
    if (!existsSync(input)) throw new Error(`Missing ${name}.exe in ${source}`);
    copyFileSync(input, join(runtime, `${name}.exe`));
  }
  const version = execFileSync(join(runtime, 'ffmpeg.exe'), ['-version'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  writeFileSync(join(runtime, 'BUILD.txt'), version);
  const license = execFileSync(join(runtime, 'ffmpeg.exe'), ['-L'], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  writeFileSync(join(runtime, 'LICENSE.txt'), license);
}
console.log(
  'Pinned native source dependencies ready. Media tools: build/runtime/ffmpeg.exe and ffprobe.exe.',
);
