import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const nativeRoot = join(root, 'native');
const command = process.argv[2];
const preset = process.argv[3] ?? 'debug';
const environment = { ...process.env };

function visualStudioPath(): string {
  const installer = join(
    process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
    'Microsoft Visual Studio/Installer/vswhere.exe',
  );
  const location = execFileSync(
    installer,
    [
      '-latest',
      '-products',
      '*',
      '-requires',
      'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
      '-property',
      'installationPath',
    ],
    { encoding: 'utf8' },
  ).trim();
  if (!location)
    throw new Error('Install the Visual Studio Desktop development with C++ workload.');
  return location;
}

function run(executable: string, args: string[], cwd = root): void {
  const result = spawnSync(executable, args, { cwd, env: environment, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function configureWindows(): void {
  const studio = visualStudioPath();
  const devCommand = join(studio, 'Common7/Tools/VsDevCmd.bat');
  const result = spawnSync(
    process.env['ComSpec'] ?? 'cmd.exe',
    ['/d', '/s', '/c', `""${devCommand}" -no_logo -arch=x64 -host_arch=x64 >nul && set"`],
    { encoding: 'utf8', windowsVerbatimArguments: true },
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
  const pathKey = Object.keys(environment).find((key) => key.toLowerCase() === 'path');
  const searchPath = pathKey ? environment[pathKey] : '';
  for (const key of Object.keys(environment)) {
    if (key.toLowerCase() === 'path') delete environment[key];
  }
  environment['PATH'] = [
    join(studio, 'Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin'),
    join(studio, 'Common7/IDE/CommonExtensions/Microsoft/CMake/Ninja'),
    searchPath,
  ].join(delimiter);
}

function cppFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return cppFiles(path);
    return /\.(?:cpp|cc|cxx|h|hpp|hxx)$/u.test(entry.name) ? [path] : [];
  });
}

if (command === 'format' || command === 'format-check') {
  const executable =
    process.env['CLANG_FORMAT'] ??
    (process.platform === 'win32'
      ? join(visualStudioPath(), 'VC/Tools/Llvm/x64/bin/clang-format.exe')
      : 'clang-format');
  const version = execFileSync(executable, ['--version'], { encoding: 'utf8' });
  if (!/version 22\./u.test(version)) throw new Error('Use clang-format 22 (CI uses 22.1.3).');
  const explicit = process.argv.slice(3);
  const files = explicit.length ? explicit.map((path) => resolve(path)) : cppFiles(nativeRoot);
  // Validate the style even before the first C++ source file is added.
  execFileSync(
    executable,
    ['--style=file', `--assume-filename=${join(nativeRoot, 'probe.cpp')}`, '--dump-config'],
    { cwd: root },
  );
  if (files.length)
    run(executable, [command === 'format' ? '-i' : '--dry-run', '--Werror', ...files]);
  else console.log('clang-format configuration valid; no C++ source files yet.');
} else if (command === 'lint') {
  const executable =
    process.env['CLANG_TIDY'] ??
    (process.platform === 'win32'
      ? join(visualStudioPath(), 'VC/Tools/Llvm/x64/bin/clang-tidy.exe')
      : 'clang-tidy');
  run(executable, ['--verify-config', `--config-file=${join(root, '.clang-tidy')}`]);
  const files = cppFiles(nativeRoot).filter((path) => /\.(?:cpp|cc|cxx)$/u.test(path));
  if (files.length) {
    if (process.platform === 'win32') configureWindows();
    run(process.env['CMAKE_EXECUTABLE'] ?? 'cmake', ['--preset', 'debug'], nativeRoot);
    const database = join(root, 'build/native/debug');
    if (!existsSync(join(database, 'compile_commands.json')))
      throw new Error('Register C++ sources in CMake targets before running native:lint.');
    for (const file of files) run(executable, ['-p', database, file]);
  } else {
    console.log('clang-tidy configuration valid; no C++ translation units yet.');
  }
} else if (command === 'configure' || command === 'build') {
  if (preset !== 'debug' && preset !== 'release' && preset !== 'asan')
    throw new Error('Preset must be debug, release or asan.');
  if (process.platform === 'win32') configureWindows();
  const executable = process.env['CMAKE_EXECUTABLE'] ?? 'cmake';
  run(executable, ['--preset', preset], nativeRoot);
  if (command === 'build') run(executable, ['--build', '--preset', preset], nativeRoot);
} else {
  throw new Error(
    'Usage: node scripts/native.ts configure|build [debug|release|asan] | lint | format|format-check [files...]',
  );
}
