import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

const MB = 1024 * 1024;
const LIMITS = {
  'online-covers': 500 * MB,
  'online-video-covers': 200 * MB,
  // Covers of local songs have their thumbnails here too.
  'cover-thumbnails': 200 * MB,
};
type CoverFolder = keyof typeof LIMITS;
/** A trim leaves this share of the limit free, and the next one waits until it may be used up. */
const TRIM_SHARE = 0.1;
const RECORD_DELAY_MS = 30_000;

interface FolderState {
  limit: number;
  /** Names looked up since launch. The renderer keeps their addresses, so they stay until closing. */
  held: Set<string>;
  /** When each cover was last shown since launch. */
  shown: Map<string, number>;
  recording: NodeJS.Timeout | undefined;
  /** Bytes saved since the last trim; the first save also checks what earlier sessions left. */
  untrimmed: number;
}
const folders = new Map<string, FolderState>();
let work = Promise.resolve();

const directoryOf = (data: string, folder: CoverFolder) => join(data, 'cache', folder);
/** Formats, sizes and unfinished downloads of one cover share the part before the first dot. */
const nameOf = (file: string) => basename(file).split('.')[0]!;

function stateOf(data: string, folder: CoverFolder): FolderState {
  const directory = directoryOf(data, folder);
  let state = folders.get(directory);
  if (!state) {
    state = {
      limit: LIMITS[folder],
      held: new Set(),
      shown: new Map(),
      recording: undefined,
      untrimmed: Infinity,
    };
    folders.set(directory, state);
  }
  return state;
}

/** Keeps a cover from being removed while it is looked up, downloaded and shown. */
export function holdCover(data: string, folder: CoverFolder, file: string): void {
  stateOf(data, folder).held.add(nameOf(file));
}

/** Notes that an existing cover is being shown. */
export function recordCover(data: string, folder: CoverFolder, file: string): void {
  const state = stateOf(data, folder);
  const name = nameOf(file);
  state.held.add(name);
  state.shown.set(name, Date.now());
  const directory = directoryOf(data, folder);
  state.recording ??= setTimeout(() => saveRecord(directory, state), RECORD_DELAY_MS).unref();
}

export function coverSaved(data: string, folder: CoverFolder, bytes: number): void {
  const state = stateOf(data, folder);
  state.untrimmed += bytes;
  if (state.untrimmed < state.limit * TRIM_SHARE) return;
  state.untrimmed = 0;
  queue(() => trim(directoryOf(data, folder), state));
}

/** Records the covers shown last and brings every folder back under its limit. */
export async function closeCovers(data: string): Promise<void> {
  for (const folder of Object.keys(LIMITS) as CoverFolder[]) {
    const directory = directoryOf(data, folder);
    const state = folders.get(directory);
    if (!state) continue;
    state.held.clear();
    // The core creates thumbnails, so a trim while they are requested could remove one that it
    // has just returned, and their size is unknown until now.
    if (folder === 'cover-thumbnails' || state.untrimmed < Infinity)
      queue(() => trim(directory, state, true));
    else if (state.recording) saveRecord(directory, state);
  }
  await work;
}

function saveRecord(directory: string, state: FolderState): void {
  clearTimeout(state.recording);
  state.recording = undefined;
  queue(async () => writeRecord(directory, await readRecord(directory, state)));
}

/** Records and trims take turns, as both rewrite the same file. */
function queue(task: () => Promise<void>): void {
  work = work.then(task).catch((error: unknown) => console.warn('无法整理封面缓存', error));
}

// File times cannot tell when a cover was last shown: a virus scan reads every file, and the
// modified time names the cover's thumbnails.
const recordFile = (directory: string) => `${directory}.json`;

async function readRecord(directory: string, state: FolderState): Promise<Map<string, number>> {
  let saved: [string, number][] = [];
  try {
    const record = JSON.parse(await readFile(recordFile(directory), 'utf8')) as Record<
      string,
      number
    >;
    saved = Object.entries(record).filter(([, time]) => Number.isFinite(time));
  } catch (error) {
    // The next write replaces a damaged record.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      console.warn('无法读取封面使用记录', error);
  }
  return new Map([...saved, ...state.shown]);
}

async function writeRecord(directory: string, times: Map<string, number>): Promise<void> {
  const file = recordFile(directory);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify(Object.fromEntries(times)));
  await rename(`${file}.tmp`, file);
}

/** Removes the covers unused for longest until the rest leave room for the next interval. */
async function trim(directory: string, state: FolderState, closing = false): Promise<void> {
  // This writes the record too. A cover shown from here on schedules another.
  clearTimeout(state.recording);
  state.recording = undefined;
  const times = await readRecord(directory, state);
  const entries = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!entries) return;

  const read = async (entry: string) => {
    const file = join(directory, entry);
    return { file, info: await stat(file, { bigint: true }).catch(() => null) };
  };
  const files: Awaited<ReturnType<typeof read>>[] = [];
  if (closing) files.push(...(await Promise.all(entries.map(read))));
  // One file at a time, so thousands of covers do not hold up playback's own reads.
  else for (const entry of entries) files.push(await read(entry));

  // One video can be linked as both the portrait and the square cover. Its space is freed only
  // with the last link, so the links stay or go together.
  const covers = new Map<string, { files: string[]; size: number; used: number }>();
  let total = 0;
  for (const { file, info } of files) {
    if (!info) continue;
    const key = info.nlink > 1n ? `${info.dev}:${info.ino}` : file;
    const used = Math.max(times.get(nameOf(file)) ?? 0, Number(info.mtimeMs));
    const cover = covers.get(key);
    if (cover) {
      cover.files.push(file);
      cover.used = Math.max(cover.used, used);
    } else {
      covers.set(key, { files: [file], size: Number(info.size), used });
      total += Number(info.size);
    }
  }
  const kept = new Map<string, number>();
  for (const cover of [...covers.values()].sort((a, b) => a.used - b.used)) {
    const names = cover.files.map(nameOf);
    if (total > state.limit * (1 - TRIM_SHARE) && !names.some((name) => state.held.has(name))) {
      try {
        for (const file of cover.files) await rm(file, { force: true });
        total -= cover.size;
        continue;
      } catch (error) {
        console.warn('无法删除封面缓存', error);
      }
    }
    for (const name of names) {
      const time = times.get(name);
      if (time !== undefined) kept.set(name, time);
    }
  }
  await writeRecord(directory, kept);
}
