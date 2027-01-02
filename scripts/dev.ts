import { spawn } from 'node:child_process';
import {
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ResEdit from 'resedit';

// Runs electron-vite dev and rebuilds the native core whenever its sources change.
// The main process notices the new binary and restarts the core in place.
const root = fileURLToPath(new URL('..', import.meta.url));
const sources = /\.(?:c|cpp|mm|h|hpp)$|(?:^|[\\/])CMake(?:Lists\.txt|Presets\.json)$/u;

function buildNative(): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(root, 'scripts/native.ts'), 'build', 'release'], {
      cwd: root,
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('close', (code) => resolve(code === 0));
  });
}

// The stock electron.exe carries Electron's name and icon, which Windows shows in Task Manager
// and the taskbar jump list. Dev runs a hard-linked copy of Electron whose exe is rebranded.
// The file name stays electron.exe because Electron derives app.isPackaged from it.
function brandedElectron(): string {
  const source = join(root, 'node_modules/electron/dist');
  const target = join(root, 'node_modules/.cache/cerise-electron');
  const icon = join(root, 'resources/icon.ico');
  const executable = join(target, 'electron.exe');
  const stamp = `${readFileSync(join(source, 'version'), 'utf8').trim()} ${statSync(icon).mtimeMs}`;
  try {
    if (readFileSync(join(target, '.stamp'), 'utf8') === stamp) return executable;
  } catch {
    // Not built yet.
  }

  rmSync(target, { recursive: true, force: true });
  const link = (from: string, to: string): void => {
    mkdirSync(to, { recursive: true });
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      if (entry.isDirectory()) link(join(from, entry.name), join(to, entry.name));
      else if (to !== target || entry.name !== 'electron.exe')
        linkSync(join(from, entry.name), join(to, entry.name));
    }
  };
  link(source, target);

  const exe = ResEdit.NtExecutable.from(readFileSync(join(source, 'electron.exe')), {
    ignoreCert: true,
  });
  const resources = ResEdit.NtExecutableResource.from(exe);
  const icons = ResEdit.Data.IconFile.from(readFileSync(icon)).icons.map((item) => item.data);
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(resources.entries, 1, 1033, icons);
  const [version] = ResEdit.Resource.VersionInfo.fromEntries(resources.entries);
  if (!version) throw new Error('electron.exe has no version resource');
  version.setStringValues(
    { lang: 1033, codepage: 1200 },
    { FileDescription: 'Cerise Music', ProductName: 'Cerise Music' },
  );
  version.outputToResourceEntries(resources.entries);
  resources.outputResource(exe);
  writeFileSync(executable, Buffer.from(exe.generate()));
  writeFileSync(join(target, '.stamp'), stamp);
  return executable;
}

const electronPath = process.platform === 'win32' ? brandedElectron() : undefined;

if (!(await buildNative())) process.exit(1);

let building = false;
let queued = false;
let timer: ReturnType<typeof setTimeout> | null = null;
async function rebuild(): Promise<void> {
  if (building) {
    queued = true;
    return;
  }
  building = true;
  try {
    do {
      queued = false;
      console.log('[dev] native sources changed, rebuilding core…');
      if (!(await buildNative()))
        console.error('[dev] native build failed; keeping the running core');
    } while (queued);
  } finally {
    building = false;
  }
}

const watcher = watch(join(root, 'native'), { recursive: true }, (_event, file) => {
  if (!file || !sources.test(file)) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void rebuild().catch(console.error), 200);
});

const electronVite = spawn(
  process.execPath,
  [join(root, 'node_modules/electron-vite/bin/electron-vite.js'), 'dev', ...process.argv.slice(2)],
  {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...(electronPath && { ELECTRON_EXEC_PATH: electronPath }) },
  },
);
electronVite.on('close', (code) => {
  watcher.close();
  process.exit(code ?? 0);
});
