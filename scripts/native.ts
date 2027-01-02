import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { delimiter, dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const nativeRoot = join(root, 'native');
const command = process.argv[2];
const preset = process.argv[3] ?? 'debug';
const environment = { ...process.env };
const depsReady = () =>
  process.platform === 'win32' &&
  existsSync(join(root, 'build/deps/nlohmann/json.hpp')) &&
  existsSync(
    join(
      root,
      'build/deps/onnxruntime-directml-1.24.4/build/native/include/dml_provider_factory.h',
    ),
  ) &&
  existsSync(join(root, 'build/deps/directml-1.15.4/bin/x64-win/DirectML.dll')) &&
  existsSync(join(root, 'build/deps/automix-models/beat_this.onnx')) &&
  existsSync(join(root, 'build/deps/automix-models/mel-filterbank.bin')) &&
  existsSync(join(root, 'build/deps/automix-models/UVR-MDX-NET-Voc_FT.onnx')) &&
  existsSync(join(root, 'build/deps/ffmpeg-9.1-full_build-shared/lib/avformat.lib'));

function findVisualStudioTool(pattern: string, ...requirements: string[]): string | undefined {
  const installerPath = join(
    process.env['ProgramFiles(x86)'] ?? process.env['ProgramFiles'] ?? '',
    'Microsoft Visual Studio/Installer/vswhere.exe',
  );
  const installer = existsSync(installerPath) ? installerPath : 'vswhere.exe';
  const result = spawnSync(
    installer,
    ['-latest', '-products', '*', '-utf8', ...requirements, '-find', pattern],
    { encoding: 'utf8' },
  );
  if (result.error && 'code' in result.error && result.error.code === 'ENOENT') return undefined;
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`vswhere failed: ${result.stderr}`);
  return result.stdout.trim().split(/\r?\n/u)[0] || undefined;
}

function clangTool(name: string): string {
  return (
    (process.platform === 'win32' && findVisualStudioTool(`**\\x64\\bin\\${name}.exe`)) || name
  );
}

function run(executable: string, args: string[], cwd = root): void {
  const result = spawnSync(executable, args, { cwd, env: environment, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function configureWindows(): string {
  const devCommand = findVisualStudioTool(
    '**\\VsDevCmd.bat',
    '-requires',
    'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
  );
  if (!devCommand)
    throw new Error('Install the Visual Studio Desktop development with C++ workload.');
  // VsDevCmd expands PATH inside batch statements, where quoted entries can break parsing.
  const pathKey = Object.keys(environment).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
  const originalPath = environment[pathKey];
  const windowsRoot = process.env['SystemRoot'];
  const result = spawnSync(
    process.env['ComSpec'] ?? 'cmd.exe',
    ['/d', '/u', '/s', '/c', `""${devCommand}" -no_logo -arch=x64 -host_arch=x64 >nul && set"`],
    {
      encoding: 'utf16le',
      env: { ...environment, [pathKey]: `${windowsRoot}\\System32;${windowsRoot}` },
      windowsVerbatimArguments: true,
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Unable to load MSVC environment: ${result.stderr}`);
  for (const line of result.stdout.split(/\r?\n/u)) {
    const separator = line.indexOf('=');
    if (separator > 0) {
      const name = line.slice(0, separator);
      for (const key of Object.keys(environment)) {
        if (key.toLowerCase() === name.toLowerCase()) delete environment[key];
      }
      environment[name] = line.slice(separator + 1);
    }
  }
  // Windows environment keys are case-insensitive; Node's environment object is not.
  const initializedPath = Object.entries(environment).find(
    ([key]) => key.toLowerCase() === 'path',
  )?.[1];
  for (const key of Object.keys(environment)) {
    if (key.toLowerCase() === 'path') delete environment[key];
  }
  environment['PATH'] = [
    findVisualStudioTool('**\\cmake.exe'),
    findVisualStudioTool('**\\ninja.exe'),
    environment['CLANG_TIDY'] ? undefined : findVisualStudioTool('**\\x64\\bin\\clang-tidy.exe'),
  ]
    .flatMap((tool) => (tool ? [dirname(tool)] : []))
    .concat(initializedPath ?? '', originalPath ?? '')
    .join(delimiter);
  // Ninja must parse /showIncludes consistently even with a localized MSVC installation.
  environment['VSLANG'] = '1033';
  const compilerTools = environment['VCToolsInstallDir'];
  if (!compilerTools) throw new Error('MSVC tools directory is unavailable');
  const compilerBin = join(compilerTools, 'bin/Hostx64/x64');
  if (!existsSync(join(compilerBin, '1033')) && existsSync(join(compilerBin, '2052')))
    environment['CERISE_MSVC_INCLUDE_PREFIX'] = '注意: 包含文件:';
  return join(compilerBin, 'cl.exe');
}

function configureNative(buildPreset: string): string {
  const executable = environment['CMAKE_EXECUTABLE'] ?? 'cmake';
  const args = ['--preset', buildPreset];
  if (process.platform === 'win32') {
    const compiler = configureWindows();
    const cachePath = join(root, 'build/native', buildPreset, 'CMakeCache.txt');
    if (existsSync(cachePath)) {
      const cache = readFileSync(cachePath, 'utf8');
      const cachedCompiler = /^CMAKE_CXX_COMPILER:(?:FILEPATH|STRING)=(.+)$/mu.exec(cache)?.[1];
      const cachedNinja = /^CMAKE_MAKE_PROGRAM:(?:FILEPATH|STRING)=(.+)$/mu.exec(cache)?.[1];
      if (
        (cachedCompiler && normalize(cachedCompiler).toLowerCase() !== compiler.toLowerCase()) ||
        (cachedNinja && !existsSync(cachedNinja))
      )
        args.push('--fresh');
    }
    args.push('-U', 'CERISE_CLANG_TIDY');
  } else if (!environment['CLANG_TIDY']) {
    // Xcode has no clang-tidy.
    args.push('-D', 'CERISE_ENABLE_CLANG_TIDY=OFF');
  }
  run(executable, args, nativeRoot);
  return executable;
}

function cppFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return cppFiles(path);
    return /\.(?:cpp|cc|cxx|mm|h|hpp|hxx)$/u.test(entry.name) ? [path] : [];
  });
}

if (command === 'format' || command === 'format-check') {
  const executable = environment['CLANG_FORMAT'] ?? clangTool('clang-format');
  const version = execFileSync(executable, ['--version'], { encoding: 'utf8' });
  const major = Number(/version (\d+)/u.exec(version)?.[1]);
  if (!(major >= 22)) throw new Error('Use clang-format 22 or newer.');
  const explicit = process.argv.slice(3);
  const files = explicit.length ? explicit.map((path) => resolve(path)) : cppFiles(nativeRoot);
  // Validate the style even before the first C++ source file is added.
  execFileSync(
    executable,
    [
      '--style=file',
      `--assume-filename=${join(nativeRoot, 'src/app/server.cpp')}`,
      '--dump-config',
    ],
    { cwd: root },
  );
  if (files.length)
    run(executable, [command === 'format' ? '-i' : '--dry-run', '--Werror', ...files]);
  else console.log('clang-format configuration valid; no C++ source files yet.');
} else if (command === 'lint') {
  if (!depsReady())
    execFileSync(process.execPath, [join(root, 'scripts/native-deps.ts')], {
      cwd: root,
      stdio: 'inherit',
    });
  const executable = environment['CLANG_TIDY'] ?? clangTool('clang-tidy');
  run(executable, ['--verify-config', `--config-file=${join(root, '.clang-tidy')}`]);
  const files = cppFiles(nativeRoot).filter(
    (path) => /\.(?:cpp|cc|cxx)$/u.test(path) && !/[\\/]platform[\\/]macos[\\/]/u.test(path),
  );
  if (files.length) {
    configureNative('debug');
    const database = join(root, 'build/native/debug');
    if (!existsSync(join(database, 'compile_commands.json')))
      throw new Error('Register C++ sources in CMake targets before running native:lint.');
    for (const file of files) run(executable, ['-p', database, file]);
  } else {
    console.log('clang-tidy configuration valid; no C++ translation units yet.');
  }
} else if (command === 'configure' || command === 'build') {
  if (!depsReady())
    execFileSync(process.execPath, [join(root, 'scripts/native-deps.ts')], {
      cwd: root,
      stdio: 'inherit',
    });
  if (preset !== 'debug' && preset !== 'release' && preset !== 'asan')
    throw new Error('Preset must be debug, release or asan.');
  const executable = configureNative(preset);
  if (command === 'build') run(executable, ['--build', '--preset', preset], nativeRoot);
  if (command === 'build' && preset === 'asan' && process.platform === 'win32') {
    const tools = environment['VCToolsInstallDir'];
    if (!tools) throw new Error('MSVC tools directory is unavailable');
    copyFileSync(
      join(tools, 'bin/Hostx64/x64/clang_rt.asan_dynamic-x86_64.dll'),
      join(root, 'build/native/asan/clang_rt.asan_dynamic-x86_64.dll'),
    );
  }
} else {
  throw new Error(
    'Usage: node scripts/native.ts configure|build [debug|release|asan] | lint | format|format-check [files...]',
  );
}
