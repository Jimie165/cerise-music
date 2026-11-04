import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import type { LocalCore as CoreType } from '@main/local-core.js';
import type { LocalMethod } from '@shared/local-api.js';
import type * as StreamModule from '@main/online/stream.js';
const { LocalCore } = (await import(pathToFileURL(resolve('src/main/local-core.ts')).href)) as {
  LocalCore: typeof CoreType;
};
const root = mkdtempSync(resolve('build/local-backend-test-'));
const music = join(root, '音乐目录');
const nested = join(music, '重叠子目录');
mkdirSync(nested, { recursive: true });
const tools = resolve(process.env['CERISE_MEDIA_TEST_DIR'] ?? 'build/runtime');
const executable = resolve(
  process.env['CERISE_NATIVE_TEST_EXE'] ?? 'build/native/release/cerise-core.exe',
);
function ffmpeg(args: string[]) {
  execFileSync(join(tools, 'ffmpeg.exe'), ['-v', 'error', '-nostdin', ...args], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
const formats = [
  ['wav', 'pcm_s24le'],
  ['flac', 'flac'],
  ['ogg', 'libvorbis'],
  ['mp3', 'libmp3lame'],
  ['m4a', 'aac'],
] as const;
for (const [ext, codec] of formats)
  ffmpeg([
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=220:sample_rate=48000:duration=4',
    '-c:a',
    codec,
    '-metadata',
    'title=本地歌曲',
    '-metadata',
    'artist=测试艺人',
    '-metadata',
    'album=测试专辑',
    '-metadata',
    'lyrics=[00:00.00]内嵌歌词',
    '-y',
    join(nested, `测试.${ext}`),
  ]);
ffmpeg([
  '-f',
  'lavfi',
  '-i',
  'color=red:s=32x32:d=0.1',
  '-frames:v',
  '1',
  '-y',
  join(root, 'cover.png'),
]);
ffmpeg([
  '-i',
  join(nested, '测试.flac'),
  '-i',
  join(root, 'cover.png'),
  '-map',
  '0:a:0',
  '-map',
  '1:v:0',
  '-c',
  'copy',
  '-disposition:v',
  'attached_pic',
  '-y',
  join(nested, '封面.flac'),
]);
writeFileSync(join(nested, '测试.lrc'), '[00:00.00]本地歌词\n[00:01.00]第二行');
writeFileSync(join(nested, '损坏.mp3'), 'broken-audio');
const data = join(root, '数据库');
const events: { name: string; payload: unknown }[] = [];
let core = new LocalCore(
  executable,
  data,
  tools,
  (name, payload) => events.push({ name, payload }),
  true,
);
interface Song {
  id: number;
  path: string;
  title: string;
  duration: number;
  is_favorite: boolean;
  play_count: number;
  unique_id: number;
  cover_path: string | null;
  lyrics_offset_ms: number;
  artist: string;
  album: string;
}
const invoke = async <T>(method: LocalMethod, args: Record<string, unknown> = {}): Promise<T> =>
  (await core.invoke(method, args)) as T;
const songs = () => invoke<Song[]>('library.getLibrarySongs');
const hash = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
await test('local library: real scanning, identity, edits, duplicates and restart persistence', async (t) => {
  t.after(async () => {
    await core.close();
  });
  const result = await invoke<{ songs: Song[] }>('library.addFolder', { folder: music });
  assert.equal(result.songs.length, 6);
  assert.ok(events.some((event) => event.name === 'library_scan_error'));
  const originalIds = result.songs.map((song) => song.id);
  await invoke('library.addFolder', { folder: nested });
  await invoke('library.scanLibrary');
  assert.deepEqual(
    (await songs()).map((song) => song.id),
    originalIds,
  );
  const song = result.songs.find((item) => item.path.endsWith('测试.flac'))!;
  const originalHash = hash(song.path);
  assert.equal(await invoke('library.toggleFavorite', { id: song.id }), true);
  await invoke('library.incrementPlayCount', { id: song.id });
  await invoke('library.updateSongDetails', {
    request: {
      id: song.id,
      title: '覆盖后的标题',
      artist: '编辑艺人',
      album: '编辑专辑',
      lyrics_text: '[00:00.00]覆盖歌词',
      lyrics_offset_ms: 125,
      metadata_overridden: true,
      artwork_source_path: join(root, 'cover.png'),
    },
  });
  await invoke('library.refreshLibrary');
  const edited = (await songs()).find((item) => item.id === song.id)!;
  assert.equal(edited.title, '覆盖后的标题');
  assert.equal(edited.play_count, 1);
  assert.equal(edited.is_favorite, true);
  assert.ok(edited.cover_path?.startsWith(data));
  assert.equal(hash(song.path), originalHash);
  assert.equal((await invoke<Song[]>('library.search', { query: '覆盖后' })).length, 1);
  assert.equal((await invoke<Song[]>('library.search', { query: '%' })).length, 0);
  const lyrics = await invoke<{ text: string; offset_ms: number }>('audio.lyrics', {
    path: song.path,
  });
  assert.equal(lyrics.text, '[00:00.00]覆盖歌词');
  assert.equal(lyrics.offset_ms, 125);
  await invoke('library.updateAlbumDetails', {
    request: {
      ids: [song.id],
      updates: [
        {
          id: song.id,
          genre: { value: '测试风格' },
          year: { value: 2026 },
          metadata_overridden: true,
        },
      ],
    },
  });
  await assert.rejects(
    invoke('library.updateAlbumDetails', {
      request: {
        ids: [song.id],
        updates: [
          { id: song.id, artist: { value: '不应保存' }, metadata_overridden: true },
          { id: -1, metadata_overridden: true },
        ],
      },
    }),
  );
  assert.equal((await songs()).find((item) => item.id === song.id)?.artist, '编辑艺人');
  const playlist = await invoke<{ id: number }>('library.createPlaylist', { name: '本地歌单' });
  await invoke('library.batchAddToPlaylist', {
    playlistId: playlist.id,
    songIds: [song.id, originalIds[0], song.id],
  });
  let items = await invoke<Song[]>('library.getPlaylistSongs', { id: playlist.id });
  assert.equal(items.length, 3);
  assert.equal(new Set(items.map((item) => item.unique_id)).size, 3);
  await invoke('library.reorderPlaylistSongs', {
    playlistId: playlist.id,
    songIds: items.map((item) => item.unique_id).reverse(),
  });
  await assert.rejects(
    invoke('library.reorderPlaylistSongs', { playlistId: playlist.id, songIds: [99999] }),
  );
  await invoke('library.batchRemovePlaylistItems', {
    playlistId: playlist.id,
    uniqueIds: [items[0]!.unique_id],
  });
  items = await invoke('library.getPlaylistSongs', { id: playlist.id });
  assert.equal(items.length, 2);
  await invoke('library.updatePlaylistInfo', {
    id: playlist.id,
    name: '重命名',
    description: '描述',
  });
  await invoke('library.updatePlaylistCover', {
    id: playlist.id,
    coverPath: join(root, 'cover.png'),
  });
  await invoke('library.markPlaylistAsPlayed', { id: playlist.id });
  await invoke('library.savePlayQueue', { songIds: [song.id, song.id, originalIds[0]] });
  assert.equal((await invoke<Song[]>('library.getPlayQueue')).length, 3);
  await invoke('library.deleteSong', { id: song.id });
  await invoke('library.scanLibrary');
  assert.equal((await songs()).length, 5);
  await invoke('library.restoreExcludedSongs', { ids: [song.id] });
  assert.equal((await songs()).length, 6);
  await core.close();
  core = new LocalCore(executable, data, tools, () => undefined, true);
  assert.equal((await invoke<Song[]>('library.getFavorites'))[0]?.id, song.id);
  assert.equal((await invoke<Song[]>('library.getPlayQueue')).length, 3);
  assert.equal((await invoke<{ name: string }[]>('library.getPlaylists'))[0]?.name, '重命名');
  await invoke('library.removeFolder', { folder: music });
  assert.equal((await songs()).length, 6);
  await invoke('library.setScopedIgnoredDirNames', { names: { common: [], music: ['忽略'] } });
  const ignored = join(nested, '忽略');
  mkdirSync(ignored);
  copyFileSync(song.path, join(ignored, 'ignored.flac'));
  await invoke('library.scanLibrary');
  assert.equal((await songs()).length, 6);
  renameSync(song.path, `${song.path}.missing`);
  await invoke('library.scanLibrary');
  assert.equal((await songs()).length, 5);
  assert.equal(
    (await invoke<{ missing_count: number }>('library.restoreExcludedSongs', { ids: [song.id] }))
      .missing_count,
    1,
  );
  await invoke('library.clearPlayQueue');
  assert.equal((await invoke<Song[]>('library.getPlayQueue')).length, 0);
  await invoke('library.deletePlaylist', { id: playlist.id });
  assert.equal((await invoke<unknown[]>('library.getPlaylists')).length, 0);
});
await test('local player: all five codecs, pause/seek/volume/end, cancellation and errors', async (t) => {
  core = new LocalCore(
    executable,
    join(root, '播放数据库'),
    tools,
    (name, payload) => events.push({ name, payload }),
    true,
  );
  t.after(async () => {
    await core.close();
  });
  for (const [ext] of formats) {
    const file = join(nested, `测试.${ext}`);
    const candidate = ext === 'flac' ? `${file}.missing` : file;
    const metadata = await invoke<{ duration: number; sample_rate: number }>('file.metadata', {
      path: candidate,
    });
    assert.ok(metadata.duration > 3.9);
    assert.equal(metadata.sample_rate, 48000);
    const session = await invoke<number>('audio.beginLoad');
    const loaded = await invoke<{ status: string }>('audio.load', {
      path: candidate,
      session,
      duration: metadata.duration,
    });
    assert.equal(loaded.status, 'paused');
  }
  const snapshot = () =>
    invoke<{ position: number; status: string; volume: number; session_id: number }>(
      'audio.snapshot',
    );
  await invoke('audio.setVolume', { volume: 0 });
  await invoke('audio.outputs');
  await assert.rejects(
    invoke('audio.setOutput', { device: 'nonexistent-device' }),
    /OUTPUT_UNAVAILABLE/,
  );
  assert.equal((await snapshot()).volume, 0);
  await invoke('audio.resume');
  await new Promise((resolve) => setTimeout(resolve, 160));
  const running = await snapshot();
  assert.ok(running.position > 0);
  await invoke('audio.pause');
  const paused = await snapshot();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal((await snapshot()).position, paused.position);
  assert.equal(await invoke('audio.seek', { position: 2 }), 2);
  await invoke('audio.resume');
  await invoke('audio.setReactive', { enabled: true });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(
    events.some(
      (event) =>
        event.name === 'audio:low-frequency' &&
        Array.isArray((event.payload as { onsets: unknown[] }).onsets),
    ),
  );
  await invoke('audio.seek', { position: 3.8 });
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal((await snapshot()).status, 'ended');
  assert.ok(events.some((event) => event.name === 'audio:ended'));
  await assert.rejects(invoke('audio.seek', { position: -1 }));
  await assert.rejects(invoke('audio.setVolume', { volume: 2 }));
  const old = await invoke<number>('audio.beginLoad');
  const latest = await invoke<number>('audio.beginLoad');
  await assert.rejects(
    invoke('audio.load', { path: join(nested, '测试.wav'), session: old, duration: 4 }),
    /CANCELLED/,
  );
  await invoke('audio.load', { path: join(nested, '测试.wav'), session: latest, duration: 4 });
  assert.equal((await snapshot()).session_id, latest);
  const broken = await invoke<number>('audio.beginLoad');
  await assert.rejects(
    invoke('audio.load', { path: join(nested, '损坏.mp3'), session: broken, duration: 4 }),
    /DECODE/,
  );
  const missing = await invoke<number>('audio.beginLoad');
  await assert.rejects(
    invoke('audio.load', { path: join(nested, '不存在.wav'), session: missing, duration: 4 }),
    /NOT_FOUND/,
  );
  await invoke('audio.stop');
  assert.equal((await snapshot()).status, 'idle');
  const cancelled = await invoke<number>('audio.beginLoad');
  await invoke('audio.stop');
  await assert.rejects(
    invoke('audio.load', { path: join(nested, '测试.wav'), session: cancelled, duration: 4 }),
    /CANCELLED/,
  );
});
await test('schema 18 database-copy import is read-only, transactional and preserves duplicate IDs', async (t) => {
  const file = join(root, 'legacy-copy.sqlite3');
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE schema_version(id INTEGER PRIMARY KEY,version INTEGER);INSERT INTO schema_version VALUES(1,18);
    CREATE TABLE library_folders(id INTEGER PRIMARY KEY,path TEXT,folder_type TEXT,created_at TEXT);
    CREATE TABLE songs(id INTEGER PRIMARY KEY,path TEXT,title TEXT,artist TEXT,album TEXT,duration INTEGER,folder_id INTEGER,is_favorite INTEGER,play_count INTEGER,status TEXT,metadata_overridden INTEGER);
    CREATE TABLE playlists(id INTEGER PRIMARY KEY,name TEXT,description TEXT,cover_path TEXT,created_at TEXT,updated_at TEXT,last_played_at TEXT);
    CREATE TABLE playlist_songs(id INTEGER PRIMARY KEY,playlist_id INTEGER,song_id INTEGER,position INTEGER);
    CREATE TABLE play_queue(song_id INTEGER,position INTEGER);`);
  const legacyPath = (value: string) => value.replaceAll('\\', '\\\\');
  db.prepare('INSERT INTO library_folders VALUES(1,?,?,?)').run(
    legacyPath(nested),
    'music',
    '2026-01-01',
  );
  db.prepare('INSERT INTO songs VALUES(7,?,?,?,?,?,1,1,9,?,0)').run(
    legacyPath(join(nested, '测试.wav')),
    '旧歌曲',
    '旧艺人',
    '旧专辑',
    4,
    'active',
  );
  db.exec(
    "INSERT INTO playlists VALUES(3,'旧歌单',NULL,NULL,'2026-01-01','2026-01-01',NULL);INSERT INTO playlist_songs VALUES(4,3,7,0),(8,3,7,1);INSERT INTO play_queue VALUES(7,0),(7,1)",
  );
  db.close();
  const original = hash(file);
  core = new LocalCore(executable, join(root, '导入数据库'), tools, () => undefined, true);
  t.after(async () => {
    await core.close();
  });
  const result = await invoke<{ songs: number }>('library.importLegacy', { path: file });
  assert.equal(result.songs, 1);
  assert.deepEqual(
    (await invoke<Song[]>('library.getPlaylistSongs', { id: 3 })).map((item) => item.unique_id),
    [4, 8],
  );
  assert.equal((await songs())[0]?.play_count, 9);
  assert.equal((await invoke<Song[]>('library.getPlayQueue')).length, 2);
  const imported = (await songs())[0]!;
  assert.equal(imported.path, join(nested, '测试.wav'));
  const session = await invoke<number>('audio.beginLoad');
  const loaded = await invoke<{ path: string }>('audio.load', {
    path: imported.path,
    duration: 4,
    session,
  });
  assert.equal(loaded.path, imported.path);
  await invoke('audio.stop');
  await assert.rejects(invoke('library.importLegacy', { path: file }), /empty/);
  await invoke('library.removeFolder', { folder: nested });
  assert.equal((await songs()).length, 0);
  assert.equal((await invoke<unknown[]>('library.getFolders')).length, 0);
  assert.equal((await invoke<Song[]>('library.getPlaylistSongs', { id: 3 })).length, 0);
  await core.close();
  assert.equal(hash(file), original);
});
await test('local lyrics: sidecar precedence, UTF-16, embedded text and timed SYLT', async (t) => {
  core = new LocalCore(executable, join(root, '歌词数据库'), tools, () => undefined, true);
  t.after(async () => {
    await core.close();
  });
  const source = join(nested, '测试.mp3');
  const result = await invoke<{ text: string }>('audio.lyrics', { path: source });
  assert.ok(result.text.includes('本地歌词'));
  const embedded = join(root, 'embedded.m4a');
  copyFileSync(join(nested, '测试.m4a'), embedded);
  assert.ok(
    (await invoke<{ text: string }>('audio.lyrics', { path: embedded })).text.includes('内嵌歌词'),
  );
  const utf16 = join(root, 'utf16.lrc');
  writeFileSync(
    utf16,
    Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('[00:00.00]中文歌词', 'utf16le')]),
  );
  assert.equal(await invoke('file.readText', { path: utf16 }), '[00:00.00]中文歌词');
  const payload = Buffer.concat([
    Buffer.from([3]),
    Buffer.from('eng'),
    Buffer.from([2, 1, 0]),
    Buffer.from('同步歌词\0', 'utf8'),
    Buffer.from([0, 0, 3, 232]),
  ]);
  const frame = Buffer.alloc(10);
  frame.write('SYLT');
  frame.writeUInt32BE(payload.length, 4);
  const header = Buffer.from([73, 68, 51, 3, 0, 0, 0, 0, 0, 0]);
  const size = frame.length + payload.length;
  header[6] = (size >> 21) & 127;
  header[7] = (size >> 14) & 127;
  header[8] = (size >> 7) & 127;
  header[9] = size & 127;
  const synced = join(root, '同步.mp3');
  writeFileSync(synced, Buffer.concat([header, frame, payload, readFileSync(source)]));
  const timed = await invoke<{ timed_lines: { text: string; time_ms: number }[] }>('audio.lyrics', {
    path: synced,
  });
  assert.deepEqual(
    timed.timed_lines.map(({ text, time_ms }) => ({ text, time_ms })),
    [{ text: '同步歌词', time_ms: 1000 }],
  );
  frame.writeUInt32BE(payload.length + 100, 4);
  writeFileSync(synced, Buffer.concat([header, frame, payload]));
  await assert.rejects(invoke('audio.lyrics', { path: synced }), /Truncated ID3 frame/);
});
await test('automatic online lyrics only fill the matching active song without replacing lyrics', async (t) => {
  core = new LocalCore(executable, join(root, '在线歌词保存'), tools, () => undefined, true);
  t.after(async () => {
    await core.close();
  });
  const folder = join(root, '自动歌词');
  mkdirSync(folder);
  ffmpeg([
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=220:duration=1',
    '-c:a',
    'pcm_s16le',
    join(folder, 'empty.wav'),
  ]);
  const withSidecar = join(folder, 'sidecar.mp3');
  copyFileSync(join(nested, '测试.mp3'), withSidecar);
  writeFileSync(join(folder, 'sidecar.lrc'), '[00:00.00]已有歌词');
  copyFileSync(join(nested, '测试.m4a'), join(folder, 'embedded.m4a'));
  const added = await invoke<{ songs: Song[] }>('library.addFolder', { folder });
  const empty = added.songs.find((song) => song.path.endsWith('empty.wav'))!;
  const args = { id: empty.id, path: empty.path, lyrics: '[00:00.00]在线歌词' };
  assert.equal(await invoke('lyrics.saveIfMissing', { ...args, path: withSidecar }), false);
  await assert.rejects(
    invoke('lyrics.saveIfMissing', { ...args, lyrics: ' ' }),
    /Invalid online lyrics/,
  );
  for (const song of added.songs.filter((song) => song.id !== empty.id)) {
    assert.equal(
      await invoke('lyrics.saveIfMissing', { ...args, id: song.id, path: song.path }),
      false,
    );
  }
  const results = await Promise.all([
    invoke('lyrics.saveIfMissing', args),
    invoke('lyrics.saveIfMissing', { ...args, lyrics: '[00:00.00]过时结果' }),
  ]);
  assert.deepEqual(results, [true, false]);
  assert.equal(
    (await invoke<{ text: string }>('audio.lyrics', { path: empty.path })).text,
    args.lyrics,
  );
});
await test('downloaded online audio retains identity across load, resume and seek', async (t) => {
  core = new LocalCore(executable, join(root, '在线音频播放'), tools, () => undefined, true);
  t.after(async () => {
    await core.close();
  });
  const session = await invoke<number>('audio.beginLoad');
  const identity = 'online://qq/fixture';
  const loaded = await invoke<{ path: string; status: string }>('audio.load', {
    path: join(nested, '测试.wav'),
    identity,
    session,
    duration: 4,
  });
  assert.equal(loaded.path, identity);
  assert.equal(loaded.status, 'paused');
  await invoke('audio.resume');
  await invoke('audio.seek', { position: 1 });
  assert.equal((await invoke<{ path: string }>('audio.snapshot')).path, identity);
  const switched = await invoke<{ quality: string; position: number; session_id: number }>(
    'audio.load',
    {
      path: join(nested, '测试.wav'),
      identity,
      session,
      duration: 4,
      quality: '无损 · FLAC',
      position: 1.5,
    },
  );
  assert.equal(switched.quality, '无损 · FLAC');
  assert.equal(switched.position, 1.5);
  assert.equal(switched.session_id, session);
  await invoke('audio.pause');
  await invoke('audio.stop');
});
await test('online audio streams from the loopback proxy with seek and stream details', async (t) => {
  const { AudioStream, StreamServer } = (await import(
    pathToFileURL(resolve('src/main/online/stream.ts')).href
  )) as typeof StreamModule;
  const source = join(root, '在线流.flac');
  ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=4', '-y', source]);
  const bytes = readFileSync(source);
  const platform = createServer((request, response) => {
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '')!;
    const last = Math.min(Number(end), bytes.length - 1);
    response.writeHead(206, {
      'Content-Range': `bytes ${start}-${last}/${bytes.length}`,
      'Content-Length': String(last - Number(start) + 1),
    });
    response.end(bytes.subarray(Number(start), last + 1));
  });
  platform.listen(0, '127.0.0.1');
  await once(platform, 'listening');
  const origin = `http://127.0.0.1:${(platform.address() as { port: number }).port}/audio.flac`;
  const spec = { url: origin, referer: '', quality: '无损 · FLAC' };
  const server = await StreamServer.start();
  core = new LocalCore(executable, join(root, '在线流播放'), tools, () => undefined, true);
  t.after(async () => {
    await core.close();
    await server.close();
    platform.close();
  });
  const url = server.register(await new AudioStream(spec, () => Promise.resolve(spec)).open());
  const details = await core.invoke('stream.details', { url });
  assert.equal((details as { sample_rate: number }).sample_rate, 48000);
  assert.ok(Math.abs((details as { duration: number }).duration - 4) < 0.1);
  await assert.rejects(core.invoke('stream.details', { url: 'http://example.com/a' }), /loopback/);
  const session = await invoke<number>('audio.beginLoad');
  const identity = 'online://kugou/fixture';
  const loaded = await invoke<{ path: string; quality: string }>('audio.play', {
    path: url,
    identity,
    session,
    duration: 4,
    quality: '无损 · FLAC',
  });
  assert.equal(loaded.path, identity);
  assert.equal(loaded.quality, '无损 · FLAC');
  assert.ok((await invoke<number>('audio.seek', { position: 3.5 })) >= 3.5);
  await invoke('audio.stop');
  await assert.rejects(
    invoke('audio.load', {
      path: 'http://127.0.0.1:1/../x',
      session: await invoke<number>('audio.beginLoad'),
    }),
  );
});
await test('online lyrics overrides persist and validate identities', async (t) => {
  core = new LocalCore(executable, join(root, '在线歌词'), tools, () => undefined, true);
  t.after(async () => {
    await core.close();
  });
  const path = 'online://qq/0039MnYb0qxYhV';
  assert.equal(await invoke('onlineLyrics.get', { path }), null);
  await invoke('onlineLyrics.save', { path, lyrics: '[00:01.00]自定义', offset_ms: 300 });
  assert.deepEqual(await invoke('onlineLyrics.get', { path }), {
    lyrics_text: '[00:01.00]自定义',
    lyrics_offset_ms: 300,
  });
  await invoke('onlineLyrics.save', { path, lyrics: null, offset_ms: -200 });
  assert.deepEqual(await invoke('onlineLyrics.get', { path }), {
    lyrics_text: null,
    lyrics_offset_ms: -200,
  });
  for (const bad of ['online://evil/x', 'online://qq/../x', 'C:/music.mp3'])
    await assert.rejects(invoke('onlineLyrics.get', { path: bad }));
  await assert.rejects(invoke('onlineLyrics.save', { path, lyrics: '', offset_ms: 9000 }));
});
await test('online favorites and playlist membership survive scans and registration is idempotent', async (t) => {
  core = new LocalCore(executable, join(root, '在线收藏数据库'), tools, () => undefined, true);
  t.after(async () => {
    await core.close();
  });
  const online = {
    provider: 'qq',
    id: 'songMid',
    media_id: 'mediaMid',
    album_id: 'album',
    title: 'Online Song',
    artist: 'Artist',
    album: 'Album',
    duration: 10,
    cover: '',
  };
  const song = { ...online, path: 'online://qq/songMid', online };
  const saved = await invoke<Song>('library.registerOnline', { song });
  const again = await invoke<Song>('library.registerOnline', { song });
  assert.equal(saved.id, again.id);
  assert.equal(saved.path, song.path);
  assert.equal((await invoke<Song[]>('library.getLibrarySongs')).length, 0);
  assert.equal((await invoke<Song[]>('library.search', { query: 'Online Song' })).length, 0);
  await invoke('library.toggleFavorite', { id: saved.id });
  const playlist = await invoke<{ id: number }>('library.createPlaylist', { name: 'Mixed' });
  await invoke('library.addToPlaylist', { playlistId: playlist.id, songId: saved.id });
  await invoke('library.scanLibrary');
  await invoke('library.removeFolder', { folder: music });
  await core.close();
  core = new LocalCore(executable, join(root, '在线收藏数据库'), tools, () => undefined, true);
  assert.equal((await invoke<Song[]>('library.getFavorites'))[0]?.path, song.path);
  assert.equal(
    (await invoke<Song[]>('library.getPlaylistSongs', { id: playlist.id }))[0]?.path,
    song.path,
  );
  await invoke('library.toggleFavorite', { id: saved.id });
  assert.equal((await invoke<Song[]>('library.getFavorites')).length, 0);
});
