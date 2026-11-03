import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Runs electron-vite dev and rebuilds the native core whenever its sources change.
// The main process notices the new binary and restarts the core in place.
const root = fileURLToPath(new URL('..', import.meta.url));
const sources = /\.(?:c|cpp|h|hpp)$|(?:^|[\\/])CMake(?:Lists\.txt|Presets\.json)$/u;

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
  { cwd: root, stdio: 'inherit' },
);
electronVite.on('close', (code) => {
  watcher.close();
  process.exit(code ?? 0);
});
