import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { registerHooks } from 'node:module';
import { execFileSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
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
import type { LocalCore as CoreType } from '@main/local-core.js';
import type { LocalMethod, InternalLocalMethod } from '@shared/local-api.js';
import type * as StreamModule from '@main/online/stream.js';
const { LocalCore } = (await import(pathToFileURL(resolve('src/main/local-core.ts')).href)) as {
  LocalCore: typeof CoreType;
};
const root = mkdtempSync(resolve('build/local-backend-test-'));
const music = join(root, '音乐目录');
const nested = join(music, '重叠子目录');
mkdirSync(nested, { recursive: true });
const suffix = process.platform === 'win32' ? '.exe' : '';
// macOS has no pinned tools and uses those on PATH.
const tools =
  process.env['CERISE_MEDIA_TEST_DIR'] ??
  (process.platform === 'win32' ? 'build/deps/ffmpeg-9.1-full_build-shared/bin' : undefined);
const mediaTool = (name: 'ffmpeg' | 'ffprobe') => (tools ? resolve(tools, name + suffix) : name);
const executable = resolve(
  process.env['CERISE_NATIVE_TEST_EXE'] ?? `build/native/release/cerise-core${suffix}`,
);
function ffmpeg(args: string[]) {
  execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-nostdin', ...args], {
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
let core = new LocalCore(executable, data, (name, payload) => events.push({ name, payload }), true);
interface Song {
  id: number;
  path: string;
  title: string;
  duration: number;
  is_favorite: boolean;
  unique_id: number;
  cover_path: string | null;
  artwork_path: string | null;
  video_artwork_path: string | null;
  portrait_video_artwork_path: string | null;
  embedded_cover_path: string | null;
  lyrics_offset_ms: number;
  artist: string;
  album: string;
}
interface AlbumSongCount {
  album: string;
  artist: string;
  count: number;
}
const invoke = async <T>(
  method: LocalMethod | InternalLocalMethod,
  args: Record<string, unknown> = {},
): Promise<T> => (await core.invoke(method, args)) as T;
const songs = () => invoke<Song[]>('library.getLibrarySongs');
/** Waits for something the core does on its own, and returns how many milliseconds that took. */
async function until(happened: () => boolean | Promise<boolean>) {
  const started = performance.now();
  while (!(await happened())) {
    assert.ok(performance.now() - started < 2000, 'did not happen within 2 s');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return Math.round(performance.now() - started);
}
const hash = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
await test('surround PCM keeps channel order, folds down and leaves stereo on the fronts', async (t) => {
  const fixture = (width: number) => join(root, 'layout-' + width + '.wav');
  for (const width of [2, 6, 8]) {
    // Each channel has a distinct constant level, so a swap or an unintended fold is visible.
    const levels = Array.from({ length: width }, (_, i) => (i + 1) * 0.02).join('|');
    ffmpeg([
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=' + levels + ':s=48000:d=2:c=' + width + 'c',
      '-c:a',
      'pcm_f32le',
      fixture(width),
    ]);
  }
  for (const width of [2, 6, 8]) {
    const player = new LocalCore(executable, join(root, 'layout-' + width), () => {}, true);
    t.after(() => player.close());
    await player.invoke('audio.testOutput', { channels: width });
    await player.invoke('audio.setAutoMix', { enabled: true });
    await player.invoke('audio.captureStart', {});
    for (const source of [8, 6, 2]) {
      const session = await player.invoke('audio.beginLoad', {});
      const state = (await player.invoke('audio.play', {
        session,
        path: fixture(source),
        duration: 2,
      })) as { surround_channels: number; virtual_surround: boolean };
      assert.equal(state.surround_channels, source === 2 ? 0 : Math.min(source, width));
      assert.equal(state.virtual_surround, false);
      await player.invoke('audio.seek', { position: 0.25, session });
      await player.invoke('audio.captureRead', {});
      const deadline = Date.now() + 3000;
      let samples: number[] = [];
      while (samples.length < width * 2400) {
        assert.ok(Date.now() < deadline, 'no PCM after seek');
        await new Promise((resolve) => setTimeout(resolve, 15));
        samples = samples.concat((await player.invoke('audio.captureRead', {})) as number[]);
      }
      const frame = samples.slice(-width).map((x) => Math.round(x * 1000));
      if (source === 2) assert.deepEqual(frame, [20, 40, ...Array<number>(width - 2).fill(0)]);
      else if (width === 2) assert.ok(frame[0]! > 20 && frame[1]! > 40);
      else if (width === 6 && source === 8) {
        assert.deepEqual(frame.slice(0, 4), [20, 40, 60, 80]);
        assert.ok(frame[4]! > 140 && frame[5]! > 160);
      } else if (width === 8 && source === 6)
        assert.deepEqual(frame, [20, 40, 60, 80, 0, 0, 100, 120]);
      else
        assert.deepEqual(
          frame,
          Array.from({ length: width }, (_, i) => (i + 1) * 20),
        );
    }
  }
});

await test('stereo bass drives the same background pulse on stereo and surround outputs', async (t) => {
  const path = join(root, 'pulse.wav');
  ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=80:sample_rate=48000:duration=1', '-ac', '2', path]);
  const levels = [];
  for (const channels of [2, 6, 8]) {
    const reports: number[][] = [];
    const backend = new LocalCore(
      executable,
      join(root, 'pulse-' + channels),
      (name, payload) => {
        if (name === 'audio:pulse') reports.push(...(payload as { reports: number[][] }).reports);
      },
      true,
    );
    t.after(() => backend.close());
    await backend.invoke('audio.testOutput', { channels });
    await backend.invoke('audio.setReactive', { enabled: true });
    const session = await backend.invoke('audio.beginLoad', {});
    await backend.invoke('audio.play', { path, session, duration: 1 });
    const deadline = Date.now() + 3000;
    while (reports.length < 15) {
      assert.ok(Date.now() < deadline, 'no bass reports');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    levels.push(reports.slice(0, 15));
  }
  for (const [low, , high] of levels[0]!) assert.ok(low! >= high!);
  assert.ok(Math.max(...levels[0]!.map(([low]) => low!)) > 0);
  assert.deepEqual(levels[1], levels[0]);
  assert.deepEqual(levels[2], levels[0]);
});

await test('background pulse separates FFT bands and clears on silence', async (t) => {
  const path = join(root, 'pulse-bands.wav');
  // Exact bins of a 2048-point FFT at 48 kHz, followed by silence.
  ffmpeg([
    '-f',
    'lavfi',
    '-i',
    "aevalsrc='0.125*sin(2*PI*t*if(lt(t,0.25),93.75,if(lt(t,0.5),750,if(lt(t,0.75),6000,0))))':s=48000:d=1",
    '-ac',
    '2',
    path,
  ]);
  const reports: number[][] = [];
  const backend = new LocalCore(
    executable,
    join(root, 'pulse-bands'),
    (name, payload) => {
      if (name === 'audio:pulse') reports.push(...(payload as { reports: number[][] }).reports);
    },
    true,
  );
  t.after(() => backend.close());
  await backend.invoke('audio.setReactive', { enabled: true });
  const session = await backend.invoke('audio.beginLoad', {});
  await backend.invoke('audio.play', { path, session, duration: 1 });
  const deadline = Date.now() + 3000;
  while (reports.length < 22) {
    assert.ok(Date.now() < deadline, 'missing spectrum reports');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  // Mono to stereo attenuates each channel by sqrt(2). A bin-centred sine has one peak.
  const expected = Math.log10((2048 * 0.125) ** 2 / 2) / 6;
  for (const [band, index] of [3, 8, 14].entries()) {
    const report = reports[index]!;
    assert.ok(Math.abs(report[band]! - expected) < 0.001, JSON.stringify(report));
    assert.ok(report.every((level, i) => i === band || level < 0.001));
  }
  assert.deepEqual(reports[21], [0, 0, 0]);
});

await test('multichannel playback cannot overwrite the stereo loudness cache', async (t) => {
  const path = join(root, 'balance-51.wav');
  ffmpeg([
    '-f',
    'lavfi',
    '-i',
    'aevalsrc=0|0|0.15*sin(2*PI*440*t)|0|0|0:c=5.1:s=48000:d=1.3',
    path,
  ]);
  const backend = new LocalCore(executable, join(root, 'balance-51'), () => {}, true);
  t.after(() => backend.close());
  await backend.invoke('audio.setVolumeBalance', { enabled: true });
  for (const channels of [6, 2]) {
    await backend.invoke('audio.testOutput', { channels });
    await backend.invoke('audio.setOutput', { device: null });
    const session = await backend.invoke('audio.beginLoad', {});
    const state = (await backend.invoke('audio.play', { path, session, duration: 1.3 })) as {
      surround_channels: number;
    };
    assert.equal(state.surround_channels, channels);
    const deadline = Date.now() + 5000;
    while (
      ((await backend.invoke('audio.snapshot', {})) as { status: string }).status !== 'ended'
    ) {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const result = (await backend.invoke('loudness.get', { key: path })) as { measured?: boolean };
    assert.equal(result.measured === true, channels === 2);
    await backend.invoke('audio.stop', {});
  }
});

// Requires a stereo endpoint with Windows headphone spatial audio enabled.
await test(
  'headphone routing follows audible surround PCM, not the queue',
  { skip: !process.env['CERISE_TEST_SPATIAL_HEADPHONES'] },
  async (t) => {
    const player = new LocalCore(executable, join(root, 'headphone-routing'), () => {}, false);
    t.after(() => player.close());
    const fixture = (width: number) => join(root, 'route-' + width + '.wav');
    for (const width of [2, 6, 8]) {
      ffmpeg([
        '-f',
        'lavfi',
        '-i',
        'anullsrc=r=48000:cl=' + width + 'c:d=5',
        '-c:a',
        'pcm_f32le',
        fixture(width),
      ]);
    }
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const state = async () =>
      (await player.invoke('audio.snapshot', {})) as {
        path: string;
        position: number;
        mixing: boolean;
        virtual_surround: boolean;
        session_id: number;
      };
    await player.invoke('audio.setVolume', { volume: 0 });
    await player.invoke('audio.setCrossfade', { seconds: 1 });
    const session = await player.invoke('audio.beginLoad', {});
    await player.invoke('audio.play', { session, path: fixture(2), duration: 5 });
    const queue = async (width: number, token: string) => {
      const path = fixture(width);
      const current = (await state()).session_id;
      for (let i = 0; i < 100; i++) {
        if (await player.invoke('audio.prepare', { path })) break;
        await wait(20);
      }
      assert.equal(
        await player.invoke('audio.queueNext', { session: current, path, token, duration: 5 }),
        true,
      );
    };
    await queue(8, 'cancel');
    await wait(150);
    assert.equal((await state()).virtual_surround, false);
    await player.invoke('audio.queueNext', { session, path: '', token: 'clear' });
    assert.equal((await state()).virtual_surround, false);
    for (const width of [6, 2]) {
      await queue(width, 'next' + width);
      let mixed = false;
      let snapshot = await state();
      assert.equal(snapshot.virtual_surround, width === 2);
      for (let i = 0; i < 140; i++) {
        await wait(50);
        snapshot = await state();
        if (snapshot.mixing) {
          assert.equal(snapshot.virtual_surround, true);
          mixed = true;
        }
        if (snapshot.path === fixture(width) && !snapshot.mixing && snapshot.position > 1.25) break;
      }
      assert.ok(mixed);
      assert.equal(snapshot.path, fixture(width));
      assert.equal(snapshot.virtual_surround, width === 6);
      assert.ok(snapshot.position > 1.25);
    }
  },
);

// Requires an Atmos-enabled Windows endpoint and a local fragmented DD+ JOC track.
const spatialFile = process.env['CERISE_TEST_ATMOS_FILE'];
await test(
  'JOC fallback follows the PCM output layout across changes',
  { skip: !spatialFile },
  async (t) => {
    const player = new LocalCore(executable, join(root, 'joc-layout'), () => {}, true);
    t.after(() => player.close());
    const path = resolve(spatialFile!);
    const metadata = (await player.invoke('file.metadata', { path })) as {
      channels: number;
      duration: number;
    };
    const session = await player.invoke('audio.beginLoad', {});
    await player.invoke('audio.testOutput', { channels: 8, sample_rate: 96000 });
    await player.invoke('audio.play', { session, path, duration: metadata.duration, position: 1 });
    for (const channels of [8, 2, 6]) {
      if (channels !== 8) {
        await player.invoke('audio.testOutput', { channels, format_changed: true });
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      const state = (await player.invoke('audio.snapshot', {})) as {
        session_id: number;
        quality: string;
        surround_channels: number;
        virtual_surround: boolean;
        spatial_playback: boolean;
        position: number;
      };
      assert.equal(state.session_id, session);
      assert.equal(state.quality, 'dolbyAudio');
      assert.equal(state.spatial_playback, false);
      assert.equal(state.virtual_surround, false);
      assert.equal(state.surround_channels, Math.min(channels, metadata.channels));
      assert.ok(state.position >= 1);
    }
  },
);
await test('local Atmos advances after opening and seeking', { skip: !spatialFile }, async (t) => {
  const backend = new LocalCore(executable, join(root, 'spatial'), () => {}, false);
  t.after(() => backend.close());
  const path = resolve(spatialFile!);
  const metadata = (await backend.invoke('file.metadata', { path })) as {
    duration: number;
    dolby_joc: boolean;
  };
  assert.equal(metadata.dolby_joc, true);
  await backend.invoke('audio.setVolume', { volume: 0 });
  const session = await backend.invoke('audio.beginLoad', {});
  await backend.invoke('audio.play', { path, session, duration: metadata.duration });
  for (const position of [0, metadata.duration / 2]) {
    if (position) await backend.invoke('audio.seek', { position, session });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const snapshot = (await backend.invoke('audio.snapshot', {})) as {
      status: string;
      quality: string;
      position: number;
    };
    assert.equal(snapshot.status, 'playing');
    assert.equal(snapshot.quality, 'dolbyAtmos');
    assert.ok(snapshot.position > position && snapshot.position < position + 3);
  }
});

await test(
  'late queue changes during a fixed crossfade allow native Atmos to open',
  { skip: !spatialFile },
  async (t) => {
    const player = new LocalCore(executable, join(root, 'late-atmos'), () => {}, false);
    t.after(() => player.close());
    const current = join(root, 'before-atmos.wav');
    ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=16', current]);
    const path = resolve(spatialFile!);
    const { duration } = (await player.invoke('file.metadata', { path })) as { duration: number };
    await player.invoke('audio.setVolume', { volume: 0 });
    await player.invoke('audio.setCrossfade', { seconds: 6 });
    for (const remaining of [5, 3]) {
      const session = await player.invoke('audio.beginLoad', {});
      await player.invoke('audio.play', {
        session,
        path: current,
        duration: 16,
        position: 16 - remaining,
      });
      const deadline = Date.now() + remaining * 1000;
      while (!(await player.invoke('audio.prepare', { path }))) {
        assert.ok(Date.now() < deadline, 'Atmos preparation timed out');
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.equal(
        await player.invoke('audio.queueNext', {
          session,
          path,
          duration,
          token: String(remaining),
        }),
        true,
      );
      for (;;) {
        const state = (await player.invoke('audio.snapshot', {})) as {
          path: string;
          mixing: boolean;
          quality: string;
        };
        if (state.path === path) {
          assert.equal(state.quality, 'dolbyAtmos');
          assert.ok(state.mixing);
          break;
        }
        assert.ok(Date.now() < deadline, 'Atmos crossfade did not start');
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
    }
  },
);

await test(
  'seeking into a fixed fade keeps the current song until EOF on either side of Atmos',
  { skip: !spatialFile },
  async (t) => {
    const player = new LocalCore(executable, join(root, 'seek-atmos'), () => {}, false);
    t.after(() => player.close());
    const wav = join(root, 'seek-around-atmos.wav');
    ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=16', wav]);
    const atmos = resolve(spatialFile!);
    const { duration } = (await player.invoke('file.metadata', { path: atmos })) as {
      duration: number;
    };
    await player.invoke('audio.setVolume', { volume: 0 });
    await player.invoke('audio.setCrossfade', { seconds: 6 });
    for (const native of [false, true]) {
      const session = await player.invoke('audio.beginLoad', {});
      const current = native ? atmos : wav;
      const next = native ? wav : atmos;
      const length = native ? duration : 16;
      await player.invoke('audio.play', { session, path: current, duration: length });
      const deadline = Date.now() + 10000;
      const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      while (!(await player.invoke('audio.prepare', { path: next }))) {
        assert.ok(Date.now() < deadline);
        await wait(10);
      }
      assert.equal(
        await player.invoke('audio.queueNext', {
          session,
          path: next,
          duration: native ? 16 : duration,
          token: String(session),
        }),
        true,
      );
      await wait(600);
      await player.invoke('audio.seek', { session, position: length - 3 });
      for (;;) {
        const state = (await player.invoke('audio.snapshot', {})) as {
          path: string;
          mixing: boolean;
          quality: string;
          position: number;
        };
        assert.equal(state.mixing, false);
        if (state.path === atmos) assert.equal(state.quality, 'dolbyAtmos');
        if (state.path === next) {
          assert.ok(state.position < 0.5);
          break;
        }
        assert.ok(Date.now() < deadline, 'queued song did not follow the seek');
        await wait(40);
      }
    }
  },
);

await test('ordinary EC-3 is scanned without being labelled Atmos', async (t) => {
  const folder = join(root, 'ec3');
  mkdirSync(folder);
  const file = join(folder, '普通.EC3');
  ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1:d=2', '-c:a', 'eac3', '-f', 'eac3', file]);
  copyFileSync(file, join(folder, '普通.eac3'));
  const backend = new LocalCore(executable, join(root, 'ec3-data'), () => {}, true);
  t.after(() => backend.close());
  const { songs } = (await backend.invoke('library.addFolder', { folder })) as {
    songs: { dolby_joc: boolean }[];
  };
  assert.equal(songs.length, 2);
  assert.ok(songs.every((song) => song.dolby_joc === false));
});

await test('static, square video and portrait video artwork are stored separately', async (t) => {
  const video = join(root, 'video-cover.mp4');
  const tall = join(root, 'portrait-video-cover.mp4');
  const image = join(root, 'static-cover.png');
  ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=64x64:d=1', '-c:v', 'libx264', '-y', video]);
  ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=640x320', '-frames:v', '1', '-y', image]);
  ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=48x64:d=1', '-c:v', 'libx264', '-y', tall]);
  const backend = new LocalCore(executable, join(root, 'video-artwork-data'), () => {}, true);
  t.after(() => backend.close());
  const result = (await backend.invoke('library.addFolder', { folder: music })) as {
    songs: Song[];
  };
  const song = result.songs.find((item) => item.path.endsWith('封面.flac'))!;
  const request = { id: song.id, title: song.title, artist: song.artist, album: song.album };
  assert.ok(song.embedded_cover_path);
  assert.equal(hash(song.embedded_cover_path), hash(join(root, 'cover.png')));
  const withImage = (await backend.invoke('library.updateSongDetails', {
    request: { ...request, artwork_source_path: image },
  })) as Song;
  assert.ok(withImage.artwork_path);
  assert.equal(withImage.cover_path, withImage.artwork_path);
  assert.equal(hash(withImage.artwork_path), hash(image));
  for (const size of [128, 512]) {
    const thumbnail = (await backend.invoke('file.coverThumbnail', {
      path: withImage.artwork_path,
      size,
    })) as string;
    const dimensions = execFileSync(
      mediaTool('ffprobe'),
      ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', thumbnail],
      { encoding: 'utf8', windowsHide: true },
    );
    assert.equal(dimensions.trim(), `${size},${size / 2}`);
  }
  const withVideo = (await backend.invoke('library.updateSongDetails', {
    request: { ...request, video_artwork_source_path: video },
  })) as Song;
  const withPortrait = (await backend.invoke('library.updateSongDetails', {
    request: { ...request, portrait_video_artwork_source_path: tall },
  })) as Song;
  assert.equal(withPortrait.video_artwork_path, withVideo.video_artwork_path);
  const portraitPath = withPortrait.portrait_video_artwork_path;
  assert.ok(portraitPath && portraitPath !== withVideo.video_artwork_path);
  assert.equal(hash(portraitPath), hash(tall));
  assert.equal(withVideo.artwork_path, withImage.artwork_path);
  assert.equal(withVideo.cover_path, withImage.artwork_path);
  const videoPath = withVideo.video_artwork_path;
  assert.ok(videoPath && videoPath.endsWith('.mp4'));
  assert.equal(hash(videoPath), hash(video));
  await assert.rejects(
    backend.invoke('library.updateSongDetails', {
      request: { ...request, video_artwork_source_path: image },
    }),
  );
  await backend.invoke('library.refreshLibrary', {});
  const refreshed = (await backend.invoke('library.getLibrarySongs', {})) as Song[];
  const kept = refreshed.find((item) => item.id === song.id);
  assert.equal(kept?.artwork_path, withImage.artwork_path);
  assert.equal(kept?.video_artwork_path, videoPath);
  assert.equal(kept?.portrait_video_artwork_path, portraitPath);
  const [withoutVideo] = (await backend.invoke('library.updateAlbumDetails', {
    request: { ids: [song.id], updates: [], remove_video_artwork: true },
  })) as Song[];
  assert.equal(withoutVideo?.video_artwork_path, null);
  assert.equal(withoutVideo?.artwork_path, withImage.artwork_path);
  assert.equal(withoutVideo?.portrait_video_artwork_path, portraitPath);
  const [removed] = (await backend.invoke('library.updateAlbumDetails', {
    request: { ids: [song.id], updates: [], remove_artwork: true },
  })) as Song[];
  assert.equal(removed?.artwork_path, null);
  assert.equal(removed?.cover_path, song.embedded_cover_path);
});
await test('local library: real scanning, identity, edits, duplicates and restart persistence', async (t) => {
  t.after(async () => {
    await core.close();
  });
  const result = await invoke<{ songs: Song[] }>('library.addFolder', { folder: music });
  assert.equal(result.songs.length, 6);
  assert.ok(events.some((event) => event.name === 'library_scan_error'));
  const firstScan = await invoke<{ song_snapshots: unknown[] }>('history.export');
  assert.equal(firstScan.song_snapshots.length, 0);
  const originalIds = result.songs.map((song) => song.id);
  await invoke('library.addFolder', { folder: nested });
  await invoke('library.scanLibrary');
  assert.deepEqual(
    (await songs()).map((song) => song.id),
    originalIds,
  );
  const song = result.songs.find((item) => item.path.endsWith('测试.flac'))!;
  const repeatedScan = await invoke<{ song_snapshots: unknown[] }>('history.export');
  assert.equal(repeatedScan.song_snapshots.length, 0);
  const originalHash = hash(song.path);
  assert.equal(await invoke('library.toggleFavorite', { id: song.id }), true);
  assert.equal(
    (await invoke<{ song_snapshots: unknown[] }>('history.export')).song_snapshots.length,
    0,
  );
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
  assert.equal(await invoke('library.refreshLibrary'), null);
  assert.equal(
    events.some((event) => event.name === 'library_scan_progress'),
    false,
  );
  const edited = (await songs()).find((item) => item.id === song.id)!;
  assert.equal('lyrics_text' in edited, false);
  assert.equal('embedded_lyrics' in edited, false);
  const counts = await invoke<AlbumSongCount[]>('library.getAlbumSongCounts');
  assert.equal(
    counts.find(({ album, artist }) => album === '编辑专辑' && artist === '编辑艺人')?.count,
    1,
  );
  assert.equal(
    counts.reduce((total, { count }) => total + count, 0),
    (await songs()).length,
    'every library song is counted once',
  );
  assert.equal(await invoke('lyrics.getCustom', { id: song.id }), '[00:00.00]覆盖歌词');
  const snapshots = await invoke<Partial<Song>[]>('library.getSnapshotSongs', {
    paths: [
      song.path.replace(/^[a-z]/i, (drive) => drive.toLowerCase()),
      join(root, 'missing.flac'),
    ],
  });
  assert.deepEqual(snapshots, [
    {
      path: edited.path,
      title: edited.title,
      artist: edited.artist,
      album: edited.album,
      cover_path: edited.cover_path,
      embedded_cover_path: edited.embedded_cover_path,
      artwork_path: edited.artwork_path,
      video_artwork_path: edited.video_artwork_path ?? null,
      portrait_video_artwork_path: edited.portrait_video_artwork_path ?? null,
    },
  ]);
  assert.equal(edited.title, '覆盖后的标题');
  assert.equal(edited.is_favorite, true);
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
  const otherId = originalIds.find((id) => id !== song.id)!;
  const playlist = await invoke<{ id: number }>('library.createPlaylist', { name: '本地歌单' });
  await invoke('library.batchAddToPlaylist', {
    playlistId: playlist.id,
    songIds: [song.id, otherId, song.id],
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
  await invoke('library.savePlayQueue', { songIds: [song.id, song.id, otherId] });
  assert.equal((await invoke<Song[]>('library.getPlayQueue')).length, 3);
  await invoke('library.deleteSong', { id: song.id });
  await invoke('library.scanLibrary');
  assert.equal((await songs()).length, 5);
  const prompt = await invoke<{ existing_folder: boolean; excluded_songs: Song[] }>(
    'library.addFolder',
    { folder: nested },
  );
  assert.equal(prompt.existing_folder, true);
  assert.deepEqual(
    prompt.excluded_songs.map((item) => item.id),
    [song.id],
  );
  await invoke('library.restoreExcludedSongs', { ids: [song.id] });
  assert.equal((await songs()).length, 6);
  await core.close();
  core = new LocalCore(executable, data, () => undefined, true);
  const assertRemoved = async () => {
    assert.deepEqual(await invoke('library.getFavorites'), []);
    assert.deepEqual(
      (await invoke<Song[]>('library.getPlayQueue')).map((item) => item.id),
      [otherId],
    );
    assert.deepEqual(
      (await invoke<Song[]>('library.getPlaylistSongs', { id: playlist.id })).map(
        (item) => item.id,
      ),
      [otherId],
    );
  };
  await assertRemoved();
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
  await invoke('library.toggleFavorite', { id: song.id });
  await invoke('library.batchAddToPlaylist', {
    playlistId: playlist.id,
    songIds: [song.id, song.id],
  });
  await invoke('library.savePlayQueue', { songIds: [otherId, song.id] });
  const deleteMissing = () =>
    invoke<boolean>('library.deleteMissingSong', { id: song.id, path: song.path });
  assert.equal(await deleteMissing(), true);
  const archived = await invoke<(Song & { status: string })[]>('library.getArchivedSongs');
  assert.equal(archived.find((item) => item.id === song.id)?.status, 'missing');
  assert.equal((await songs()).length, 5);
  renameSync(`${song.path}.missing`, song.path);
  await invoke('library.scanLibrary');
  assert.equal((await songs()).find((item) => item.id === song.id)?.is_favorite, false);
  await assertRemoved();
  const otherFolder = join(root, 'other-library-folder');
  mkdirSync(otherFolder);
  await invoke('library.addFolder', { folder: otherFolder });
  const movedPath = join(otherFolder, 'moved' + song.path.slice(song.path.lastIndexOf('.')));
  assert.equal(await deleteMissing(), false);
  renameSync(song.path, movedPath);
  assert.equal(await deleteMissing(), true);
  await invoke('library.scanLibrary');
  assert.equal((await songs()).find((item) => item.path === movedPath)?.id, song.id);
  assert.equal(await deleteMissing(), false);
  await assertRemoved();
  renameSync(movedPath, song.path);
  await invoke('library.scanLibrary');
  await invoke('library.removeFolder', { folder: otherFolder });
  await invoke('library.toggleFavorite', { id: song.id });
  await invoke('library.addToPlaylist', { playlistId: playlist.id, songId: song.id });
  const beforeMissing = await invoke<Song[]>('library.getPlaylistSongs', { id: playlist.id });
  renameSync(song.path, `${song.path}.missing`);
  await invoke('library.scanLibrary');
  assert.equal((await songs()).length, 5);
  assert.equal(
    (await invoke<{ missing_count: number }>('library.restoreExcludedSongs', { ids: [song.id] }))
      .missing_count,
    1,
  );
  renameSync(`${song.path}.missing`, song.path);
  await invoke('library.scanLibrary');
  assert.equal((await invoke<Song[]>('library.getFavorites'))[0]?.id, song.id);
  assert.deepEqual(await invoke('library.getPlaylistSongs', { id: playlist.id }), beforeMissing);
  renameSync(song.path, `${song.path}.missing`);
  await invoke('library.clearPlayQueue');
  assert.equal((await invoke<Song[]>('library.getPlayQueue')).length, 0);
  await invoke('library.deletePlaylist', { id: playlist.id });
  assert.equal((await invoke<unknown[]>('library.getPlaylists')).length, 0);
});
await test('local player: all five codecs, pause/seek/volume/end, cancellation and errors', async (t) => {
  core = new LocalCore(
    executable,
    join(root, '播放数据库'),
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
  const pulse = await until(() =>
    events.some(
      (event) =>
        event.name === 'audio:pulse' &&
        Array.isArray((event.payload as { reports: unknown[] }).reports),
    ),
  );
  t.diagnostic(`first background pulse: ${pulse} ms`);
  await invoke('audio.seek', { position: 3.8 });
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal((await snapshot()).status, 'ended');
  assert.ok(events.some((event) => event.name === 'audio:ended'));
  const playsToEnd = async (file: string, from: number) => {
    const session = await invoke<number>('audio.beginLoad');
    await invoke('audio.play', { path: file, session, duration: 4 });
    await invoke('audio.seek', { position: from, session });
    for (let waited = 0; (await snapshot()).status !== 'ended' && waited < 4000; waited += 50)
      await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal((await snapshot()).status, 'ended');
    assert.ok(
      !events.some(
        (event) =>
          event.name === 'audio:playback-error' &&
          (event.payload as { session_id: number }).session_id === session,
      ),
    );
  };
  // A damaged frame is dropped, as ffmpeg does, instead of stopping playback.
  const damaged = join(root, '损坏帧.flac');
  ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=4', '-c:a', 'flac', '-y', damaged]);
  const flac = readFileSync(damaged);
  const damageAt = Math.floor(flac.length * 0.7);
  flac.fill(0x55, damageAt, damageAt + 4096);
  writeFileSync(damaged, flac);
  await playsToEnd(damaged, 2.5);
  // Joined MP3s switch from stereo 44.1 kHz to mono 22.05 kHz midway.
  const halves = [
    ['2', '44100'],
    ['1', '22050'],
  ].map(([channels, rate]) => {
    const file = join(root, `半段-${channels}.mp3`);
    ffmpeg([
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=220:sample_rate=${rate}:duration=2`,
      '-ac',
      channels!,
      '-c:a',
      'libmp3lame',
      '-write_xing',
      '0',
      '-id3v2_version',
      '0',
      '-y',
      file,
    ]);
    return readFileSync(file);
  });
  const changing = join(root, '格式变化.mp3');
  writeFileSync(changing, Buffer.concat(halves));
  await playsToEnd(changing, 1.5);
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
await test('local lyrics: sidecar precedence, UTF-16, embedded text and timed SYLT', async (t) => {
  core = new LocalCore(executable, join(root, '歌词数据库'), () => undefined, true);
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
  core = new LocalCore(executable, join(root, '在线歌词保存'), () => undefined, true);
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
await test('upcoming decoder prepares without blocking playback and starts without reopening the stream', async (t) => {
  core = new LocalCore(executable, join(root, 'prepared-playback'), () => undefined, true);
  const source = join(root, 'prepared-stream.flac');
  ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=4', '-y', source]);
  const bytes = readFileSync(source);
  let blockOpening = false;
  let coldOpens = 0;
  const platform = createServer((request, response) => {
    const start = Number(/^bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0);
    if (start === 0) {
      coldOpens++;
      if (blockOpening) {
        response.writeHead(503);
        response.end();
        return;
      }
    }
    const end = bytes.length - 1;
    setTimeout(() => {
      if (response.destroyed) return;
      response.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${bytes.length}`,
        'Content-Length': String(end - start + 1),
      });
      response.end(bytes.subarray(start));
    }, 250);
  });
  platform.listen(0, '127.0.0.1');
  await once(platform, 'listening');
  t.after(async () => {
    await core.close();
    platform.closeAllConnections();
    await new Promise<void>((resolve) => platform.close(() => resolve()));
  });
  const address = platform.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/prepared`;
  const first = await invoke<number>('audio.beginLoad');
  await invoke('audio.play', { path: join(nested, '测试.wav'), session: first, duration: 4 });
  assert.equal(await invoke('audio.prepare', { path: url }), false);
  const during = await invoke<{ session_id: number; status: string }>('audio.snapshot');
  assert.equal(during.session_id, first);
  assert.equal(during.status, 'playing');
  const deadline = Date.now() + 5000;
  while (!(await invoke<boolean>('audio.prepare', { path: url }))) {
    assert.ok(Date.now() < deadline, 'next decoder did not become ready');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const opens = coldOpens;
  blockOpening = true;
  const second = await invoke<number>('audio.beginLoad');
  const startedAt = performance.now();
  const started = await invoke<{ session_id: number; path: string; status: string }>('audio.play', {
    path: url,
    identity: 'online://netease/prepared',
    session: second,
    duration: 4,
  });
  t.diagnostic(`prepared native load: ${(performance.now() - startedAt).toFixed(1)} ms`);
  assert.equal(started.session_id, second);
  assert.equal(started.path, 'online://netease/prepared');
  assert.equal(started.status, 'playing');
  assert.equal(coldOpens, opens, 'prepared playback reopened the remote input');
  await invoke('audio.seek', { session: second, position: 1 });
  await invoke('audio.pause', { session: second });
  assert.equal((await invoke<{ status: string }>('audio.snapshot')).status, 'paused');
  await invoke('audio.stop');
});

await test('failed preparation retries the same URL after a transient network error', async (t) => {
  core = new LocalCore(executable, join(root, 'prepared-retry'), () => undefined, true);
  const bytes = readFileSync(join(nested, '测试.wav'));
  let requests = 0;
  const platform = createServer((request, response) => {
    requests++;
    if (requests === 1) {
      response.writeHead(503);
      response.end();
      return;
    }
    const start = Number(/^bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0);
    const end = bytes.length - 1;
    response.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${bytes.length}`,
      'Content-Length': String(end - start + 1),
    });
    response.end(bytes.subarray(start));
  });
  platform.listen(0, '127.0.0.1');
  await once(platform, 'listening');
  t.after(async () => {
    await core.close();
    platform.closeAllConnections();
    await new Promise<void>((resolve) => platform.close(() => resolve()));
  });
  const address = platform.address();
  assert.ok(address && typeof address !== 'string');
  const path = `http://127.0.0.1:${address.port}/retry`;
  const deadline = Date.now() + 5000;
  while (!(await invoke<boolean>('audio.prepare', { path }))) {
    assert.ok(Date.now() < deadline, 'failed preparation did not retry the unchanged URL');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(requests >= 2);
  const session = await invoke<number>('audio.beginLoad');
  const loaded = await invoke<{ status: string }>('audio.play', { path, session, duration: 4 });
  assert.equal(loaded.status, 'playing');
  await invoke('audio.stop');
});

await test('preparing a different track cancels a pending open and keeps local preparation reusable', async (t) => {
  core = new LocalCore(executable, join(root, 'prepared-cancellation'), () => undefined, true);
  const entered = Promise.withResolvers<void>();
  const platform = createServer((_request, _response) => entered.resolve());
  platform.listen(0, '127.0.0.1');
  await once(platform, 'listening');
  t.after(async () => {
    await core.close();
    platform.closeAllConnections();
    await new Promise<void>((resolve) => platform.close(() => resolve()));
  });
  const address = platform.address();
  assert.ok(address && typeof address !== 'string');
  await invoke('audio.prepare', { path: `http://127.0.0.1:${address.port}/pending` });
  await entered.promise;
  await invoke('audio.prepare', { path: '' });
  const path = join(nested, '测试.wav');
  const deadline = Date.now() + 5000;
  while (!(await invoke<boolean>('audio.prepare', { path }))) {
    assert.ok(Date.now() < deadline, 'cancelled open blocked the new preparation');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const session = await invoke<number>('audio.beginLoad');
  await invoke('audio.load', { path, session, duration: 4 });
  await invoke('audio.seek', { session, position: 1.5 });
  assert.equal((await invoke<{ position: number }>('audio.snapshot')).position, 1.5);
  await invoke('audio.stop');
});

await test('predecoded automatic transition keeps the full audio duration and completed listening history', async (t) => {
  const ended = new Set<number>();
  const updates: unknown[] = [];
  core = new LocalCore(
    executable,
    join(root, 'prepared-history'),
    (name, payload) => {
      if (name === 'audio:ended') ended.add(payload as number);
      if (name === 'history:listen-updated') updates.push(payload);
    },
    true,
  );
  t.after(async () => {
    await core.close();
  });
  await invoke('library.addFolder', { folder: nested });
  await invoke('history.setEnabled', { enabled: true });
  const firstPath = join(nested, '测试.wav');
  const secondPath = join(nested, '封面.flac');
  const info = (expected: number, trigger: string) => ({
    expected_session: expected,
    trigger,
    end_reason: 'switch',
    context_type: null,
    context_ref: null,
    user_queued: false,
    shuffle: false,
    repeat_mode: 'off',
  });
  const first = await invoke<number>('audio.beginLoad');
  await invoke('audio.play', {
    path: firstPath,
    session: first,
    duration: 4,
    position: 3.5,
    history: info(0, 'select'),
  });
  const deadline = Date.now() + 5000;
  while (!(await invoke<boolean>('audio.prepare', { path: secondPath }))) {
    assert.ok(Date.now() < deadline);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  while (!ended.has(first)) {
    assert.ok(Date.now() < deadline);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal((await invoke<{ play_events: unknown[] }>('history.export')).play_events.length, 1);
  const second = await invoke<number>('audio.beginLoad');
  const started = performance.now();
  await invoke('audio.play', {
    path: secondPath,
    session: second,
    duration: 4,
    history: { ...info(first, 'auto'), context_type: 'recent', context_ref: 'recommendation:test' },
  });
  t.diagnostic(
    `automatic prepared transition command: ${(performance.now() - started).toFixed(1)} ms`,
  );
  const endDeadline = Date.now() + 6000;
  while (!ended.has(second)) {
    assert.ok(Date.now() < endDeadline);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const history = await invoke<{
    play_events: {
      session_id: number;
      end_reason: string;
      listened_ms: number;
      seek_count: number;
      start_position_ms: number;
    }[];
  }>('history.export');
  assert.deepEqual(
    history.play_events.map((event) => event.end_reason),
    ['completed', 'completed'],
  );
  const listen = history.play_events.find((event) => event.session_id === second)!;
  assert.ok(
    listen.listened_ms >= 3900 && listen.listened_ms <= 4100,
    `unexpected decoded duration: ${listen.listened_ms}`,
  );
  assert.equal(listen.start_position_ms, 0);
  assert.equal(listen.seek_count, 0);
  assert.deepEqual(updates, [
    {
      media_path: secondPath,
      recommendation_ref: 'recommendation:test',
      listened_ms: listen.listened_ms,
      duration_ms: 4000,
      end_reason: 'completed',
      skipped: 0,
    },
  ]);
});

await test('downloaded online audio retains identity across load, resume and seek', async (t) => {
  core = new LocalCore(executable, join(root, '在线音频播放'), () => undefined, true);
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
      quality: 'lossless',
      position: 1.5,
    },
  );
  assert.equal(switched.quality, 'lossless');
  assert.equal(switched.position, 1.5);
  assert.equal(switched.session_id, session);
  await invoke('audio.pause');
  await invoke('audio.stop');
});
await test('online audio streams from the loopback proxy with seek and stream details', async (t) => {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (!specifier.startsWith('@main/')) return next(specifier, context);
      return {
        url: pathToFileURL(resolve('src/main', specifier.slice(6).replace(/\.js$/, '.ts'))).href,
        shortCircuit: true,
      };
    },
  });
  t.after(() => hooks.deregister());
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
  const spec = { url: origin, referer: '', quality: 'lossless' };
  const server = await StreamServer.start();
  core = new LocalCore(executable, join(root, '在线流播放'), () => undefined, true);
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
    quality: 'lossless',
  });
  assert.equal(loaded.path, identity);
  assert.equal(loaded.quality, 'lossless');
  await invoke('audio.metadata', { session, metadata: { title: '延迟封面' } });
  await assert.rejects(
    invoke('audio.metadata', { metadata: { title: '缺少会话' } }),
    /INVALID_INPUT/,
  );
  await assert.rejects(
    invoke('audio.metadata', {
      session: Number(session) + 1,
      metadata: { title: '旧歌曲' },
    }),
    /STALE_SESSION/,
  );
  assert.equal((await invoke<{ path: string }>('audio.snapshot')).path, identity);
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
  core = new LocalCore(executable, join(root, '在线歌词'), () => undefined, true);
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
await test('favorite artists persist by name and can be removed', async () => {
  const data = join(root, '收藏艺人');
  const online = { name: 'Mira-Cra Park!', provider: 'qq', id: 'mid', cover: 'https://img/1' };
  const local = { name: '本地艺人', provider: null, id: null, cover: null };
  core = new LocalCore(executable, data, () => undefined, true);
  await invoke('library.setArtistFavorite', { ...online, isFavorite: true });
  await invoke('library.setArtistFavorite', { ...local, isFavorite: true });
  await invoke('library.setArtistFavorite', { ...online, isFavorite: true });
  await core.close();
  core = new LocalCore(executable, data, () => undefined, true);
  try {
    // The most recently loved artist comes first.
    assert.deepEqual(await invoke('library.getFavoriteArtists'), [online, local]);
    await invoke('library.setArtistFavorite', { ...online, isFavorite: false });
    assert.deepEqual(await invoke('library.getFavoriteArtists'), [local]);
  } finally {
    await core.close();
  }
});
await test('only removing their last local song in the app forgets an artist loved from the library', async () => {
  const folder = join(root, '艺人歌曲');
  const other = join(root, '其他艺人歌曲');
  mkdirSync(folder);
  mkdirSync(other);
  const make = (directory: string, name: string, artist: string) => {
    const file = join(directory, `${name}.flac`);
    const tone = ['-f', 'lavfi', '-i', 'sine=duration=0.1'];
    ffmpeg([...tone, '-metadata', `artist=${artist}`, '-metadata', `title=${name}`, file]);
    return file;
  };
  make(folder, 'a1', 'Alpha');
  const last = make(folder, 'a2', 'Alpha');
  make(folder, 'b1', 'Online Loved');
  make(folder, 'c1', 'Mixed');
  make(other, 'd1', '文件夹艺人');
  // The library lists these spellings separately, but each pair shares one favorite status.
  const spellings = [
    ['BJÖRK', 'Björk'],
    ['ΟΔΟΣ', 'Οδος'],
    ['Кино\u3000', 'КИНО'],
  ] as const;
  for (const [i, pair] of spellings.entries())
    for (const [j, artist] of pair.entries()) make(folder, `spelling-${i}-${j}`, artist);
  make(folder, 'sigma-0', 'Ος');
  make(folder, 'sigma-1', 'Οσ');
  const previous = core;
  core = new LocalCore(executable, join(root, '艺人喜爱状态'), () => undefined, true);
  try {
    await invoke('library.addFolder', { folder });
    await invoke('library.addFolder', { folder: other });
    const online = await invoke<Song>('library.registerOnline', {
      song: {
        title: 'c2',
        artist: 'Mixed',
        album: '',
        duration: 1,
        path: 'online://qq/mixed',
        online: { provider: 'qq', id: 'mixed', title: 'c2', artist: 'Mixed', duration: 1 },
      },
    });
    await invoke('library.addOnlineSongs', { ids: [online.id] });
    const loved = { provider: null, id: null, cover: null, isFavorite: true };
    // Earlier versions could love both spellings, and both go together.
    const sigmas = ['Ος', 'Οσ'];
    for (const name of sigmas) await invoke('library.setArtistFavorite', { ...loved, name });
    await invoke('library.batchDeleteSongs', {
      ids: (await songs()).filter((song) => sigmas.includes(song.artist)).map(({ id }) => id),
    });
    assert.deepEqual(await invoke('library.getFavoriteArtists'), []);
    for (const name of ['Alpha', 'Mixed', '文件夹艺人'])
      await invoke('library.setArtistFavorite', { ...loved, name });
    for (const [name] of spellings) await invoke('library.setArtistFavorite', { ...loved, name });
    await invoke('library.setArtistFavorite', {
      ...loved,
      name: 'Online Loved',
      provider: 'qq',
      id: 'mid',
    });
    const names = async () =>
      (await invoke<{ name: string }[]>('library.getFavoriteArtists')).map(({ name }) => name);
    const remove = async (title: string) => {
      const song = (await songs()).find((each) => each.title === title)!;
      await invoke('library.deleteSong', { id: song.id });
    };
    const lovedSpellings = spellings.map(([name]) => name).reverse();
    for (const i of spellings.keys()) await remove(`spelling-${i}-0`);
    assert.deepEqual((await names()).slice(1, 4), lovedSpellings);
    for (const i of spellings.keys()) await remove(`spelling-${i}-1`);
    // Files a scan misses may come back, so the artist stays even once their other songs go.
    renameSync(last, `${last}.away`);
    await invoke('library.scanLibrary');
    await remove('a1');
    assert.ok(!(await songs()).some((song) => song.artist === 'Alpha'));
    assert.deepEqual(await names(), ['Online Loved', '文件夹艺人', 'Mixed', 'Alpha']);
    await invoke('library.removeFolder', { folder: other });
    assert.deepEqual(await names(), ['Online Loved', 'Mixed', 'Alpha']);
    renameSync(`${last}.away`, last);
    await invoke('library.scanLibrary');
    const found = (await songs()).find(({ title }) => title === 'a2')!;
    // Confirming that a missing song is gone removes it for good.
    renameSync(last, `${last}.away`);
    await invoke('library.deleteMissingSong', { id: found.id, path: found.path });
    assert.deepEqual(await names(), ['Online Loved', 'Mixed']);
    // Neither an artist loved online nor the removal of online songs is affected.
    for (const title of ['b1', 'c1', 'c2']) await remove(title);
    assert.deepEqual(await songs(), []);
    await invoke('library.removeFolder', { folder });
    assert.deepEqual(await names(), ['Online Loved', 'Mixed']);
  } finally {
    await core.close();
    core = previous;
  }
});
await test('online favorites and playlist membership survive scans and registration is idempotent', async (t) => {
  core = new LocalCore(executable, join(root, '在线收藏数据库'), () => undefined, true);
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
  const song = {
    ...online,
    path: 'online://qq/songMid',
    online,
    lyrics_text: 'saved lyrics',
    lyrics_offset_ms: 125,
    is_queue_item: true,
    queue_context: { type: 'search', name: 'Previous queue' },
    unique_id: 999,
  };
  const saved = await invoke<Song>('library.registerOnline', { song });
  const again = await invoke<Song>('library.registerOnline', { song });
  assert.equal(saved.id, again.id);
  assert.equal(saved.path, song.path);
  assert.equal('is_queue_item' in saved, false);
  assert.equal('queue_context' in saved, false);
  assert.equal((await invoke<Song[]>('library.getLibrarySongs')).length, 0);
  assert.equal((await invoke<Song[]>('library.search', { query: 'Online Song' })).length, 0);
  const options = {
    name: 'Mixed',
    source: 'qq/list',
    cover: 'https://y.gtimg.cn/list.jpg',
    songIds: [saved.id],
  };
  const copy = await invoke<{ id: number }>('library.createPlaylist', options);
  await assert.rejects(invoke('library.createPlaylist', options));
  const copies = await invoke<{ source: string; cover_path: string }[]>('library.getPlaylists');
  assert.equal(copies.length, 1);
  assert.equal(copies[0]?.source, options.source);
  assert.equal(copies[0]?.cover_path, options.cover);
  assert.equal((await invoke<Song[]>('library.getLibrarySongs')).length, 0);
  const sync = { id: copy.id, source: options.source, songIds: [saved.id, saved.id] };
  const details = { name: 'Renamed online', cover: 'https://y.gtimg.cn/changed.jpg' };
  await invoke('library.syncPlaylist', { ...sync, ...details });
  await invoke('library.syncPlaylist', { ...sync, name: ' ', cover: '' });
  for (const [method, params] of [
    ['library.updatePlaylistInfo', { id: copy.id, name: 'Renamed' }],
    ['library.updatePlaylistCover', { id: copy.id, coverPath: '' }],
    ['library.addToPlaylist', { playlistId: copy.id, songId: saved.id }],
    ['library.removeFromPlaylist', { playlistId: copy.id, songId: saved.id }],
    ['library.reorderPlaylistSongs', { playlistId: copy.id, songIds: [] }],
  ] as const)
    await assert.rejects(invoke(method, params), /read-only/);
  await assert.rejects(invoke('library.syncPlaylist', { ...sync, source: 'qq/other' }));
  await assert.rejects(
    invoke('library.syncPlaylist', {
      ...sync,
      name: 'Failed',
      cover: options.cover,
      songIds: [saved.id, -1],
    }),
  );
  const [updatedList] =
    await invoke<{ name: string; cover_path: string }[]>('library.getPlaylists');
  assert.equal(updatedList?.name, details.name);
  assert.equal(updatedList?.cover_path, details.cover);
  const unchanged = await invoke<Song[]>('library.getPlaylistSongs', { id: copy.id });
  assert.deepEqual(
    unchanged.map((item) => item.id),
    sync.songIds,
  );
  await invoke('library.deletePlaylist', { id: copy.id });
  const replacement = await invoke<{ id: number }>('library.createPlaylist', options);
  await invoke('library.deletePlaylist', { id: replacement.id });
  const mix = await invoke<{ id: number }>('library.createPlaylist', {
    ...options,
    source: '[null,"mix",[1]]',
  });
  await invoke('library.renamePlaylist', { id: mix.id, name: 'Local Mix' });
  await invoke('library.addToPlaylist', { playlistId: mix.id, songId: saved.id });
  await invoke('library.deletePlaylist', { id: mix.id });
  await invoke('library.toggleFavorite', { id: saved.id });
  const playlist = await invoke<{ id: number }>('library.createPlaylist', { name: 'Mixed' });
  await invoke('library.addToPlaylist', { playlistId: playlist.id, songId: saved.id });
  const fresh = {
    ...song,
    title: 'Updated Song',
    cover_path: 'https://y.gtimg.cn/new.jpg',
    online: { ...online, title: 'Updated Song', cover: 'https://y.gtimg.cn/new.jpg' },
  };
  const registered = await invoke<Song>('library.registerOnline', { song: fresh });
  assert.equal(registered.title, song.title);
  assert.equal(registered.cover_path, fresh.cover_path);
  const updated = await invoke<Record<string, unknown>>('library.registerOnline', {
    song: fresh,
    refresh: true,
  });
  assert.equal(updated.id, saved.id);
  assert.equal(updated.is_favorite, true);
  assert.equal(updated.title, 'Updated Song');
  assert.equal(updated.cover_path, fresh.cover_path);
  assert.equal(updated.lyrics_text, 'saved lyrics');
  assert.equal(updated.lyrics_offset_ms, 125);
  assert.deepEqual(updated.online, fresh.online);
  const numbered = { ...fresh.online, disc_number: 2, track_number: 18 };
  await invoke('library.updateAlbumDetails', {
    request: {
      ids: [],
      updates: [
        {
          id: saved.id,
          online: { value: numbered },
          disc_number: { value: 2 },
          track_number: { value: 18 },
        },
      ],
    },
  });
  const [stored] = await invoke<Record<string, unknown>[]>('library.getLibrarySongs');
  assert.deepEqual(stored, { ...updated, online: numbered, disc_number: 2, track_number: 18 });
  const refreshedItems = await invoke<Song[]>('library.getPlaylistSongs', { id: playlist.id });
  assert.equal(refreshedItems.length, 1);
  assert.equal(refreshedItems[0]?.id, saved.id);
  assert.equal(refreshedItems[0]?.title, 'Updated Song');
  assert.deepEqual(await invoke('library.getPlaylistCoverPaths', { id: playlist.id }), [
    fresh.cover_path,
  ]);
  assert.deepEqual(await invoke('library.getPlaylistCoverEntries', { id: playlist.id }), [
    {
      title: fresh.title,
      artist: fresh.artist,
      album: fresh.album,
      duration: fresh.duration,
      cover_path: fresh.cover_path,
    },
  ]);
  assert.deepEqual(
    await invoke('library.getPlaylistCoverPaths', { id: playlist.id, includeOnline: false }),
    [],
  );
  assert.equal((await invoke<{ song_count: number }[]>('library.getPlaylists'))[0]?.song_count, 1);
  assert.equal(
    (await invoke<{ song_count: number }[]>('library.getPlaylists', { includeOnline: false }))[0]
      ?.song_count,
    0,
  );
  await invoke('library.scanLibrary');
  await invoke('library.removeFolder', { folder: music });
  await core.close();
  const { DatabaseSync } = await import('node:sqlite');
  const database = new DatabaseSync(join(root, '在线收藏数据库', 'library.sqlite3'));
  try {
    const row = database.prepare('SELECT data FROM songs WHERE id=?').get(saved.id) as {
      data: string;
    };
    const stored = JSON.parse(row.data) as Record<string, unknown>;
    assert.equal('is_queue_item' in stored, false);
    assert.equal('queue_context' in stored, false);
    assert.equal('unique_id' in stored, false);
    // Reproduce metadata persisted by previous versions, without a migration or re-import.
    stored['is_queue_item'] = true;
    stored['queue_context'] = { type: 'search', name: 'Stale queue' };
    database.prepare('UPDATE songs SET data=? WHERE id=?').run(JSON.stringify(stored), saved.id);
  } finally {
    database.close();
  }
  core = new LocalCore(executable, join(root, '在线收藏数据库'), () => undefined, true);
  assert.equal((await invoke<Song[]>('library.getFavorites'))[0]?.path, song.path);
  assert.equal(
    (await invoke<Song[]>('library.getPlaylistSongs', { id: playlist.id }))[0]?.path,
    song.path,
  );
  const restored = (await invoke<Song[]>('library.getPlaylistSongs', { id: playlist.id }))[0]!;
  assert.equal('is_queue_item' in restored, false);
  assert.equal('queue_context' in restored, false);
  assert.ok(restored.unique_id > 0); // Keep the real playlist-entry identity used for ordering.
  await invoke('library.toggleFavorite', { id: saved.id });
  assert.equal((await invoke<Song[]>('library.getFavorites')).length, 0);
  assert.equal((await songs())[0]?.id, saved.id);
  assert.equal(
    (await invoke<Song[]>('library.search', { query: 'Updated Song' }))[0]?.id,
    saved.id,
  );
  await invoke('library.toggleFavorite', { id: saved.id });
  await invoke('library.batchDeleteSongs', { ids: [saved.id] });
  assert.deepEqual(await songs(), []);
  assert.deepEqual(await invoke('library.getFavorites'), []);
  assert.equal(
    (await invoke<Song[]>('library.getPlaylistSongs', { id: playlist.id }))[0]?.unique_id,
    restored.unique_id,
  );
  await invoke('library.toggleFavorite', { id: saved.id, addToLibrary: false });
  await invoke('library.addToPlaylist', { playlistId: playlist.id, songId: saved.id });
  assert.deepEqual(await songs(), []);
  await invoke('library.batchAddToPlaylist', {
    playlistId: playlist.id,
    songIds: [saved.id],
    addToLibrary: true,
  });
  assert.deepEqual(await invoke('library.getOnlineLibraryEntries'), [
    { id: saved.id, path: saved.path },
  ]);
  await invoke('library.batchRemoveFromPlaylist', { playlistId: playlist.id, songIds: [saved.id] });
  assert.equal((await songs())[0]?.id, saved.id);
  await invoke('library.deleteSong', { id: saved.id });
  assert.deepEqual(await invoke('library.getAlbumSongCounts'), []);
  await invoke('library.addOnlineSongs', { ids: [saved.id, saved.id] });
  assert.equal((await songs()).length, 1);
  const before = (await songs())[0]!;
  assert.deepEqual(await invoke('library.getAlbumSongCounts'), [
    { album: before.album, artist: before.artist, count: 1 },
  ]);
  assert.deepEqual(await invoke('library.getAlbumSongCounts', { includeOnline: false }), []);
  await invoke('library.updateAlbumDetails', {
    request: { ids: [], updates: [{ id: saved.id, year: { value: 2003 } }] },
  });
  const { year, ...rest } = (await songs())[0] as Song & { year?: number };
  assert.equal(year, 2003);
  assert.deepEqual(rest, before, 'filling in the year leaves the rest of the song alone');
  assert.deepEqual(await invoke('library.getFavorites'), []);
});
await test('recommendation profile decays individual plays and skips and counts only ignored impressions', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const directory = join(root, 'ranking-history');
  core = new LocalCore(executable, directory, () => {}, true);
  t.after(() => core.close());
  await invoke('library.addFolder', { folder: nested });
  const library = await songs();
  const db = new DatabaseSync(join(directory, 'library.sqlite3'), { timeout: 3000 });
  const insert =
    db.prepare(`INSERT INTO play_events(run_id,session_id,song_id,media_path,started_at,ended_at,
    tz_offset_min,start_position_ms,max_position_ms,listened_ms,duration_ms,seek_count,pause_count,
    trigger,user_queued,shuffle,repeat_mode,end_reason)
    VALUES(1,?,?,?,?,?,0,0,?,?,180000,0,0,'auto',0,0,'off','skip_next')`);
  const now = Date.now();
  let session = 0;
  function play(index: number, days: number, ms: number) {
    const song = library[index]!;
    const start = now - days * 86400000;
    insert.run(++session, song.id, song.path, start, start + ms, ms, ms);
  }
  for (let i = 0; i < 100; i++) play(0, 1095, 180000);
  play(0, 1, 30000);
  play(0, 0, 3000);
  play(1, 1, 30000);
  play(2, 1, 160000);
  play(3, 0, 25000);
  play(4, 180, 3000);
  const record = db.prepare('INSERT INTO activity_events VALUES(?,1,?,?,?)');
  const heard = library[2]!.path;
  const unplayed = 'online://qq/unplayed';
  for (const target of [
    'mix:ignored',
    'mix:clicked',
    'mix:quick',
    'mix:library',
    'mix:expired',
    'station:scrolled',
    'online://qq/queue',
    'online://qq/playing',
    heard,
    unplayed,
  ]) {
    for (let i = 0; i < 3; i++) {
      const row = [heard, unplayed, 'online://qq/playing'].includes(target);
      const data = {
        target,
        page: target === 'mix:library' ? 'library' : 'home',
        overlay: row ? 'personal_playlist' : null,
        position: row ? '0' : null,
        media_path: target === 'online://qq/playing' ? target : null,
        exposure_id: target + i,
      };
      const days = target === 'station:scrolled' ? 1 : target === 'mix:expired' ? i + 13 : i + 1;
      const time = now - days * 86400000;
      for (const phase of ['start', 'end'])
        record.run(
          data.exposure_id + phase,
          time,
          'exposure',
          JSON.stringify({ ...data, phase, visible_ms: target === 'mix:quick' ? 100 : 2000 }),
        );
      if (target === 'mix:clicked' && !i)
        record.run(
          'click',
          time,
          'operation',
          JSON.stringify({ ...data, method: 'content.click' }),
        );
    }
  }
  db.close();
  interface Row {
    song_id: number;
    last: number;
    recent: number;
    long_term: number;
    skip_weight: number;
  }
  const profile = () =>
    invoke<{ listens: Row[]; ignored: unknown[] }>('history.recommendationProfile', {
      online: false,
    });
  const data = await profile();
  const sum = (i: number, key: keyof Row) =>
    data.listens.filter((l) => l.song_id === library[i]!.id).reduce((n, l) => n + l[key], 0);
  assert.equal(sum(0, 'recent'), sum(1, 'recent'));
  assert.ok(sum(0, 'long_term') < sum(1, 'long_term') + 0.5);
  assert.ok(sum(2, 'recent') > sum(1, 'recent'));
  assert.ok(sum(0, 'skip_weight') > sum(3, 'skip_weight') * 2);
  assert.ok(sum(4, 'skip_weight') < 0.01);
  assert.equal(sum(3, 'last'), 0);
  assert.deepEqual(data.ignored, [
    { target: 'mix:ignored', misses: 3 },
    { target: unplayed, misses: 3 },
  ]);
  await core.close();
  const more = new DatabaseSync(join(directory, 'library.sqlite3'), { timeout: 3000 });
  core = new LocalCore(executable, directory, () => {}, true);
  assert.deepEqual((await profile()).ignored, data.ignored, 'daily totals survive a restart');
  more.prepare("UPDATE home_activity SET last_at=0 WHERE target='mix:ignored'").run();
  assert.deepEqual((await profile()).ignored, [{ target: unplayed, misses: 3 }]);
  more.prepare("UPDATE home_activity SET last_at=? WHERE target='mix:ignored'").run(now);
  const activity = async (type: string, data: object) =>
    invoke('history.recordActivity', {
      event_id: crypto.randomUUID(),
      epoch: (await invoke<{ epoch: string }>('history.getSettings')).epoch,
      type,
      data: { page: 'home', phase: 'end', visible_ms: 2000, ...data },
    });
  await activity('operation', { method: 'content.click', target: 'mix:ignored' });
  more.prepare('UPDATE play_events SET media_path=? WHERE session_id=?').run(unplayed, session - 1);
  more.close();
  assert.deepEqual(
    (await profile()).ignored,
    [],
    'new clicks and listens override cached impressions',
  );
  await invoke('history.clear');
  const fresh = new DatabaseSync(join(directory, 'library.sqlite3'), { timeout: 3000 });
  assert.equal(fresh.prepare('SELECT count(*) AS n FROM home_activity').get()?.n, 0);
  // The offset moves an impression to another local day.
  for (let day = 0; day < 3; day++) {
    const tz_offset_min = -1440 * day;
    for (let repeat = 0; repeat < 2; repeat++)
      await activity('exposure', { target: 'mix:after-clear', tz_offset_min });
    await activity('exposure', { target: 'mix:brief', tz_offset_min, visible_ms: 100 });
    await activity('exposure', { target: 'mix:elsewhere', tz_offset_min, page: 'library' });
    await activity('exposure', { target: 'mix:opened', tz_offset_min });
  }
  await activity('operation', { method: 'content.click', target: 'mix:opened' });
  assert.deepEqual(
    { ...fresh.prepare('SELECT count(*) AS n, min(type) AS type FROM activity_events').get() },
    { n: 1, type: 'operation' },
    'impressions are only kept as daily totals',
  );
  assert.equal(
    fresh.prepare("SELECT count(*) AS n FROM home_activity WHERE target='mix:after-clear'").get()
      ?.n,
    3,
  );
  fresh.close();
  assert.deepEqual((await profile()).ignored, [{ target: 'mix:after-clear', misses: 3 }]);
  await invoke('history.setEnabled', { enabled: false });
  assert.deepEqual((await profile()).ignored, []);
});

await test('expiry removes old activity detail but keeps listens, decisions and daily totals', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const directory = join(root, 'history-expiry');
  core = new LocalCore(executable, directory, () => {}, true);
  t.after(() => core.close());
  assert.equal(await invoke('history.expire'), 0);
  const db = new DatabaseSync(join(directory, 'library.sqlite3'), { timeout: 3000 });
  t.after(() => db.close());
  const now = Date.now();
  const day = 86400000;
  const old = now - 31 * day;
  const recent = now - 29 * day;
  db.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1500)
    INSERT INTO activity_events SELECT 'old'||i,1,?,'catalog','{}' FROM n`,
  ).run(old);
  const event = db.prepare('INSERT INTO activity_events VALUES(?,1,?,?,?)');
  event.run('recent', recent, 'operation', '{}');
  for (const [id, time] of [
    ['old-decision', old],
    ['decision', recent],
  ] as const) {
    event.run(id, time, 'recommendation', '{"phase":"decision"}');
    event.run(`${id}:0`, time, 'recommendation', '{"index":0,"candidate":{}}');
  }
  const listen =
    db.prepare(`INSERT INTO play_events(id,run_id,session_id,media_path,started_at,ended_at,
    tz_offset_min,start_position_ms,max_position_ms,listened_ms,seek_count,pause_count,
    trigger,user_queued,shuffle,repeat_mode,end_reason)
    VALUES(?,1,?,'p',?,?,0,0,1,1,0,0,'auto',0,0,'off','completed')`);
  const detail = db.prepare("INSERT INTO play_observations VALUES(?,'controls',0,'{}')");
  for (const [id, time] of [
    [1, old],
    [2, recent],
  ] as const) {
    listen.run(id, id, time, time);
    detail.run(id);
  }
  const total = db.prepare("INSERT INTO home_activity VALUES(?,'2020-01-01',0,?)");
  total.run('mix:year', now - 364 * day);
  total.run('mix:expired', now - 366 * day);
  assert.equal(await invoke('history.expire'), 1002, 'one batch at a time');
  assert.equal(await invoke('history.expire'), 501);
  assert.equal(await invoke('history.expire'), 0);
  const all = (sql: string) =>
    db
      .prepare(sql)
      .all()
      .map((row) => Object.values(row)[0]);
  assert.deepEqual(all('SELECT event_id FROM activity_events ORDER BY 1'), [
    'decision',
    'decision:0',
    'old-decision',
    'recent',
  ]);
  assert.deepEqual(all('SELECT id FROM play_events ORDER BY 1'), [1, 2]);
  assert.deepEqual(all('SELECT play_event_id FROM play_observations'), [2]);
  assert.deepEqual(all('SELECT target FROM home_activity'), ['mix:year']);
});

await test('reading the library does not wait for the recommendation profile', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const directory = join(root, 'profile-queue');
  core = new LocalCore(executable, directory, () => {}, true);
  t.after(() => core.close());
  await invoke('library.addFolder', { folder: nested });
  const db = new DatabaseSync(join(directory, 'library.sqlite3'), { timeout: 3000 });
  // Enough recent activity to keep the first profile busy for a while.
  db.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<300000)
    INSERT INTO activity_events SELECT 'load'||i,1,?-(i%3)*86400000,'exposure',
      json_object('page','home','target','mix:'||(i%500),'phase','end','visible_ms',2000) FROM n`,
  ).run(Date.now());
  db.close();
  const finished: string[] = [];
  await Promise.all([
    invoke<{ ignored: unknown[] }>('history.recommendationProfile', { online: false }).then(
      ({ ignored }) => {
        finished.push('profile');
        assert.deepEqual(ignored, [], 'clearing during the scan invalidates its results');
      },
    ),
    songs().then(async () => {
      finished.push('library');
      await invoke('history.clear');
    }),
  ]);
  assert.deepEqual(finished, ['library', 'profile']);
  const inspect = new DatabaseSync(join(directory, 'library.sqlite3'));
  assert.equal(inspect.prepare('SELECT count(*) AS n FROM home_activity').get()?.n, 0);
  inspect.close();
});

await test('listening history: v1 migration, end reasons, failures, feedback, switch, exit and crash', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const historyData = join(root, '收听历史数据库');
  const databaseFile = join(historyData, 'library.sqlite3');
  mkdirSync(historyData, { recursive: true });
  const legacy = new DatabaseSync(databaseFile);
  legacy.exec(`CREATE TABLE schema_version(version INTEGER NOT NULL);
    INSERT INTO schema_version VALUES(1);
    CREATE TABLE songs(id INTEGER PRIMARY KEY AUTOINCREMENT,path TEXT NOT NULL COLLATE NOCASE UNIQUE,
      data TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'active');
    CREATE TABLE playlists(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,description TEXT,
      cover_path TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,last_played_at TEXT);
    CREATE TABLE playlist_items(id INTEGER PRIMARY KEY AUTOINCREMENT,playlist_id INTEGER NOT NULL
      REFERENCES playlists(id) ON DELETE CASCADE,song_id INTEGER NOT NULL REFERENCES songs(id)
      ON DELETE CASCADE,position INTEGER NOT NULL);
    INSERT INTO playlists(name,created_at,updated_at)
      VALUES('旧列表','2024-01-01T00:00:00Z','2024-01-01T00:00:00Z');`);
  legacy.close();
  const open = () =>
    new LocalCore(executable, historyData, (name, payload) => events.push({ name, payload }), true);
  core = open();
  t.after(async () => {
    await core.close();
  });

  interface PlayEvent {
    id: number;
    session_id: number;
    song_id: number | null;
    start_position_ms: number;
    listened_ms: number;
    started_at: number;
    tz_offset_min: number;
    details: string;
    seek_count: number;
    pause_count: number;
    end_reason: string | null;
    trigger: string;
    context_ref: string | null;
  }
  interface HistoryExport {
    play_events: PlayEvent[];
    play_observations: { play_event_id: number; kind: string; sequence: number; data: string }[];
    playback_errors: { session_id: number }[];
    feedback_events: { type: string; song_id: number | null; context_ref: string | null }[];
    search_interactions: unknown[];
    song_play_stats: unknown[];
  }
  const exported = () => invoke<HistoryExport>('history.export');
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const info = (trigger: string, endReason: string, expectedSession: number) => ({
    trigger,
    context_type: 'album',
    context_ref: 'album:测试专辑',
    user_queued: false,
    shuffle: false,
    repeat_mode: 'off',
    end_reason: endReason,
    expected_session: expectedSession,
  });
  const start = async (song: Song, history: object, method: LocalMethod = 'audio.play') => {
    const session = await invoke<number>('audio.beginLoad');
    await invoke(method, { path: song.path, session, duration: song.duration, history });
    return session;
  };

  // Activity writes are idempotent and cannot cross a clear/recording boundary.
  const epoch = (await invoke<{ epoch: string }>('history.getSettings')).epoch;
  const activity = {
    event_id: 'dedup-test',
    epoch,
    type: 'search',
    data: { query: 'zero results', result_count: 0 },
  };
  await invoke('history.recordActivity', activity);
  await invoke('history.recordActivity', activity);
  let snapshot = await invoke<{
    activity_events: unknown[];
    playlists: unknown[];
    playlist_items: unknown[];
    schema_version: number;
  }>('history.export');
  assert.equal(snapshot.activity_events.length, 1);
  await assert.rejects(
    invoke('history.recordActivityBatch', {
      epoch,
      events: [
        { event_id: 'rolled-back', type: 'search', data: {} },
        { event_id: 'invalid', type: 'invalid', data: {} },
      ],
    }),
    /Invalid activity type/,
  );
  assert.equal(
    (await invoke<{ activity_events: unknown[] }>('history.export')).activity_events.length,
    1,
  );
  assert.equal(snapshot.schema_version, 5);
  assert.ok(Array.isArray(snapshot.playlists));
  assert.ok(Array.isArray(snapshot.playlist_items));
  await invoke('history.clear');
  await invoke('history.recordActivity', activity);
  snapshot = await invoke<typeof snapshot>('history.export');
  assert.equal(snapshot.activity_events.length, 0);
  // Migration keeps existing rows and adds the history schema.
  await invoke('library.addFolder', { folder: nested });
  const library = await songs();
  const byName = (name: string) => library.find((song) => song.path.endsWith(name))!;
  const [wav, flac, ogg] = [byName('测试.wav'), byName('封面.flac'), byName('测试.ogg')];
  const playlists = await invoke<{ id: number; name: string }[]>('library.getPlaylists');
  assert.equal(playlists[0]?.name, '旧列表');
  const inspect = new DatabaseSync(databaseFile, { readOnly: true });
  assert.equal(
    (inspect.prepare('SELECT version FROM schema_version').get() as { version: number }).version,
    5,
  );
  assert.ok(
    (inspect.prepare('PRAGMA table_info(playlist_items)').all() as { name: string }[]).some(
      (column) => column.name === 'added_at',
    ),
  );
  inspect.close();

  // Normal playback, pause, seek and stale session-level commands.
  const eventStart = events.length;
  const first = await start(wav, info('select', 'switch', 0));
  await wait(300);
  await invoke('audio.pause', { session: first });
  await assert.rejects(invoke('audio.pause', { session: first + 100 }), /STALE_SESSION/);
  await assert.rejects(invoke('audio.resume', { session: first + 100 }), /STALE_SESSION/);
  for (let index = 0; index < 70; index++) await invoke('audio.setVolume', { volume: index / 100 });
  await invoke('audio.setOutput', { device: null });
  await invoke('audio.seek', { position: 1, session: first });
  await invoke('audio.resume', { session: first });
  await wait(200);
  // Next song: the previous listen ends as a skip.
  const second = await start(flac, info('next', 'skip_next', first));
  await wait(300);
  // Rapid switching: the superseded load is never heard and leaves no record.
  const superseded = await invoke<number>('audio.beginLoad');
  const third = await invoke<number>('audio.beginLoad');
  await assert.rejects(
    invoke('audio.load', {
      path: wav.path,
      session: superseded,
      duration: 4,
      history: info('select', 'switch', second),
    }),
    /CANCELLED/,
  );
  await invoke('audio.play', {
    path: ogg.path,
    session: third,
    duration: ogg.duration,
    history: info('select', 'switch', second),
  });
  await wait(300);
  // A command that did not target the open listen cannot assign its own reason.
  const fourth = await start(wav, info('select', 'skip_next', 99999));
  await wait(300);
  await invoke('audio.seek', { position: 3.8, session: fourth });
  await wait(700);
  // Loaded but never played: no listen.
  await start(flac, info('select', 'switch', fourth), 'audio.load');
  await start(wav, info('select', 'switch', 0));
  await wait(300);

  let history = await exported();
  const bySession = new Map(history.play_events.map((event) => [event.session_id, event]));
  assert.deepEqual(
    [first, second, third, fourth].map((session) => bySession.get(session)?.end_reason),
    ['skip_next', 'switch', 'interrupted', 'completed'],
  );
  assert.ok(!bySession.has(superseded));
  assert.equal(history.play_events.length, 5);
  const firstEvent = bySession.get(first)!;
  assert.deepEqual(
    events
      .slice(eventStart)
      .filter((event) => event.name === 'history:listen-updated')
      .map((event) => event.payload),
    [first, second].map((session) => ({
      media_path: session === first ? wav.path : flac.path,
      recommendation_ref: null,
      listened_ms: bySession.get(session)!.listened_ms,
      duration_ms: 4000,
      end_reason: bySession.get(session)!.end_reason,
      skipped: 1,
    })),
  );
  assert.equal(firstEvent.song_id, wav.id);
  const observations = history.play_observations.filter(
    (row) => row.play_event_id === firstEvent.id,
  );
  const segments = observations
    .filter((row) => row.kind === 'segments')
    .map((row) => JSON.parse(row.data) as { output_ms: number });
  const controls = observations
    .filter((row) => row.kind === 'controls')
    .map((row) => JSON.parse(row.data) as { method: string });
  assert.ok(segments.length >= 2);
  assert.ok(segments.every((segment) => segment.output_ms > 0));
  assert.ok(controls.some((control) => control.method === 'audio.seek'));
  assert.ok(controls.some((control) => control.method === 'audio.pause'));
  assert.equal(controls.filter((control) => control.method === 'audio.setVolume').length, 70);
  assert.ok(controls.some((control) => control.method === 'audio.setOutput'));
  const details = JSON.parse(firstEvent.details) as {
    song_snapshot: Record<string, unknown>;
    controls?: unknown;
  };
  assert.equal(details.song_snapshot.lyrics_text, undefined);
  assert.equal(details.controls, undefined);
  assert.equal(firstEvent.pause_count, 1);
  assert.equal(firstEvent.seek_count, 1);
  assert.ok(firstEvent.listened_ms >= 250 && firstEvent.listened_ms < 1500);
  assert.equal(bySession.get(second)?.trigger, 'next');
  assert.equal(firstEvent.context_ref, 'album:测试专辑');
  assert.ok(Array.isArray(history.song_play_stats));
  interface StatsSong {
    id: number;
    stats: {
      play_count: number;
      listen_count: number;
      skip_count: number;
      completed_count: number;
    };
  }
  const statsFor = async (id: number) =>
    (await invoke<StatsSong[]>('history.songStats', { from: 0, to: Number.MAX_SAFE_INTEGER })).find(
      (song) => song.id === id,
    )?.stats;
  // Every listen is short of 2 s (half of these 4 s songs), so none is a counted play yet.
  const { play_count, listen_count, skip_count, completed_count } = (await statsFor(wav.id))!;
  assert.deepEqual(
    { play_count, listen_count, skip_count, completed_count },
    { play_count: 0, listen_count: 3, skip_count: 1, completed_count: 1 },
  );
  assert.equal((await statsFor(flac.id))?.skip_count, 1);
  const previousStats = await statsFor(flac.id);
  await invoke('library.deleteSong', { id: flac.id });
  assert.deepEqual(await statsFor(flac.id), previousStats);
  await invoke('library.restoreExcludedSongs', { ids: [flac.id] });
  assert.deepEqual(await statsFor(flac.id), previousStats);
  // Hours follow the local time recorded with each listen, and both queries respect the range.
  const localTimes = history.play_events.map(
    (event) => event.started_at + event.tz_offset_min * 60_000,
  );
  const firstListen = Math.min(...localTimes);
  const listeningHours = (from: number, to: number) =>
    invoke<{ first: number | null; hours: { hour: number; listened_ms: number }[] }>(
      'history.listeningHours',
      { from, to },
    );
  const listening = await listeningHours(firstListen, Number.MAX_SAFE_INTEGER);
  assert.equal(listening.first, firstListen);
  assert.deepEqual(
    listening.hours.map((row) => row.hour),
    [...new Set(localTimes.map((time) => Math.floor(time / 3_600_000)))].sort((a, b) => a - b),
  );
  assert.ok(listening.hours.reduce((sum, row) => sum + row.listened_ms, 0) >= 1000);
  assert.deepEqual(await listeningHours(0, firstListen), { first: firstListen, hours: [] });
  assert.deepEqual(await invoke('history.songStats', { from: 0, to: firstListen }), []);
  const profile = () =>
    invoke<{
      songs: Song[];
      listens: { song_id: number; year: string; skips: number; listened_ms: number }[];
    }>('history.recommendationProfile', { online: false });
  const profileData = await profile();
  assert.equal(
    profileData.listens
      .filter((row) => row.song_id === wav.id)
      .reduce((sum, row) => sum + row.listened_ms, 0),
    history.play_events
      .filter((event) => event.song_id === wav.id)
      .reduce((sum, event) => sum + event.listened_ms, 0),
  );
  assert.ok(profileData.songs.some((song) => song.id === wav.id));
  assert.ok(profileData.songs.every((song) => !song.path.startsWith('online://')));
  assert.ok(
    profileData.listens.some(
      (row) => row.song_id === wav.id && row.skips === 1 && /^\d{4}$/.test(row.year),
    ),
  );
  // Moving on to the same song is a replay, and leaving a repeat-one loop is not a skip.
  const looped = await start(flac, info('repeat', 'switch', 0));
  await wait(300);
  const replayed = await start(flac, info('repeat', 'skip_next', looped));
  await wait(300);
  await start(wav, info('next', 'skip_next', replayed));
  await wait(300);
  const outcomes = new Map(
    (await exported()).play_events.map((event) => [event.session_id, event]),
  );
  assert.equal(outcomes.get(looped)?.end_reason, 'replay');
  assert.equal(outcomes.get(replayed)?.end_reason, 'skip_next');
  assert.equal((await statsFor(flac.id))?.skip_count, 1);

  // A failed load is recorded once per request, whichever layer reports it.
  const failed = await invoke<number>('audio.beginLoad');
  const failure = {
    session: failed,
    path: join(nested, '损坏.mp3'),
    code: 'DECODE',
    message: 'broken',
    history: info('select', 'switch', 0),
  };
  await core.invoke('history.recordPlaybackError', failure);
  await core.invoke('history.recordPlaybackError', failure);
  assert.equal((await exported()).playback_errors.length, 1);

  // Feedback events: only real state changes are recorded.
  await invoke('history.recordQueue', { type: 'queue_add', paths: [wav.path] });
  await invoke('history.recordQueue', { type: 'queue_remove', paths: [wav.path] });
  assert.equal(await invoke('history.setDisliked', { id: flac.id, disliked: true }), true);
  await invoke('history.setDisliked', { id: flac.id, disliked: true });
  assert.equal(await invoke('library.toggleFavorite', { id: wav.id }), true);
  await invoke('library.batchToggleFavorite', { ids: [wav.id], isFavorite: true });
  await invoke('library.addToPlaylist', { playlistId: playlists[0].id, songId: ogg.id });
  await invoke('library.removeFromPlaylist', { playlistId: playlists[0].id, songId: ogg.id });
  await invoke('library.addToPlaylist', { playlistId: playlists[0].id, songId: ogg.id });
  const searchId = await invoke<number | null>('history.recordSearch', {
    query: '测试',
    scope: 'local',
    action: 'play',
    target_ref: `song:${wav.id}`,
    position: 0,
    result_count: 3,
  });
  assert.equal(typeof searchId, 'number');
  history = await exported();
  assert.deepEqual(
    history.feedback_events.map((event) => event.type),
    [
      'queue_add',
      'queue_remove',
      'dislike',
      'favorite',
      'playlist_add',
      'playlist_remove',
      'playlist_add',
    ],
  );
  assert.equal(history.feedback_events[4]?.context_ref, `playlist:${playlists[0].id}`);
  assert.equal(history.feedback_events[0]?.song_id, wav.id);
  // Loved and "suggest less" exclude each other.
  await assert.rejects(
    invoke('history.setDisliked', { id: wav.id, disliked: true }),
    /INVALID_INPUT/,
  );
  await invoke('history.setDisliked', { id: ogg.id, disliked: true });
  await invoke('library.toggleFavorite', { id: ogg.id });
  assert.deepEqual(await invoke('history.getDisliked'), [flac.path]);
  assert.deepEqual(
    (await invoke<Song[]>('history.dislikedSongs')).map((song) => song.id),
    [flac.id],
  );
  await invoke('library.toggleFavorite', { id: ogg.id });

  // Recording off: state still changes, no history is written.
  // The listen still playing is ended right away and never written again.
  const playing = (await exported()).play_events.find((event) => event.end_reason === null)!;
  await invoke('history.setEnabled', { enabled: false });
  assert.equal((await invoke<{ enabled: boolean }>('history.getSettings')).enabled, false);
  assert.deepEqual((await profile()).listens, []);
  const findStopped = (history: HistoryExport) =>
    history.play_events.find((event) => event.session_id === playing.session_id)!;
  const ended = await until(async () => findStopped(await exported()).end_reason === 'history_off');
  t.diagnostic(`listen ended after recording was turned off: ${ended} ms`);
  const before = await exported();
  const stopped = findStopped(before);
  const unrecorded = await start(ogg, info('select', 'switch', 0));
  await wait(300);
  assert.equal(await invoke('library.toggleFavorite', { id: wav.id }), false);
  assert.equal(
    await invoke('history.recordSearch', {
      query: 'x',
      scope: 'online',
      action: 'play',
      target_ref: null,
      position: null,
      result_count: null,
    }),
    null,
  );
  const after = await exported();
  assert.equal(after.play_events.length, before.play_events.length);
  assert.deepEqual(
    after.play_events.find((event) => event.session_id === playing.session_id),
    stopped,
  );
  assert.equal(after.feedback_events.length, before.feedback_events.length);
  await invoke('library.toggleFavorite', { id: wav.id });
  // Turning recording back on starts a new listen for the song playing now, from where it is.
  await invoke('history.setEnabled', { enabled: true });
  let resumedRecording!: PlayEvent;
  const begun = await until(async () => {
    const event = (await exported()).play_events.find((item) => item.session_id === unrecorded);
    if (event) resumedRecording = event;
    return !!event;
  });
  t.diagnostic(`listen begun after recording was turned on: ${begun} ms`);
  assert.equal(resumedRecording.end_reason, null);
  assert.ok(resumedRecording.start_position_ms > 0);
  assert.ok(resumedRecording.listened_ms < 300);

  // Resuming at a saved position (load, seek, then play): the seek sets where the listen starts.
  const restored = await start(wav, info('restore', 'switch', unrecorded), 'audio.load');
  await invoke('audio.seek', { position: 2, session: restored });
  await invoke('audio.resume', { session: restored });
  await wait(300);
  const restoredEvent = (await exported()).play_events.find(
    (event) => event.session_id === restored,
  )!;
  assert.equal(restoredEvent.start_position_ms, 2000);
  assert.equal(restoredEvent.seek_count, 0);

  // Re-enabling while paused must wait for new output before adding a listen.
  await invoke('audio.pause', { session: restored });
  await wait(100);
  const pausedPosition = (await invoke<{ position: number }>('audio.snapshot')).position;
  const listensBeforeToggle = (await exported()).play_events.length;
  await invoke('history.setEnabled', { enabled: false });
  await wait(100);
  await invoke('history.setEnabled', { enabled: true });
  await wait(100);
  assert.equal((await exported()).play_events.length, listensBeforeToggle);
  await invoke('audio.resume', { session: restored });
  await wait(200);
  await invoke('audio.pause', { session: restored });
  await wait(100);
  const resumedAfterPause = (await exported()).play_events.at(-1)!;
  assert.equal((await exported()).play_events.length, listensBeforeToggle + 1);
  assert.ok(resumedAfterPause.listened_ms > 0 && resumedAfterPause.listened_ms < 500);
  assert.equal(resumedAfterPause.start_position_ms, Math.trunc(pausedPosition * 1000));

  // Clearing history keeps favourites, dislikes and playlists.
  await invoke('history.clear');
  history = await exported();
  assert.equal(
    history.play_events.length +
      history.playback_errors.length +
      history.feedback_events.length +
      history.search_interactions.length,
    0,
  );
  assert.deepEqual(await invoke('history.getDisliked'), [flac.path]);
  assert.equal((await invoke<Song[]>('library.getFavorites')).length, 1);
  assert.equal(
    (await invoke<Song[]>('library.getPlaylistSongs', { id: playlists[0].id })).length,
    1,
  );

  // Clearing while paused creates no empty row; further output uses a fresh row in this session.
  await wait(100);
  assert.equal((await exported()).play_events.length, 0);
  await invoke('audio.resume', { session: restored });
  await wait(200);
  await invoke('audio.pause', { session: restored });
  await wait(100);
  const afterClear = (await exported()).play_events;
  assert.equal(afterClear.length, 1);
  const afterClearEvent = afterClear[0]!;
  assert.equal(afterClearEvent.session_id, restored);
  assert.ok(afterClearEvent.listened_ms > 0 && afterClearEvent.listened_ms < 500);
  assert.ok(afterClearEvent.start_position_ms > resumedAfterPause.start_position_ms);

  // Clearing during playback also continues recording only audio heard after the clear.
  await invoke('audio.resume', { session: restored });
  await invoke('history.clear');
  await wait(200);
  await invoke('audio.pause', { session: restored });
  await wait(100);
  const afterPlayingClear = (await exported()).play_events;
  assert.equal(afterPlayingClear.length, 1);
  const afterPlayingClearEvent = afterPlayingClear[0]!;
  assert.equal(afterPlayingClearEvent.session_id, restored);
  assert.ok(afterPlayingClearEvent.listened_ms > 0 && afterPlayingClearEvent.listened_ms < 500);

  // History recorded before an online track is registered is attached to it on registration.
  await invoke('history.recordQueue', { type: 'queue_add', paths: ['online://qq/historyMid'] });
  assert.equal((await exported()).feedback_events[0]?.song_id, null);
  // Online tracks can be suggested less once registered; restoring all clears every mark.
  const online = await invoke<Song>('library.registerOnline', {
    song: {
      title: '在线歌曲',
      artist: '在线艺人',
      album: '在线专辑',
      duration: 10,
      path: 'online://qq/historyMid',
      online: { provider: 'qq', id: 'historyMid' },
    },
  });
  assert.equal((await exported()).feedback_events[0]?.song_id, online.id);
  await invoke('history.setDisliked', { id: online.id, disliked: true });
  assert.deepEqual(await invoke('history.getDisliked'), ['online://qq/historyMid', flac.path]);
  await invoke('history.clearDisliked');
  assert.deepEqual(await invoke('history.getDisliked'), []);
  assert.deepEqual((await exported()).feedback_events.map((event) => event.type).sort(), [
    'dislike',
    'queue_add',
    'undislike',
    'undislike',
  ]);

  // A normal shutdown closes the open listen; past half of the song it counts as a play.
  const exiting = await start(wav, info('select', 'switch', 0));
  const checkpointStart = events.length;
  await wait(2300);
  await invoke('audio.pause', { session: exiting });
  await wait(100);
  await invoke('audio.resume', { session: exiting });
  await wait(100);
  await invoke('audio.pause', { session: exiting });
  await wait(100);
  const checkpoints = events
    .slice(checkpointStart)
    .filter((event) => event.name === 'history:listen-updated');
  assert.equal(
    checkpoints.length,
    1,
    'only the first counted checkpoint refreshes recommendations',
  );
  assert.equal((checkpoints[0]!.payload as { end_reason: string | null }).end_reason, null);
  await invoke('audio.resume', { session: exiting });
  await core.close();
  core = open();
  history = await exported();
  assert.equal(
    history.play_events.find((event) => event.session_id === exiting)?.end_reason,
    'app_exit',
  );
  assert.equal((await statsFor(wav.id))?.play_count, 1);

  // A crash leaves the listen open; the next start marks it unknown at its last checkpoint.
  await invoke('history.clear');
  await start(flac, info('select', 'switch', 0));
  await wait(300);
  (core as unknown as { process: { kill: () => void } }).process.kill();
  await wait(300);
  core = open();
  history = await exported();
  assert.equal(history.play_events.length, 1);
  assert.equal(history.play_events[0]?.end_reason, 'unknown');
  assert.ok(history.play_events[0].listened_ms > 0);
});
await test('a crashed core restarts on the next request until it keeps crashing', async (t) => {
  const notices: { restarting: boolean }[] = [];
  core = new LocalCore(
    executable,
    join(root, '崩溃恢复'),
    (name, payload) => {
      if (name === 'local:unavailable') notices.push(payload as { restarting: boolean });
    },
    true,
  );
  t.after(async () => {
    await core.close();
  });
  const crash = async () => {
    const child = (core as unknown as { process: ChildProcess }).process;
    const exited = once(child, 'close');
    child.kill();
    await exited;
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    assert.equal((await invoke<{ status: string }>('audio.snapshot')).status, 'idle');
    if (attempt === 1) await invoke('audio.setVolume', { volume: 0 });
    assert.equal((await invoke<{ volume: number }>('audio.snapshot')).volume, 0);
    await crash();
    assert.deepEqual(
      notices.map((notice) => notice.restarting),
      [true, true, false].slice(0, attempt),
    );
  }
  await assert.rejects(invoke('audio.snapshot'), /Native core exited/);
});

await test('local exclusions survive offline deletion and removal of either overlapping root', async (t) => {
  const parent = join(root, 'overlap');
  const child = join(parent, 'nested');
  mkdirSync(child, { recursive: true });
  const file = join(child, 'track.wav');
  ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=1', file]);
  core = new LocalCore(executable, join(root, 'overlap-db'), () => undefined, true);
  t.after(() => core.close());
  await invoke('library.addFolder', { folder: parent });
  const [track] = await songs();
  assert.ok(track);
  renameSync(parent, parent + '.offline');
  await invoke('library.batchDeleteSongs', { ids: [track.id] });
  renameSync(parent + '.offline', parent);
  await invoke('library.scanLibrary');
  assert.deepEqual(await songs(), []);
  for (const folder of [child, parent]) {
    await invoke('library.addFolder', { folder: child });
    await invoke('library.removeFolder', { folder });
    await invoke('library.scanLibrary');
    assert.deepEqual(await songs(), []);
  }
  await invoke('library.removeFolder', { folder: child });
  await invoke('library.addFolder', { folder: parent });
  assert.equal((await songs())[0]?.id, track.id);
});

await test('local deletion skips only the original path and resets on folder removal', async (t) => {
  const folder = join(root, 'delete-local');
  const secondFolder = join(root, 'delete-other');
  mkdirSync(folder);
  mkdirSync(secondFolder);
  const first = join(folder, 'first.wav');
  const second = join(folder, 'second.wav');
  const separate = join(secondFolder, 'separate.wav');
  ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=1', first]);
  copyFileSync(first, second);
  copyFileSync(first, separate);
  core = new LocalCore(executable, join(root, 'delete-db'), () => undefined, true);
  t.after(() => core.close());
  const add = (folder: string) =>
    invoke<{ existing_folder: boolean; excluded_songs: Song[] }>('library.addFolder', { folder });
  await add(folder);
  await add(secondFolder);
  const all = await songs();
  const firstId = all.find((s) => s.path === first)!.id;
  const secondId = all.find((s) => s.path === second)!.id;
  const ids = all.map((s) => s.id);
  await invoke('library.batchToggleFavorite', { ids, isFavorite: true });
  await invoke('library.batchDeleteSongs', { ids });
  await invoke('library.scanLibrary');
  assert.deepEqual(await songs(), []);
  await assert.rejects(invoke('library.toggleFavorite', { id: firstId }), /NOT_FOUND/);
  await assert.rejects(
    invoke('library.createPlaylist', { name: '全部失效', songIds: [firstId, secondId] }),
    /NOT_FOUND/,
  );
  assert.deepEqual(await invoke('library.getPlaylists'), []);
  const playlist = await invoke<{ id: number }>('library.createPlaylist', { name: '最近播放' });
  await assert.rejects(
    invoke('library.batchAddToPlaylist', { playlistId: playlist.id, songIds: [firstId] }),
    /NOT_FOUND/,
  );
  assert.equal((await add(folder)).excluded_songs.length, 2);
  assert.equal((await invoke<Song>('file.metadata', { path: first })).id, undefined);
  await invoke('library.restoreExcludedSongs', { ids: [firstId] });
  assert.deepEqual(await invoke('library.getPlaylistSongs', { id: playlist.id }), []);
  await assert.rejects(
    invoke('library.batchToggleFavorite', { ids: [firstId, secondId], isFavorite: true }),
    /NOT_FOUND/,
  );
  assert.deepEqual(await invoke('library.getFavorites'), []);
  assert.equal(
    await invoke('library.batchAddToPlaylist', {
      playlistId: playlist.id,
      songIds: [firstId, secondId, firstId],
    }),
    2,
  );
  const created = await invoke<{ id: number; song_count: number }>('library.createPlaylist', {
    name: '混合',
    songIds: [secondId, firstId],
  });
  assert.equal(created.song_count, 1);
  assert.deepEqual(
    (await songs()).map((s) => s.id),
    [firstId],
  );
  assert.deepEqual(
    (await add(folder)).excluded_songs.map((s) => s.id),
    [secondId],
  );
  await invoke('library.removeFolder', { folder });
  const readded = await add(folder);
  assert.equal(readded.existing_folder, false);
  assert.deepEqual(readded.excluded_songs, []);
  assert.equal((await songs()).length, 2);
  assert.deepEqual(await invoke('library.getFavorites'), []);
  const members = async (id: number) =>
    (await invoke<Song[]>('library.getPlaylistSongs', { id })).map((item) => item.id);
  assert.deepEqual(await members(playlist.id), [firstId, firstId]);
  assert.deepEqual(await members(created.id), [firstId]);
  assert.equal((await add(secondFolder)).excluded_songs.length, 1);
  const moved = join(folder, 'moved.wav');
  renameSync(separate, moved);
  await invoke('library.scanLibrary');
  assert.ok((await songs()).some((s) => s.path === moved && !s.is_favorite));
  assert.deepEqual((await add(secondFolder)).excluded_songs, []);
});

await test('removing a music folder retains preference identity and readding restores it', async (t) => {
  const folder = join(root, 'retained-metadata');
  mkdirSync(folder);
  const file = join(folder, 'retained.wav');
  ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=1', file]);
  core = new LocalCore(executable, join(root, 'retained-database'), () => undefined, true);
  t.after(async () => {
    await core.close();
  });
  await invoke('library.addFolder', { folder });
  await invoke('library.scanLibrary');
  const original = (await invoke<Song[]>('library.getLibrarySongs'))[0]!;
  await invoke('library.toggleFavorite', { id: original.id });
  await invoke('library.removeFolder', { folder });
  assert.equal((await invoke<Song[]>('library.getLibrarySongs')).length, 0);
  const snapshot = await invoke<{ songs: { id: number; is_favorite: number }[] }>('history.export');
  assert.equal(snapshot.songs[0]?.id, original.id);
  assert.equal(snapshot.songs[0]?.is_favorite, 1);
  await invoke('library.addFolder', { folder });
  await invoke('library.scanLibrary');
  assert.equal((await invoke<Song[]>('library.getLibrarySongs'))[0]?.id, original.id);
  assert.equal((await invoke<Song[]>('library.getFavorites'))[0]?.id, original.id);
  const ignored = join(folder, 'ignored');
  mkdirSync(ignored);
  renameSync(file, join(ignored, 'retained.wav'));
  await invoke('library.scanLibrary');
  await invoke('library.setScopedIgnoredDirNames', { names: { common: [], music: ['ignored'] } });
  await invoke('library.scanLibrary');
  assert.equal((await invoke<Song[]>('library.getLibrarySongs')).length, 0);
  const archived = await invoke<{ songs: { id: number; status: string; is_favorite: number }[] }>(
    'history.export',
  );
  assert.equal(archived.songs[0]?.status, 'archived');
  assert.equal(archived.songs[0]?.is_favorite, 1);
  await invoke('library.setScopedIgnoredDirNames', { names: { common: [], music: [] } });
  await invoke('library.scanLibrary');
  assert.equal((await invoke<Song[]>('library.getFavorites'))[0]?.id, original.id);
});

await test('v4 local lyrics survive migration, metadata edits, moves and refresh', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const directory = join(root, 'v4-lyrics');
  const folder = join(root, 'lyrics-move');
  mkdirSync(folder);
  const path = join(folder, 'before.flac');
  ffmpeg(['-f', 'lavfi', '-i', 'anullsrc', '-t', '1', path]);
  core = new LocalCore(executable, directory, () => {}, true);
  await invoke('library.addFolder', { folder });
  const { id, title, artist, album } = (await songs())[0]!;
  await core.close();
  const legacy = new DatabaseSync(join(directory, 'library.sqlite3'));
  legacy.exec('DROP TABLE local_lyrics; UPDATE schema_version SET version=4');
  const text = '  [00:01.00]自定义 🎵\r\n第二行\n';
  legacy
    .prepare(`UPDATE songs SET data=json_set(data,'$.lyrics_text',?,
    '$.embedded_lyrics','embedded','$.lyrics_offset_ms',125,'$.lyrics_source_path','custom.lrc')`)
    .run(text);
  legacy.close();
  core = new LocalCore(executable, directory, () => {}, true);
  t.after(() => core.close());
  const custom = () => invoke('lyrics.getCustom', { id });
  assert.equal(await custom(), text);
  const migrated = (await songs())[0]!;
  assert.equal('lyrics_text' in migrated || 'embedded_lyrics' in migrated, false);
  assert.equal(Reflect.get(migrated, 'lyrics_source_path'), 'custom.lrc');
  const request = { id, title, artist, album };
  await invoke('library.toggleFavorite', { id });
  await invoke('library.updateSongDetails', { request });
  const moved = join(folder, 'after.flac');
  renameSync(path, moved);
  await invoke('library.refreshLibrary');
  assert.equal((await songs())[0]?.id, id);
  assert.deepEqual(await invoke('audio.lyrics', { path: moved }), { text, offset_ms: 125 });
  const exported = await invoke<{ local_lyrics: unknown[] }>('history.export');
  assert.deepEqual(exported.local_lyrics, [{ song_id: id, lyrics_text: text }]);
  await invoke('library.updateSongDetails', {
    request: { ...request, lyrics_text: null, lyrics_source_path: null },
  });
  assert.equal(await custom(), null);
});

await test('v3 history migration rolls back on failure and removes duplicated payloads', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const directory = join(root, 'v3-migration');
  core = new LocalCore(executable, directory, () => undefined, true);
  await invoke('history.getSettings');
  await core.close();
  const file = join(directory, 'library.sqlite3');
  const legacy = new DatabaseSync(file);
  const metadata = JSON.stringify({
    title: 'legacy',
    lyrics_text: 'large lyrics',
    is_favorite: true,
  });
  legacy.prepare('INSERT INTO songs(path,data) VALUES(?,?)').run('legacy.wav', metadata);
  legacy
    .prepare('INSERT INTO song_snapshots(song_id,media_path,data,recorded_at) VALUES(1,?,?,1)')
    .run('legacy.wav', metadata);
  legacy.exec(`UPDATE schema_version SET version=3;
    INSERT INTO play_events(run_id,session_id,song_id,media_path,started_at,ended_at,tz_offset_min,start_position_ms,max_position_ms,listened_ms,duration_ms,seek_count,pause_count,trigger,user_queued,shuffle,repeat_mode,details)
    VALUES(1,1,1,'legacy.wav',1,2,0,0,10,10,100,0,0,'select',0,0,'off','broken');`);
  legacy.close();
  const failed = new LocalCore(executable, directory, () => undefined, true);
  await assert.rejects(failed.invoke('history.getSettings', {}), /parse_error/);
  await failed.close();
  const inspect = new DatabaseSync(file);
  assert.equal(
    (inspect.prepare('SELECT version FROM schema_version').get() as { version: number }).version,
    3,
  );
  assert.equal(
    (inspect.prepare('SELECT data FROM song_snapshots').get() as { data: string }).data,
    metadata,
  );
  inspect.prepare('UPDATE play_events SET details=?').run(
    JSON.stringify({
      song_snapshot: JSON.parse(metadata) as Record<string, unknown>,
      controls: [{ method: 'audio.seek' }],
      segments: [{ from_ms: 0, to_ms: 10 }],
    }),
  );
  inspect.close();
  core = new LocalCore(executable, directory, () => undefined, true);
  t.after(async () => {
    await core.close();
  });
  const exported = await invoke<{
    schema_version: number;
    song_snapshots: { data: string }[];
    play_events: { details: string }[];
    play_observations: { kind: string }[];
  }>('history.export');
  assert.equal(exported.schema_version, 5);
  assert.equal(await invoke('lyrics.getCustom', { id: 1 }), 'large lyrics');
  assert.deepEqual(JSON.parse(exported.song_snapshots[0]!.data), { title: 'legacy' });
  assert.deepEqual(JSON.parse(exported.play_events[0]!.details), {
    song_snapshot: { title: 'legacy' },
  });
  assert.deepEqual(exported.play_observations.map((row) => row.kind).sort(), [
    'controls',
    'segments',
  ]);
});

await test('restored paused controls do not accumulate before the first audio output', async (t) => {
  const directory = join(root, 'paused-controls');
  mkdirSync(directory);
  const file = join(directory, 'paused.wav');
  ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=2', file]);
  core = new LocalCore(executable, join(root, 'paused-controls-data'), () => undefined, true);
  t.after(async () => {
    await core.close();
  });
  await invoke('library.addFolder', { folder: directory });
  const song = (await songs())[0]!;
  const session = await invoke<number>('audio.beginLoad');
  await invoke('audio.load', {
    session,
    path: song.path,
    history: {
      trigger: 'restore',
      end_reason: 'switch',
      expected_session: 0,
      context_type: 'library',
      context_ref: null,
      user_queued: false,
      shuffle: false,
      repeat_mode: 'off',
    },
  });
  for (let index = 0; index < 300; index++) {
    await invoke('audio.seek', { session, position: 0.25 });
    await invoke('audio.setVolume', { volume: 0.5 });
  }
  assert.equal((await invoke<{ play_events: unknown[] }>('history.export')).play_events.length, 0);
  await invoke('audio.resume', { session });
  await new Promise((resolve) => setTimeout(resolve, 200));
  await invoke('audio.pause', { session });
  await invoke('audio.setVolume', { volume: 0.7 });
  await invoke('audio.stop', { expected_session: session });
  const exported = await invoke<{
    play_events: { start_position_ms: number; seek_count: number }[];
    play_observations: { kind: string; data: string }[];
  }>('history.export');
  assert.equal(exported.play_events.length, 1);
  assert.equal(exported.play_events[0]?.start_position_ms, 250);
  assert.equal(exported.play_events[0]?.seek_count, 0);
  const controls = exported.play_observations
    .filter((row) => row.kind === 'controls')
    .map((row) => JSON.parse(row.data) as { method: string });
  assert.equal(controls.filter((row) => row.method === 'audio.seek').length, 0);
  assert.equal(controls.filter((row) => row.method === 'audio.setVolume').length, 1);
});

await test('queue feedback preserves origin without a duplicate generic operation', async (t) => {
  core = new LocalCore(executable, join(root, 'queue-feedback-data'), () => undefined, true);
  t.after(async () => {
    await core.close();
  });
  await invoke('history.recordQueue', {
    type: 'queue_add',
    paths: ['online://qq/one', 'online://qq/two'],
    interaction: { event_id: 'queue-operation', method: 'history.recordQueue', page: 'search' },
  });
  const exported = await invoke<{
    feedback_events: { context: string }[];
    activity_events: unknown[];
  }>('history.export');
  assert.equal(exported.feedback_events.length, 2);
  assert.equal(exported.activity_events.length, 0);
  for (const row of exported.feedback_events)
    assert.deepEqual(JSON.parse(row.context), {
      event_id: 'queue-operation',
      method: 'history.recordQueue',
      page: 'search',
    });
});

await test('gapless: captured device PCM preserves every sample across track boundaries', async (t) => {
  const heard: { name: string; payload: unknown }[] = [];
  const player = new LocalCore(
    executable,
    join(root, 'gapless'),
    (name, payload) => heard.push({ name, payload }),
    true,
  );
  t.after(() => player.close());
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  await call('audio.captureStart');
  await call('history.setEnabled', { enabled: true });
  const folder = join(root, 'gapless-music');
  mkdirSync(folder);
  const info = (trigger: string) => ({
    trigger,
    end_reason: 'switch',
    context_type: null,
    context_ref: null,
    user_queued: false,
    shuffle: false,
    repeat_mode: 'off',
  });
  for (const [extension, codec] of formats) {
    const paths = [0, 1].map((index) => join(folder, `gapless-${index}.${extension}`));
    const expected: number[] = [];
    for (const [index, path] of paths.entries()) {
      ffmpeg([
        '-f',
        'lavfi',
        '-i',
        `sine=frequency=${index ? 731 : 293}:sample_rate=${index ? 48000 : 44100}:duration=0.501`,
        '-ac',
        '2',
        '-c:a',
        codec,
        '-y',
        path,
      ]);
      const pcm = execFileSync(
        mediaTool('ffmpeg'),
        ['-v', 'error', '-i', path, '-ar', '48000', '-ac', '2', '-f', 'f32le', '-'],
        { windowsHide: true },
      );
      for (let offset = 0; offset < pcm.length; offset += 4) expected.push(pcm.readFloatLE(offset));
    }
    await call('library.addFolder', { folder });
    await call('audio.captureRead');
    const session = await call<number>('audio.beginLoad');
    await call('audio.load', { path: paths[0], session, duration: 999, history: info('select') });
    const deadline = Date.now() + 5000;
    while (!(await call<boolean>('audio.prepare', { path: paths[1] }))) {
      assert.ok(Date.now() < deadline, 'preparation timed out');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(
      await call('audio.queueNext', {
        path: paths[1],
        session,
        duration: 999,
        token: extension,
        history: info('auto'),
      }),
      true,
    );
    heard.length = 0;
    await call('audio.resume', { session });
    let snapshot: { status: string; session_id: number; path: string };
    do {
      await new Promise((resolve) => setTimeout(resolve, 20));
      snapshot = await call('audio.snapshot');
      assert.ok(Date.now() < deadline, 'playback timed out');
    } while (snapshot.status !== 'ended');
    assert.equal(snapshot.path, paths[1]);
    assert.ok(snapshot.session_id > session);
    assert.equal(heard.filter((event) => event.name === 'audio:advanced').length, 1);
    assert.equal(heard.filter((event) => event.name === 'audio:ended').length, 1);
    const actual = (await call<number[]>('audio.captureRead')).slice(240 * 2);
    assert.ok(actual.length >= expected.length);
    for (let index = 960; index < expected.length; index++)
      assert.ok(
        Math.abs(actual[index]! - expected[index]!) < 0.000001,
        `${extension}: PCM differs at sample ${index}: ${actual[index]} != ${expected[index]}`,
      );
    assert.ok(actual.slice(expected.length).every((sample) => sample === 0));
    const history = await call<{
      play_events: { session_id: number; listened_ms: number; end_reason: string }[];
    }>('history.export');
    const rows = history.play_events.filter(
      (row) => row.session_id === session || row.session_id === snapshot.session_id,
    );
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => row.end_reason === 'completed'));
    assert.ok(
      Math.abs(rows.reduce((sum, row) => sum + row.listened_ms, 0) - expected.length / 96) < 2,
    );
    await call('audio.stop');
  }
});

await test('gapless: cancellation, stale requests and repeated same-track sessions', async (t) => {
  const events: { name: string; payload: unknown }[] = [];
  const player = new LocalCore(
    executable,
    join(root, 'gapless-controls'),
    (name, payload) => events.push({ name, payload }),
    true,
  );
  t.after(() => player.close());
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  const path = join(root, 'gapless-music', 'gapless-0.wav');
  await call('history.setEnabled', { enabled: true });
  const prepare = async () => {
    const deadline = Date.now() + 3000;
    while (!(await call<boolean>('audio.prepare', { path }))) {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  let session = await call<number>('audio.beginLoad');
  await call('audio.load', { path, session });
  await prepare();
  assert.equal(await call('audio.queueNext', { path, session, token: 'cancel' }), true);
  assert.equal(await call('audio.queueNext', { path: '', session, token: '' }), true);
  await call('audio.resume', { session });
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.equal(events.filter((event) => event.name === 'audio:advanced').length, 0);
  assert.equal((await call<{ status: string }>('audio.snapshot')).status, 'ended');
  await call('audio.stop');
  session = await call<number>('audio.beginLoad');
  await call('audio.load', { path, session });
  await prepare();
  assert.equal(await call('audio.queueNext', { path, session, token: 'repeat-1' }), true);
  assert.equal(await call('audio.queueNext', { path: '', session: session - 1, token: '' }), false);
  events.length = 0;
  await call('audio.resume', { session });
  for (let repeat = 1; repeat <= 2; repeat++) {
    const deadline = Date.now() + 3000;
    while (events.filter((event) => event.name === 'audio:advanced').length < repeat) {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const snapshot = await call<{ session_id: number; path: string }>('audio.snapshot');
    assert.equal(snapshot.path, path);
    assert.ok(snapshot.session_id > session);
    session = snapshot.session_id;
    if (repeat === 1) {
      await prepare();
      assert.equal(await call('audio.queueNext', { path, session, token: 'repeat-2' }), true);
    }
  }
  assert.equal(events.filter((event) => event.name === 'audio:ended').length, 0);
  await call('audio.stop');
  assert.equal(
    (await call<{ play_events: unknown[] }>('history.export')).play_events.length,
    2,
    'both unconfirmed repeats must be recorded',
  );
});

await test('gapless: failed current seek silences output and cancels the queued track', async (t) => {
  const events: string[] = [];
  const player = new LocalCore(
    executable,
    join(root, 'gapless-seek-failure'),
    (name) => events.push(name),
    true,
  );
  t.after(() => player.close());
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  const path = join(nested, '测试.wav');
  await call('audio.captureStart');
  const session = await call<number>('audio.beginLoad');
  await call('audio.play', { path, session });
  const deadline = Date.now() + 3000;
  while (!(await call<boolean>('audio.prepare', { path }))) {
    assert.ok(Date.now() < deadline);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  await call('audio.queueNext', { path, session, token: 'seek-failure' });
  await assert.rejects(call('audio.seek', { position: 1e200, session }), /timestamp range/);
  assert.equal((await call<{ status: string }>('audio.snapshot')).status, 'paused');
  assert.ok(events.includes('audio:next-cleared'));
  await call('audio.captureRead');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(await call('audio.captureRead'), []);
  assert.ok(!events.includes('audio:advanced'));
});

await test('gapless: late queue is rejected and advancement history uses confirmation-time context', async (t) => {
  const events: { name: string; payload: unknown }[] = [];
  const player = new LocalCore(
    executable,
    join(root, 'gapless-late-history'),
    (name, payload) => events.push({ name, payload }),
    true,
  );
  t.after(() => player.close());
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  const path = join(nested, '测试.wav');
  await call('library.addFolder', { folder: nested });
  await call('history.setEnabled', { enabled: true });
  const prepare = async () => {
    const deadline = Date.now() + 3000;
    while (!(await call<boolean>('audio.prepare', { path }))) {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  let session = await call<number>('audio.beginLoad');
  await call('audio.play', { path, session, position: 3.95 });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal((await call<{ status: string }>('audio.snapshot')).status, 'ended');
  await prepare();
  assert.equal(await call('audio.queueNext', { path, session, token: 'too-late' }), false);
  await call('audio.stop');
  session = await call<number>('audio.beginLoad');
  await call('audio.load', { path, session, position: 3.9 });
  await prepare();
  await call('audio.queueNext', {
    path,
    session,
    token: 'confirm',
    metadata: { path },
    queue_index: 1,
  });
  await call('audio.resume', { session });
  const deadline = Date.now() + 3000;
  while (!events.some((event) => event.name === 'audio:advanced')) {
    assert.ok(Date.now() < deadline);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const advanced = events.find((event) => event.name === 'audio:advanced')!.payload as {
    session_id: number;
    metadata: { path: string };
  };
  assert.equal(advanced.metadata.path, path);
  const history = {
    trigger: 'auto',
    end_reason: 'switch',
    context_type: 'album',
    context_ref: 'changed-at-playback',
    user_queued: false,
    shuffle: true,
    repeat_mode: 'all',
  };
  assert.equal(
    await call('audio.confirmAdvance', { session: session, token: 'confirm', history }),
    false,
  );
  assert.equal(
    await call('audio.confirmAdvance', { session: advanced.session_id, token: 'confirm', history }),
    true,
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  await call('audio.stop');
  const rows = await call<{ play_events: { context_ref: string; listened_ms: number }[] }>(
    'history.export',
  );
  assert.equal(rows.play_events.length, 1);
  assert.equal(rows.play_events[0]!.context_ref, 'changed-at-playback');
  assert.ok(rows.play_events[0]!.listened_ms > 0);
});

await test('gapless: native history survives missing confirmation, stop, replacement and shutdown', async () => {
  for (const action of ['stop', 'load', 'shutdown', 'end']) {
    const data = join(root, `gapless-unconfirmed-${action}`);
    let advanced = 0;
    let player = new LocalCore(
      executable,
      data,
      (name, payload) => {
        if (name === 'audio:advanced') advanced = (payload as { session_id: number }).session_id;
      },
      true,
    );
    const call = <T>(
      method: LocalMethod | InternalLocalMethod,
      args: Record<string, unknown> = {},
    ) => player.invoke(method, args) as Promise<T>;
    try {
      const path = join(nested, '测试.wav');
      await call('library.addFolder', { folder: nested });
      await call('history.setEnabled', { enabled: true });
      const session = await call<number>('audio.beginLoad');
      await call('audio.load', { path, session, position: 3.9 });
      const deadline = Date.now() + 3000;
      while (!(await call<boolean>('audio.prepare', { path }))) {
        assert.ok(Date.now() < deadline);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await call('audio.queueNext', { path, session, token: 'unconfirmed', metadata: { path } });
      await call('audio.resume', { session });
      while (!advanced) {
        assert.ok(Date.now() < deadline);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const slim = await call<Record<string, unknown>>('audio.snapshot');
      assert.equal('metadata' in slim, false);
      assert.equal('token' in slim, false);
      if (action === 'end') {
        await call('audio.seek', { session: advanced, position: 3.95 });
        await new Promise((resolve) => setTimeout(resolve, 200));
        assert.equal((await call<{ status: string }>('audio.snapshot')).status, 'ended');
      } else if (action === 'stop') {
        await call('audio.stop');
        assert.equal(
          await call('audio.confirmAdvance', { session: advanced, token: 'unconfirmed' }),
          false,
        );
      } else if (action === 'load') {
        const replacement = await call<number>('audio.beginLoad');
        await call('audio.load', { path, session: replacement });
      } else {
        await player.close();
        player = new LocalCore(executable, data, () => {}, true);
      }
      const history = await call<{
        play_events: { session_id: number; listened_ms: number; end_reason: string }[];
      }>('history.export');
      assert.equal(history.play_events.length, 1, action);
      assert.equal(history.play_events[0]!.session_id, advanced);
      assert.ok(history.play_events[0]!.listened_ms > 0);
      assert.ok(history.play_events[0]!.end_reason);
    } finally {
      await player.close();
    }
  }
});

await test('gapless: failed initial load emits no paused state for the new session', async (t) => {
  const states: { session_id: number; status: string }[] = [];
  const player = new LocalCore(
    executable,
    join(root, 'gapless-failed-load'),
    (name, payload) => {
      if (name === 'audio:state-changed')
        states.push(payload as { session_id: number; status: string });
    },
    true,
  );
  t.after(() => player.close());
  const session = (await player.invoke('audio.beginLoad')) as number;
  await assert.rejects(
    player.invoke('audio.load', { path: join(nested, '测试.wav'), session, position: 1e200 }),
    /timestamp range/,
  );
  assert.ok(!states.some((state) => state.session_id === session));
});

await test('crossfade: captured equal-power gains, overlap length and short-track cap', async (t) => {
  let advanced: { session_id: number; position: number; path: string } | undefined;
  const player = new LocalCore(
    executable,
    join(root, 'crossfade'),
    (name, payload) => {
      if (name === 'audio:advanced') advanced = payload as typeof advanced;
    },
    true,
  );
  t.after(() => player.close());
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  const paths = [0.2, 0.6].map((value) => {
    const path = join(root, `crossfade-${value}.wav`);
    ffmpeg([
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=${value}|${value}:s=48000:d=1`,
      '-c:a',
      'pcm_f32le',
      '-y',
      path,
    ]);
    return path;
  });
  await call('audio.captureStart');
  for (const seconds of [1, 12]) {
    await call('audio.setCrossfade', { seconds });
    advanced = undefined;
    await call('audio.captureRead');
    const session = await call<number>('audio.beginLoad');
    await call('audio.load', { path: paths[0], session });
    const deadline = Date.now() + 5000;
    while (!(await call<boolean>('audio.prepare', { path: paths[1] }))) {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await call('audio.queueNext', {
      path: paths[1],
      session,
      token: String(seconds),
    });
    await call('audio.resume', { session });
    const adoptionDeadline = Date.now() + 1500;
    while (!advanced) {
      assert.ok(Date.now() < adoptionDeadline);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const incoming = advanced as { session_id: number; position: number; path: string };
    assert.equal(incoming.path, paths[1]);
    assert.ok(incoming.position < 0.2, 'UI session must advance at the beginning of the overlap');
    let status = '';
    while (status !== 'ended') {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 10));
      status = (await call<{ status: string }>('audio.snapshot')).status;
    }
    const samples = (await call<number[]>('audio.captureRead')).slice(240 * 2);
    assert.ok(samples.length >= 72000 * 2);
    for (let frame = 480; frame < 72000; frame++) {
      const progress = (frame - 24000) / 23999;
      const expected =
        frame < 24000
          ? 0.2
          : frame >= 48000
            ? 0.6
            : 0.2 * Math.cos((Math.PI * progress) / 2) + 0.6 * Math.sin((Math.PI * progress) / 2);
      assert.ok(
        Math.abs(samples[frame * 2]! - expected) < 0.00001,
        `crossfade ${seconds}s differs at frame ${frame}`,
      );
      assert.equal(samples[frame * 2], samples[frame * 2 + 1]);
    }
    assert.ok(samples.slice(72000 * 2).every((value) => value === 0));
    await call('audio.stop');
  }
});

await test('crossfade: early session ownership preserves outgoing history and seek targets incoming audio', async (t) => {
  const info = {
    trigger: 'auto',
    context_type: null,
    context_ref: null,
    user_queued: false,
    shuffle: false,
    repeat_mode: 'off',
  };
  for (const interrupt of [false, true]) {
    let advanced = 0;
    const player = new LocalCore(
      executable,
      join(root, `crossfade-history-${interrupt}`),
      (name, payload) => {
        if (name === 'audio:advanced') advanced = (payload as { session_id: number }).session_id;
      },
      true,
    );
    t.after(() => player.close());
    const call = <T>(
      method: LocalMethod | InternalLocalMethod,
      args: Record<string, unknown> = {},
    ) => player.invoke(method, args) as Promise<T>;
    const first = join(root, 'crossfade-0.2.wav');
    const second = join(root, 'crossfade-0.6.wav');
    await call('history.setEnabled', { enabled: true });
    const session = await call<number>('audio.beginLoad');
    await call('audio.setCrossfade', { seconds: 1 });
    await call('audio.load', { path: first, session, history: info });
    const deadline = Date.now() + 5000;
    while (!(await call<boolean>('audio.prepare', { path: second }))) {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await call('audio.queueNext', {
      path: second,
      session,
      token: 'overlap',
      history: info,
    });
    await call('audio.resume', { session });
    while (!advanced) {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    if (interrupt) {
      await call('audio.seek', { session: advanced, position: 0.1 });
      const snapshot = await call<{ path: string; session_id: number }>('audio.snapshot');
      assert.equal(snapshot.path, second);
      assert.equal(snapshot.session_id, advanced);
    }
    while ((await call<{ status: string }>('audio.snapshot')).status !== 'ended') {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const history = await call<{
      play_events: { session_id: number; listened_ms: number; end_reason: string }[];
    }>('history.export');
    const old = history.play_events.find((row) => row.session_id === session)!;
    const next = history.play_events.find((row) => row.session_id === advanced)!;
    assert.equal(old.end_reason, 'completed');
    assert.equal(next.end_reason, 'completed');
    if (interrupt) assert.ok(old.listened_ms >= 490 && old.listened_ms < 900);
    else {
      assert.equal(old.listened_ms, 1000);
      assert.equal(next.listened_ms, 1000);
    }
    await player.close();
  }
});

await test('crossfade: invalid duration preserves both queued and prepared audio', async (t) => {
  const player = new LocalCore(executable, join(root, 'crossfade-invalid'), () => {}, true);
  t.after(() => player.close());
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  const first = join(root, 'crossfade-0.2.wav'),
    second = join(root, 'crossfade-0.6.wav');
  const session = await call<number>('audio.beginLoad');
  await call('audio.load', { path: first, session });
  const prepare = async (path: string) => {
    const deadline = Date.now() + 3000;
    while (!(await call<boolean>('audio.prepare', { path }))) {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  await prepare(second);
  await call('audio.queueNext', { path: second, session, token: 'preserved' });
  await prepare(first);
  for (const crossfade of [-1, 13, 'invalid', null]) {
    await assert.rejects(
      call('audio.setCrossfade', { seconds: crossfade }),
      /Crossfade|type_error/,
    );
    assert.equal(await call('audio.prepare', { path: first }), true);
  }
  await call('audio.resume', { session });
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal((await call<{ path: string }>('audio.snapshot')).path, second);
});

await test('crossfade: tail history respects skip, exit, disable and clear', async () => {
  const info = {
    trigger: 'auto',
    context_type: null,
    context_ref: null,
    user_queued: false,
    shuffle: false,
    repeat_mode: 'off',
  };
  for (const action of ['next', 'exit', 'off', 'clear']) {
    const data = join(root, `crossfade-tail-${action}`);
    let advanced = 0;
    let player = new LocalCore(
      executable,
      data,
      (name, payload) => {
        if (name === 'audio:advanced') advanced = (payload as { session_id: number }).session_id;
      },
      true,
    );
    const call = <T>(
      method: LocalMethod | InternalLocalMethod,
      args: Record<string, unknown> = {},
    ) => player.invoke(method, args) as Promise<T>;
    try {
      const first = join(root, 'crossfade-0.2.wav'),
        second = join(root, 'crossfade-0.6.wav');
      await call('history.setEnabled', { enabled: true });
      const session = await call<number>('audio.beginLoad');
      await call('audio.setCrossfade', { seconds: 1 });
      await call('audio.load', { path: first, session, history: info });
      const deadline = Date.now() + 4000;
      while (!(await call<boolean>('audio.prepare', { path: second }))) {
        assert.ok(Date.now() < deadline);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      await call('audio.queueNext', {
        path: second,
        session,
        token: 'tail',
        history: info,
      });
      await call('audio.resume', { session });
      while (!advanced) {
        assert.ok(Date.now() < deadline);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      type History = {
        play_events: { session_id: number; end_reason: string; listened_ms: number }[];
      };
      let stoppedAt = 0;
      if (action === 'next') {
        const replacement = await call<number>('audio.beginLoad');
        await call('audio.load', { path: first, session: replacement });
      } else if (action === 'exit') {
        await player.close();
        player = new LocalCore(executable, data, () => {}, true);
      } else if (action === 'off') {
        await call('history.setEnabled', { enabled: false });
        await call('audio.snapshot');
        const row = (await call<History>('history.export')).play_events.find(
          (row) => row.session_id === session,
        )!;
        assert.equal(row.end_reason, 'history_off');
        stoppedAt = row.listened_ms;
        await new Promise((resolve) => setTimeout(resolve, 1100));
      } else {
        await call('history.clear');
        await call('audio.snapshot');
        await new Promise((resolve) => setTimeout(resolve, 1100));
      }
      const history = await call<History>('history.export');
      const old = history.play_events.find((row) => row.session_id === session);
      if (action === 'clear') assert.equal(old, undefined);
      else {
        assert.equal(
          old?.end_reason,
          action === 'exit' ? 'app_exit' : action === 'off' ? 'history_off' : 'completed',
        );
        assert.ok(old.listened_ms >= 490 && old.listened_ms < 950);
        if (action === 'off') assert.equal(old.listened_ms, stoppedAt);
      }
    } finally {
      await player.close();
    }
  }
});

await test('crossfade: equal-power mix limits peaks and releases smoothly after overlap', async (t) => {
  const file = join(root, 'crossfade-peak.wav');
  ffmpeg(['-f', 'lavfi', '-i', 'aevalsrc=0.9|0.9:s=48000:d=1', '-c:a', 'pcm_f32le', '-y', file]);
  const player = new LocalCore(executable, join(root, 'crossfade-peak'), () => {}, true);
  t.after(() => player.close());
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  await call('audio.captureStart');
  const session = await call<number>('audio.beginLoad');
  await call('audio.setCrossfade', { seconds: 1 });
  await call('audio.load', { path: file, session });
  const deadline = Date.now() + 4000;
  while (!(await call<boolean>('audio.prepare', { path: file }))) {
    assert.ok(Date.now() < deadline);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await call('audio.queueNext', { path: file, session, token: 'peak' });
  await call('audio.resume', { session });
  while ((await call<{ status: string }>('audio.snapshot')).status !== 'ended') {
    assert.ok(Date.now() < deadline);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const pcm = (await call<number[]>('audio.captureRead')).slice(240 * 2);
  assert.ok(pcm.every((sample) => Math.abs(sample) <= 1.000001));
  assert.ok(Math.abs(pcm[36000 * 2]! - 1) < 0.00001);
  for (let frame = 47990; frame <= 48010; frame++)
    assert.ok(
      Math.abs(pcm[frame * 2]! - pcm[(frame - 1) * 2]!) < 0.001,
      'limiter must continue releasing across the transition boundary',
    );
});

await test('crossfade: live duration changes and quality-style reload keep a five-second transition', async (t) => {
  for (const [extension, codec] of [
    ['wav', 'pcm_f32le'],
    ['mp3', 'libmp3lame'],
  ]) {
    const first = join(root, `timeline-first.${extension}`),
      second = join(root, `timeline-next.${extension}`);
    for (const file of [first, second])
      ffmpeg([
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=293:sample_rate=48000:duration=14',
        '-ac',
        '2',
        '-c:a',
        codec!,
        '-y',
        file,
      ]);
    let advanced:
      | { path: string; transition: { seconds: number; requested_seconds: number } }
      | undefined;
    let cancelled = false;
    const player = new LocalCore(
      executable,
      join(root, `timeline-${extension}`),
      (name, payload) => {
        if (name === 'audio:advanced') advanced = payload as typeof advanced;
        if (name === 'audio:next-cleared') cancelled = true;
      },
      true,
    );
    t.after(() => player.close());
    const call = <T>(
      method: LocalMethod | InternalLocalMethod,
      args: Record<string, unknown> = {},
    ) => player.invoke(method, args) as Promise<T>;
    const session = await call<number>('audio.beginLoad');
    await call('audio.load', { path: first, session, position: 8, duration: 999 });
    const deadline = Date.now() + 6000;
    while (!(await call<boolean>('audio.prepare', { path: second }))) {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await call('audio.queueNext', { path: second, session, token: 'timeline', duration: 999 });
    await call('audio.resume', { session });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await call('audio.setCrossfade', { seconds: 5 });
    const before = await call<{ position: number }>('audio.snapshot');
    // A same-session quality reload inherits native settings and keeps the queued decoder.
    await call('audio.load', { path: first, session, position: before.position, duration: 999 });
    assert.equal(cancelled, false);
    await call('audio.resume', { session });
    while (!advanced) {
      assert.ok(Date.now() < deadline, 'timeline transition did not start');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const transition = advanced;
    assert.equal(transition.path, second);
    assert.equal(transition.transition.requested_seconds, 5);
    assert.ok(
      Math.abs(transition.transition.seconds - 5) < 0.01,
      `${extension}: transition was shortened by the original two-second buffer`,
    );
    await player.close();
  }
});

await test('crossfade: post-volume limiter leaves low-volume overlap uncompressed', async (t) => {
  const file = join(root, 'crossfade-quiet.wav');
  ffmpeg(['-f', 'lavfi', '-i', 'aevalsrc=0.9|0.9:s=48000:d=1', '-c:a', 'pcm_f32le', '-y', file]);
  const player = new LocalCore(executable, join(root, 'crossfade-quiet'), () => {}, true);
  t.after(() => player.close());
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  await call('audio.captureStart');
  await call('audio.setVolume', { volume: 0.3 });
  await call('audio.setCrossfade', { seconds: 1 });
  const session = await call<number>('audio.beginLoad');
  await call('audio.load', { path: file, session });
  const deadline = Date.now() + 4000;
  while (!(await call<boolean>('audio.prepare', { path: file }))) {
    assert.ok(Date.now() < deadline);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await call('audio.queueNext', { path: file, session, token: 'quiet' });
  await call('audio.resume', { session });
  while ((await call<{ status: string }>('audio.snapshot')).status !== 'ended') {
    assert.ok(Date.now() < deadline);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const pcm = (await call<number[]>('audio.captureRead')).slice(240 * 2);
  for (let frame = 480; frame < 72000; frame++) {
    const angle = (((frame - 24000) / 23999) * Math.PI) / 2;
    const expected =
      frame < 24000 || frame >= 48000 ? 0.27 : 0.27 * (Math.cos(angle) + Math.sin(angle));
    assert.ok(Math.abs(pcm[frame * 2]! - expected) < 0.00001, 'low-volume mix was attenuated');
  }
});

await test('crossfade: one-sided starvation and early outgoing EOF keep available audio playing', async (t) => {
  const wav = (seconds: number, value: number) => {
    const bytes = Buffer.alloc(44 + seconds * 48000 * 8);
    bytes.write('RIFF', 0);
    bytes.writeUInt32LE(bytes.length - 8, 4);
    bytes.write('WAVEfmt ', 8);
    bytes.writeUInt32LE(16, 16);
    bytes.writeUInt16LE(3, 20);
    bytes.writeUInt16LE(2, 22);
    bytes.writeUInt32LE(48000, 24);
    bytes.writeUInt32LE(48000 * 8, 28);
    bytes.writeUInt16LE(8, 32);
    bytes.writeUInt16LE(32, 34);
    bytes.write('data', 36);
    bytes.writeUInt32LE(bytes.length - 44, 40);
    for (let offset = 44; offset < bytes.length; offset += 4) bytes.writeFloatLE(value, offset);
    return bytes;
  };
  const local = join(root, 'starvation-local.wav');
  writeFileSync(local, wav(14, 0.4));
  for (const scenario of ['incoming', 'outgoing', 'early-eof', 'automix-outgoing']) {
    await t.test(scenario, async (t) => {
      const source = wav(14, 0.4);
      // FFmpeg probes several seconds of WAV before exposing the decoder.
      const cut = 44 + Math.round((scenario === 'incoming' ? 5.5 : 7.2) * 48000) * 8;
      const gate = Promise.withResolvers<void>();
      let requests = 0;
      // A seekable response lets probing finish before the gate stalls actual PCM reads.
      const server = createServer((request, response) => {
        ++requests;
        const start = Number(/^bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0);
        response.writeHead(206, {
          'Content-Type': 'audio/wav',
          // The truncated body must close the connection, rather than wait for keep-alive
          // timeout before FFmpeg can observe the outgoing stream ending.
          ...(scenario === 'early-eof' ? { Connection: 'close' } : {}),
          'Content-Length': source.length - start,
          'Content-Range': `bytes ${start}-${source.length - 1}/${source.length}`,
        });
        response.write(source.subarray(start, Math.max(start, cut)));
        let cursor = Math.max(start, cut);
        // Keep the HTTP request alive without filling another decoder packet.
        const heartbeat = setInterval(() => {
          if (cursor < source.length) response.write(source.subarray(cursor, ++cursor));
        }, 1000);
        response.on('close', () => clearInterval(heartbeat));
        void gate.promise.then(() => {
          clearInterval(heartbeat);
          response.end(
            source.subarray(cursor, scenario === 'early-eof' ? 44 + 7.4 * 48000 * 8 : undefined),
          );
        });
      });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const url = `http://127.0.0.1:${address.port}/gated`;
      let retired = false;
      let advanced: { session_id: number; transition: { seconds: number } } | undefined;
      const player = new LocalCore(
        executable,
        join(root, `starvation-${scenario}`),
        (name, payload) => {
          if (name === 'audio:advanced') advanced = payload as typeof advanced;
          if (name === 'audio:retired') retired = true;
        },
        true,
      );
      t.after(async () => {
        gate.resolve();
        server.closeAllConnections();
        server.close();
        await player.close();
      });
      const call = <T>(
        method: LocalMethod | InternalLocalMethod,
        args: Record<string, unknown> = {},
      ) => player.invoke(method, args) as Promise<T>;
      const smart = scenario === 'automix-outgoing';
      if (smart) await call('audio.setAutoMix', { enabled: true });
      else await call('audio.setCrossfade', { seconds: 7 });
      await call('audio.captureStart');
      const session = await call<number>('audio.beginLoad');
      await call('audio.load', {
        path: scenario === 'incoming' ? local : url,
        session,
        duration: 14,
      });
      const next = scenario === 'incoming' ? url : local;
      const deadline = Date.now() + 25000;
      while (!(await call<boolean>('audio.prepare', { path: next }))) {
        assert.ok(Date.now() < deadline, 'gated decoder preparation timed out');
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      await call('audio.queueNext', { path: next, session, token: scenario, duration: 14 });
      if (smart) {
        assert.equal(
          await call('audio.setMixPlan', {
            session,
            token: scenario,
            a_start: 6,
            b_entry: 0,
            duration: 6,
            handover: 2,
            announce: 0.25,
            incoming_gain: 1,
            lead_beat: true,
            lead_body: false,
            clock_a: [
              [0, 6],
              [6, 12],
            ],
            clock_b: [
              [0, 0],
              [6, 6],
            ],
            band_knots: [
              [0, 1, 1, 1, 0, 0, 0],
              [0.1, 1, 1, 1, 1, 1, 1],
              [5.9, 1, 1, 1, 1, 1, 1],
              [6, 0, 0, 0, 1, 1, 1],
            ],
          }),
          true,
        );
      }
      await call('audio.resume', { session });
      while (!advanced) {
        assert.ok(Date.now() < deadline, 'gated transition never started');
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      if (scenario === 'incoming')
        assert.ok(
          advanced.transition.seconds > 5.3 && advanced.transition.seconds < 5.6,
          'overlap must fit buffered PCM',
        );
      else if (!smart)
        assert.ok(advanced.transition.seconds > 6.9, 'test must begin before actual EOF is known');
      await call('audio.captureRead');
      if (scenario === 'early-eof') {
        gate.resolve();
        while (!retired) {
          assert.ok(Date.now() < deadline, 'truncated outgoing stream was not retired at EOF');
          await call('audio.captureRead');
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        await call('audio.captureRead');
      }
      const wait =
        scenario === 'incoming' ? 3 : scenario === 'early-eof' ? 0.25 : smart ? 1.7 : 1.3;
      const chunks: number[][] = [];
      let captured = 0;
      // Null-backend callbacks do not advance in lockstep with wall time. Measure the
      // window in captured frames so scheduler jitter cannot move or shorten it.
      while (captured < Math.round(wait * 48000) * 2) {
        assert.ok(Date.now() < deadline, 'capture did not reach the starvation window');
        const chunk = await call<number[]>('audio.captureRead');
        chunks.push(chunk);
        captured += chunk.length;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const pcm = chunks.flat();
      if (smart) {
        assert.ok(retired, 'an exhausted beat-matched deck must retire before it can refill');
        assert.ok(pcm[0]! > 0.7, 'both decks were audible before starvation');
        assert.ok(pcm.at(-2)! < 0.45, 'only the incoming deck remains after starvation');
        for (let i = 2; i < pcm.length; i += 2)
          assert.ok(Math.abs(pcm[i]! - pcm[i - 2]!) < 0.02, 'outgoing starvation caused a step');
      }
      // Past the gate, the available side must still reach the device at full gain.
      for (
        // After retirement allow the 10 ms gain recovery plus 5 ms limiter lookahead.
        let frame = scenario === 'early-eof' ? 720 : Math.round((wait - 0.3) * 48000);
        frame < Math.round((wait - (scenario === 'early-eof' ? 0.01 : 0.1)) * 48000);
        frame++
      ) {
        assert.ok(pcm.length > frame * 2, 'capture ended before the starvation window');
        assert.ok(
          pcm[frame * 2]! > 0.35,
          `${scenario}: available audio was muted at frame ${frame}: ${pcm[frame * 2]}, captured ${pcm.length / 2} frames`,
        );
      }
      assert.ok(requests >= 1);
      if (scenario === 'early-eof') {
        assert.ok(retired, 'truncated outgoing stream was not retired at EOF');
        await call('audio.seek', { session: advanced.session_id, position: 13.9 });
        while ((await call<{ status: string }>('audio.snapshot')).status !== 'ended') {
          assert.ok(Date.now() < deadline, 'early EOF left the transition stuck');
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
      }
    });
  }
});

await test('transitions: pause, resume, seek, volume and manual replacement use click-free ramps', async (t) => {
  const file = join(root, 'ramp.wav');
  ffmpeg(['-f', 'lavfi', '-i', 'aevalsrc=0.4|0.4:s=48000:d=3', '-c:a', 'pcm_f32le', '-y', file]);
  const player = new LocalCore(executable, join(root, 'ramps'), () => {}, true);
  t.after(() => player.close());
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  const wait = () => new Promise((resolve) => setTimeout(resolve, 40));
  await call('audio.captureStart');
  let session = await call<number>('audio.beginLoad');
  await call('audio.play', { path: file, session });
  await wait();
  await call('audio.pause', { session });
  await call('audio.resume', { session });
  await wait();
  await call('audio.setVolume', { volume: 0.3 });
  await wait();
  await call('audio.setVolume', { volume: 1 });
  await wait();
  await call('audio.seek', { session, position: 0.1 });
  await wait();
  session = await call<number>('audio.beginLoad');
  await call('audio.play', { path: file, session });
  await wait();
  await call('audio.stop');
  const pcm = await call<number[]>('audio.captureRead');
  assert.ok(pcm.length > 8000);
  assert.ok(Math.max(...pcm) > 0.39);
  for (let i = 2; i < pcm.length; i += 2)
    assert.ok(Math.abs(pcm[i]! - pcm[i - 2]!) < 0.001, `operation cut waveform at frame ${i / 2}`);
  assert.equal(pcm.at(-1), 0);
});

await test('volume balance measures a track once and applies its level from the start', async (t) => {
  const file = join(root, 'volume-balance.wav');
  ffmpeg([
    '-f',
    'lavfi',
    '-i',
    'aevalsrc=0.4*sin(2*PI*1000*t)|0.4*sin(2*PI*1000*t):s=48000:d=3',
    '-c:a',
    'pcm_f32le',
    '-y',
    file,
  ]);
  const player = new LocalCore(executable, join(root, 'volume-balance'), () => {}, true);
  t.after(() => player.close());
  await player.invoke('audio.captureStart');
  await player.invoke('audio.setVolumeBalance', { enabled: true });
  // Another connection holds the write lock throughout: the measurement cannot be stored yet,
  // and the replay must still use it.
  const { DatabaseSync } = await import('node:sqlite');
  // The core may still be writing its startup state.
  const database = new DatabaseSync(join(root, 'volume-balance', 'library.sqlite3'), {
    timeout: 5000,
  });
  database.exec('BEGIN IMMEDIATE');
  const unlock = () => {
    if (database.isOpen) {
      database.exec('ROLLBACK');
      database.close();
    }
  };
  t.after(unlock);
  const waitForPeak = async (minimum: number, maximum: number) => {
    const deadline = Date.now() + 2500;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 70));
      const samples = (await player.invoke('audio.captureRead')) as number[];
      const peak = samples.reduce((value, sample) => Math.max(value, Math.abs(sample)), 0);
      if (minimum <= peak && peak <= maximum) return;
    }
    assert.fail(`Expected a PCM peak between ${minimum} and ${maximum}`);
  };
  // Unmeasured, the first play keeps its level steady while it is measured on the way.
  const first = await player.invoke('audio.beginLoad');
  await player.invoke('audio.play', { path: file, session: first });
  await waitForPeak(0.38, 0.42);
  const deadline = Date.now() + 6000;
  while (((await player.invoke('audio.snapshot')) as { status: string }).status !== 'ended') {
    if (Date.now() > deadline) assert.fail('The first play did not end');
    await new Promise((resolve) => setTimeout(resolve, 70));
  }
  await player.invoke('audio.captureRead');
  // About -8.6 LUFS, brought to -16 LUFS: 0.4 * 10^(-7.4 / 20).
  const session = await player.invoke('audio.beginLoad');
  await player.invoke('audio.play', { path: file, session });
  await waitForPeak(0.15, 0.19);
  const before = (await player.invoke('audio.snapshot')) as { position: number };
  await player.invoke('audio.setVolumeBalance', { enabled: false });
  await waitForPeak(0.38, 0.42);
  const after = (await player.invoke('audio.snapshot')) as {
    session_id: number;
    position: number;
  };
  assert.equal(after.session_id, session);
  assert.ok(after.position > before.position);
  unlock();
});

await test('volume balance keys loudness by the source actually played', async (t) => {
  const file = join(root, 'volume-balance-source.wav');
  ffmpeg([
    '-f',
    'lavfi',
    '-i',
    'aevalsrc=0.1*sin(2*PI*1000*t)|0.1*sin(2*PI*1000*t):s=48000:d=3',
    '-c:a',
    'pcm_f32le',
    '-y',
    file,
  ]);
  const player = new LocalCore(executable, join(root, 'volume-balance-source'), () => {}, true);
  t.after(() => player.close());
  const call = (method: string, args: Record<string, unknown> = {}) =>
    player.invoke(method as LocalMethod, args);
  // A loud stereo master was measured for this song; the library average is -16.6 LUFS.
  await call('loudness.set', {
    key: 'online://qq/song#M800song.mp3',
    stamp: '',
    lufs: -8.6,
    peak: 0.4,
  });
  await call('loudness.set', {
    key: 'online://qq/other#M800other.mp3',
    stamp: '',
    lufs: -24.6,
    peak: 0.1,
  });
  await call('audio.captureStart');
  await call('audio.setVolumeBalance', { enabled: true });
  const peakOf = async (loudnessKey: string, platformLoudness?: { lufs: number; peak: number }) => {
    const session = await call('audio.beginLoad');
    await call('audio.play', {
      path: file,
      session,
      identity: loudnessKey.slice(0, loudnessKey.indexOf('#')),
      loudness_key: loudnessKey,
      platform_loudness: platformLoudness,
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    await call('audio.captureRead');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const samples = (await call('audio.captureRead')) as number[];
    return samples.reduce((value, sample) => Math.max(value, Math.abs(sample)), 0);
  };
  // The same song from another file is unmeasured: the typical level asks for no boost.
  const unmeasured = await peakOf('online://qq/song#F000song.flac');
  assert.ok(unmeasured > 0.09 && unmeasured < 0.11, `unmeasured source peak ${unmeasured}`);
  // Its own measured file is turned down to -16 LUFS: 0.1 * 10^(-7.4 / 20).
  const measured = await peakOf('online://qq/song#M800song.mp3');
  assert.ok(measured > 0.035 && measured < 0.05, `measured source peak ${measured}`);
  // A local measurement takes precedence over platform data for the same source version.
  const measuredWithPlatform = await peakOf('online://qq/song#M800song.mp3', {
    lufs: -16,
    peak: 1,
  });
  assert.ok(
    measuredWithPlatform > 0.035 && measuredWithPlatform < 0.05,
    `measured source peak ${measuredWithPlatform}`,
  );
  // A different source uses the platform level and the same -16 LUFS target.
  const platform = await peakOf('online://qq/song#F000song.flac', { lufs: -10, peak: 1 });
  assert.ok(platform > 0.047 && platform < 0.054, `platform source peak ${platform}`);
  // +6 dB would exceed the -1 dB peak ceiling. The resulting gain is about +1.5 dB.
  const limited = await peakOf('online://qq/song#F000song.flac', { lufs: -22, peak: 0.75 });
  assert.ok(limited > 0.115 && limited < 0.125, `peak-limited source peak ${limited}`);
  const fallback = await peakOf('online://qq/song#M800song.mp3');
  assert.ok(fallback > 0.035 && fallback < 0.05, `fallback source peak ${fallback}`);

  // Finish decoding an online version that initially had only a platform estimate.
  const key = 'online://netease/song#song.flac@new';
  const estimate = { lufs: -10, peak: 1 };
  const firstPlay = await peakOf(key, estimate);
  assert.ok(firstPlay > 0.047 && firstPlay < 0.054, `first play peak ${firstPlay}`);
  const deadline = Date.now() + 6000;
  while (!((await call('loudness.get', { key })) as { measured?: boolean }).measured) {
    assert.ok(Date.now() < deadline, 'Playback did not store a local measurement');
    await new Promise((resolve) => setTimeout(resolve, 70));
  }
  const replay = await peakOf(key, estimate);
  assert.ok(replay > 0.145 && replay < 0.18, `replay peak ${replay}`);
});

await test('a measurement that cannot be stored does not stop later ones', async (t) => {
  const file = join(root, 'volume-balance-busy.wav');
  ffmpeg([
    '-f',
    'lavfi',
    '-i',
    'aevalsrc=0.1*sin(2*PI*1000*t)|0.1*sin(2*PI*1000*t):s=48000:d=1',
    '-c:a',
    'pcm_f32le',
    '-y',
    file,
  ]);
  const directory = join(root, 'volume-balance-busy');
  const core = new LocalCore(executable, directory, () => {}, true);
  t.after(() => core.close());
  const call = <T>(method: string, args: Record<string, unknown> = {}) =>
    core.invoke(method as LocalMethod, args) as Promise<T>;
  await call('audio.setVolumeBalance', { enabled: true });
  // One measurement answered shows the loudness thread has opened the library.
  await call('loudness.measure', { key: 'online://qq/ready#M800ready.mp3@1', path: file });
  const { DatabaseSync } = await import('node:sqlite');
  const database = new DatabaseSync(join(directory, 'library.sqlite3'), { timeout: 5000 });
  database.exec('BEGIN IMMEDIATE');
  const unlock = () => {
    if (database.isOpen) {
      database.exec('ROLLBACK');
      database.close();
    }
  };
  t.after(unlock);
  // Held until the library gives up waiting: this measurement cannot be stored, and says so.
  await assert.rejects(
    call('loudness.measure', { key: 'online://qq/first#M800first.mp3@1', path: file }),
  );
  unlock();
  const key = 'online://qq/second#M800second.mp3@1';
  await call('loudness.measure', { key, path: file });
  assert.equal((await call<{ measured?: boolean }>('loudness.get', { key })).measured, true);
});

await test('a prefetched online file is measured ahead of playback', async (t) => {
  const file = join(root, 'volume-balance-prefetch.wav');
  ffmpeg([
    '-f',
    'lavfi',
    '-i',
    'aevalsrc=0.1*sin(2*PI*1000*t)|0.1*sin(2*PI*1000*t):s=48000:d=3',
    '-c:a',
    'pcm_f32le',
    '-y',
    file,
  ]);
  const core = new LocalCore(executable, join(root, 'volume-balance-prefetch'), () => {}, true);
  t.after(() => core.close());
  const call = (method: string, args: Record<string, unknown> = {}) =>
    core.invoke(method as LocalMethod, args);
  type Level = { lufs?: number; measured?: boolean };
  const key = 'online://qq/next#M800next.mp3@1';
  await assert.rejects(call('loudness.measure', { key: file, path: file }));
  // With balance off, the job is answered without measuring.
  await call('audio.setVolumeBalance', { enabled: false });
  await call('loudness.measure', { key, path: file });
  assert.notEqual(((await call('loudness.get', { key })) as Level).measured, true);
  // Otherwise it is answered once measured: until then the caller keeps the file.
  await call('audio.setVolumeBalance', { enabled: true });
  await call('loudness.measure', { key, path: file });
  const level = (await call('loudness.get', { key })) as Level;
  assert.equal(level.measured, true);
  // A 1 kHz tone at 0.1 in both channels measures about -20 LUFS.
  assert.ok(Math.abs(level.lufs! + 20) < 1, `measured ${level.lufs} LUFS`);
});

await test('a queued track takes a measurement that finishes before it starts', async (t) => {
  const tone = (name: string, amplitude: number, seconds: number) => {
    const file = join(root, name);
    ffmpeg([
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=${amplitude}*sin(2*PI*1000*t)|${amplitude}*sin(2*PI*1000*t):s=48000:d=${seconds}`,
      '-c:a',
      'pcm_f32le',
      '-y',
      file,
    ]);
    return file;
  };
  const current = tone('volume-balance-queued-current.wav', 0.1, 1);
  const next = tone('volume-balance-queued-next.wav', 0.4, 3);
  const events: string[] = [];
  const player = new LocalCore(
    executable,
    join(root, 'volume-balance-queued'),
    (name) => events.push(name),
    true,
  );
  t.after(() => player.close());
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  const key = 'online://qq/queued#M800queued.mp3@1';
  await call('audio.captureStart');
  await call('audio.setVolumeBalance', { enabled: true });
  const session = await call<number>('audio.beginLoad');
  await call('audio.load', { path: current, session });
  const deadline = Date.now() + 3000;
  while (!(await call<boolean>('audio.prepare', { path: next }))) {
    assert.ok(Date.now() < deadline);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  // A queued track can start with a platform level while a local measurement is in flight.
  assert.equal(
    await call('audio.queueNext', {
      path: next,
      session,
      token: 'queued',
      loudness_key: key,
      platform_loudness: { lufs: -16, peak: 1 },
    }),
    true,
  );
  // The download is measured in the background meanwhile; the queued track then takes it.
  // Answered once stored, so the measurement is in the database by now.
  await call('loudness.measure', { key, path: next });
  assert.equal((await call<{ measured?: boolean }>('loudness.get', { key })).measured, true);
  // The audio thread hands stored measurements to the queued track on its next pass (every
  // 10-30 ms).
  await new Promise((resolve) => setTimeout(resolve, 200));
  await call('audio.captureRead');
  await call('audio.resume', { session });
  const advanced = Date.now() + 4000;
  while (!events.includes('audio:advanced')) {
    assert.ok(Date.now() < advanced, 'the queued track did not start');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await new Promise((resolve) => setTimeout(resolve, 400));
  // Everything since resuming, its first frames included: no louder start that glides down.
  const samples = await call<number[]>('audio.captureRead');
  const peak = samples.reduce((value, sample) => Math.max(value, Math.abs(sample)), 0);
  // Measured at about -8 LUFS (0.1 measures -20), brought to -16 LUFS: 0.4 * 10^(-8 / 20).
  assert.ok(peak > 0.14 && peak < 0.18, `queued track peak ${peak}`);
});

await test('every version of an online source keeps its measurement, in any finishing order', async (t) => {
  const tone = (name: string, seconds: number) => {
    const file = join(root, name);
    ffmpeg([
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=0.1*sin(2*PI*1000*t)|0.1*sin(2*PI*1000*t):s=48000:d=${seconds}`,
      '-c:a',
      'pcm_f32le',
      '-y',
      file,
    ]);
    return file;
  };
  const slow = readFileSync(tone('volume-balance-order-slow.wav', 1));
  const old = tone('volume-balance-order-old.wav', 1);
  const played = tone('volume-balance-order-new.wav', 1);
  // Keeps the loudness thread busy while both results arrive.
  const platform = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Length': String(slow.length) });
    response.write(slow.subarray(0, 4096));
    setTimeout(() => response.end(slow.subarray(4096)), 3500);
  });
  platform.listen(0, '127.0.0.1');
  await once(platform, 'listening');
  t.after(() => platform.close());
  const { port } = platform.address() as { port: number };
  const core = new LocalCore(executable, join(root, 'volume-balance-order'), () => {}, true);
  t.after(() => core.close());
  const call = <T>(method: string, args: Record<string, unknown> = {}) =>
    core.invoke(method as LocalMethod, args) as Promise<T>;
  const source = 'online://qq/song#M800song.mp3@';
  await call('audio.setVolumeBalance', { enabled: true });
  // Jobs are answered when done, so these wait behind the slow one without holding up the test.
  const slowJob = call('loudness.measure', {
    key: 'online://qq/slow#M800slow.mp3@1',
    path: `http://127.0.0.1:${port}/slow-stream`,
  });
  // The prefetched old version is handed over, then the replaced file is played through.
  const oldJob = call('loudness.measure', { key: `${source}old`, path: old });
  const session = await call<number>('audio.beginLoad');
  await call('audio.play', {
    path: played,
    session,
    identity: 'online://qq/song',
    loudness_key: `${source}new`,
  });
  const { DatabaseSync } = await import('node:sqlite');
  const versions = (prefix = source) => {
    const database = new DatabaseSync(join(root, 'volume-balance-order', 'library.sqlite3'), {
      readOnly: true,
    });
    try {
      return (
        database
          .prepare('SELECT key FROM loudness WHERE key LIKE ? ORDER BY key')
          .all(`${prefix}%`) as {
          key: string;
        }[]
      ).map((row) => row.key);
    } finally {
      database.close();
    }
  };
  await Promise.all([slowJob, oldJob]);
  // The old version's job finished after the played one was stored; both are kept.
  assert.deepEqual(versions(), [`${source}new`, `${source}old`]);

  // The other way round: the old version starts playing, then the new one is prefetched and
  // measured first. The old playback finishing later leaves it in place.
  const other = 'online://qq/other#M800other.mp3@';
  const replay = await call<number>('audio.beginLoad');
  await call('audio.play', {
    path: played,
    session: replay,
    identity: 'online://qq/other',
    loudness_key: `${other}old`,
  });
  await call('loudness.measure', { key: `${other}new`, path: old });
  assert.deepEqual(versions(other), [`${other}new`]);
  // The old playback has finished and been measured by now.
  await new Promise((resolve) => setTimeout(resolve, 2000));
  assert.deepEqual(versions(other), [`${other}new`, `${other}old`]);

  // A version already measured (here by an earlier run) survives another version measured later.
  const cached = 'online://qq/cached#M800cached.mp3@';
  await call('loudness.set', { key: `${cached}new`, stamp: '', lufs: -9, peak: 0.5 });
  const busy = 'online://qq/busy#M800busy.mp3@1';
  await Promise.all([
    call('loudness.measure', { key: busy, path: `http://127.0.0.1:${port}/slow-stream` }),
    call('loudness.measure', { key: `${cached}old`, path: old }),
  ]);
  assert.deepEqual(versions(cached), [`${cached}new`, `${cached}old`]);
});

await test('online library songs are not measured as files', async (t) => {
  const directory = join(root, 'volume-balance-online-library');
  const { DatabaseSync } = await import('node:sqlite');
  const rows = () => {
    const database = new DatabaseSync(join(directory, 'library.sqlite3'), { readOnly: true });
    try {
      return (
        database.prepare('SELECT key FROM loudness ORDER BY key').all() as { key: string }[]
      ).map((row) => row.key);
    } finally {
      database.close();
    }
  };
  const core = new LocalCore(executable, directory, () => {}, true);
  t.after(() => core.close());
  const call = (method: string, args: Record<string, unknown> = {}) =>
    core.invoke(method as LocalMethod, args);
  await call('library.registerOnline', {
    song: {
      title: 'Online',
      artist: 'Artist',
      album: 'Album',
      duration: 10,
      path: 'online://qq/libraryMid',
      online: { provider: 'qq', id: 'libraryMid' },
    },
  });
  await call('audio.setVolumeBalance', { enabled: true });
  // The background thread has had its chance to pick the online song up.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.deepEqual(rows(), []);
});

await test('loudness measured from replaced content is not saved', async (t) => {
  const file = join(root, 'volume-balance-replaced.wav');
  const write = (seconds: number) =>
    ffmpeg([
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=0.2|0.2:s=48000:d=${seconds}`,
      '-c:a',
      'pcm_f32le',
      '-y',
      file,
    ]);
  write(1);
  const library = new LocalCore(executable, join(root, 'volume-balance-replaced'), () => {}, true);
  t.after(() => library.close());
  const call = (method: string, args: Record<string, unknown> = {}) =>
    library.invoke(method as LocalMethod, args);
  const before = (await call('loudness.get', { key: file })) as { stamp: string };
  // The old content was loud; the rest of the library is quiet.
  await call('loudness.set', { key: file, stamp: before.stamp, lufs: -8, peak: 0.2 });
  await call('loudness.set', {
    key: 'online://qq/quiet#M800quiet.mp3@1:',
    stamp: '',
    lufs: -20,
    peak: 0.1,
  });
  // The file is replaced while the old content is being measured.
  write(2);
  // The outdated measurement no longer counts towards the typical level either.
  const replaced = (await call('loudness.get', { key: file })) as {
    lufs: number;
    measured: boolean;
  };
  assert.equal(replaced.measured, false);
  assert.equal(replaced.lufs, -20);
  assert.equal(
    await call('loudness.set', { key: file, stamp: before.stamp, lufs: -20, peak: 0.2 }),
    false,
  );
  assert.notEqual(
    ((await call('loudness.get', { key: file })) as { measured?: boolean }).measured,
    true,
  );
  const current = (await call('loudness.get', { key: file })) as { stamp: string };
  assert.equal(
    await call('loudness.set', { key: file, stamp: current.stamp, lufs: -20, peak: 0.2 }),
    true,
  );
  assert.equal(
    ((await call('loudness.get', { key: file })) as { measured?: boolean }).measured,
    true,
  );
});

await test('only the current version of an online source shapes the typical level', async (t) => {
  const library = new LocalCore(executable, join(root, 'volume-balance-versions'), () => {}, true);
  t.after(() => library.close());
  const call = (method: string, args: Record<string, unknown> = {}) =>
    library.invoke(method as LocalMethod, args);
  // The platform replaced the file under the same name; the new version was measured later.
  // Versions are encoded into the key, since an ETag may itself contain '@'.
  const version = (etag: string) =>
    `online://qq/song#F000song.flac@${encodeURIComponent(`100:"${etag}"`)}`;
  await call('loudness.set', {
    key: version('old@shard'),
    stamp: '',
    lufs: -8,
    peak: 0.4,
  });
  await call('loudness.set', {
    key: 'online://qq/quiet#F000quiet.flac@1',
    stamp: '',
    lufs: -20,
    peak: 0.1,
  });
  type Level = { lufs: number; measured: boolean };
  // Before the new version is measured, no version of its own source shapes its estimate.
  const first = (await call('loudness.get', { key: version('new@shard') })) as Level;
  assert.equal(first.measured, false);
  assert.equal(first.lufs, -20);
  await call('loudness.set', {
    key: version('new@shard'),
    stamp: '',
    lufs: -14,
    peak: 0.1,
  });
  // Once it is, the old version leaves the typical level of every other song as well.
  const typical = (await call('loudness.get', { key: 'online://qq/new#F000new.flac@1' })) as Level;
  assert.equal(typical.measured, false);
  assert.equal(typical.lufs, -17);
  // Measured again, the old version is the latest write of its source and counts instead.
  await call('loudness.set', { key: version('old@shard'), stamp: '', lufs: -10, peak: 0.4 });
  const rewritten = (await call('loudness.get', {
    key: 'online://qq/new#F000new.flac@1',
  })) as Level;
  assert.equal(rewritten.lufs, -15);
  // Each version still answers for itself.
  assert.equal(((await call('loudness.get', { key: version('new@shard') })) as Level).lufs, -14);
});

await test('a local file unavailable while measured is measured again once it is back', async (t) => {
  const file = join(root, 'volume-balance-offline.wav');
  ffmpeg(['-f', 'lavfi', '-i', 'aevalsrc=0.2|0.2:s=48000:d=1', '-c:a', 'pcm_f32le', '-y', file]);
  const data = join(root, 'volume-balance-offline');
  const library = new LocalCore(executable, data, () => {}, true);
  t.after(() => library.close());
  const call = (method: string, args: Record<string, unknown> = {}) =>
    library.invoke(method as LocalMethod, args);
  const { DatabaseSync } = await import('node:sqlite');
  const rows = () => {
    const database = new DatabaseSync(join(data, 'library.sqlite3'), { readOnly: true });
    try {
      return (
        database.prepare('SELECT count(*) AS n FROM loudness WHERE key=?').get(file) as {
          n: number;
        }
      ).n;
    } finally {
      database.close();
    }
  };
  // The file is moved away while measured: the failure is recorded against its absence.
  renameSync(file, `${file}.away`);
  const away = (await call('loudness.get', { key: file })) as { stamp: string };
  assert.equal(
    await call('loudness.set', { key: file, stamp: away.stamp, lufs: null, peak: null }),
    true,
  );
  // While it stays away, the cleanup keeps the record, so it is not retried in a loop.
  await call('loudness.cleanup');
  assert.equal(rows(), 1);
  // Back again, the record goes and the song is pending once more.
  renameSync(`${file}.away`, file);
  await call('loudness.cleanup');
  assert.equal(rows(), 0);
});

await test('transitions: three short tracks preserve PCM and history while older delay tags drain', async (t) => {
  for (const seconds of [0.301, 0.309]) {
    const files = [0, 1, 2].map((i) => join(root, `short-${seconds}-${i}.wav`));
    for (const file of files)
      ffmpeg([
        '-f',
        'lavfi',
        '-i',
        `aevalsrc=0.2|0.2:s=48000:d=${seconds}`,
        '-c:a',
        'pcm_f32le',
        '-y',
        file,
      ]);
    let advances = 0;
    const player = new LocalCore(
      executable,
      join(root, `short-${seconds}`),
      (name) => {
        if (name === 'audio:advanced') advances++;
      },
      true,
    );
    t.after(() => player.close());
    const call = <T>(
      method: LocalMethod | InternalLocalMethod,
      args: Record<string, unknown> = {},
    ) => player.invoke(method, args) as Promise<T>;
    const info = {
      trigger: 'auto',
      context_type: null,
      context_ref: null,
      user_queued: false,
      shuffle: false,
      repeat_mode: 'off',
    };
    await call('history.setEnabled', { enabled: true });
    await call('audio.setCrossfade', { seconds: 1 });
    await call('audio.captureStart');
    const session = await call<number>('audio.beginLoad');
    await call('audio.load', { path: files[0], session, history: info });
    const deadline = Date.now() + 4000;
    const queue = async (index: number, session: number) => {
      while (!(await call<boolean>('audio.prepare', { path: files[index] }))) {
        assert.ok(Date.now() < deadline);
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
      await call('audio.queueNext', {
        path: files[index],
        session,
        token: String(index),
        history: info,
      });
    };
    await queue(1, session);
    // Warm the third decoder before starting the clock, so ASAN/slow disks do not
    // turn a retirement test into a test of whether preparation beats a short song.
    while (!(await call<boolean>('audio.prepare', { path: files[2] }))) {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    await call('audio.resume', { session });
    while (!advances) {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    await queue(2, (await call<{ session_id: number }>('audio.snapshot')).session_id);
    while ((await call<{ status: string }>('audio.snapshot')).status !== 'ended') {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    assert.equal(advances, 2);
    const pcm = (await call<number[]>('audio.captureRead')).slice(480 * 2);
    for (let frame = 960; frame < Math.round(seconds * 48000 * 1.8); frame++)
      assert.ok(pcm[frame * 2]! >= 0.199, `short track output dropped at ${frame}`);
    const history = await call<{ play_events: { end_reason: string; listened_ms: number }[] }>(
      'history.export',
    );
    assert.equal(history.play_events.length, 3);
    for (const row of history.play_events) {
      assert.equal(row.end_reason, 'completed');
      assert.ok(Math.abs(row.listened_ms - seconds * 1000) < 2);
    }
    await player.close();
  }
});

await test('crossfade: user seeks at or past the overlap start stay gapless until seeking back', async (t) => {
  for (const [extension, codec] of [
    ['wav', 'pcm_f32le'],
    ['mp3', 'libmp3lame'],
  ]) {
    const file = join(root, `seek-policy.${extension}`);
    ffmpeg([
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=293:sample_rate=48000:duration=1',
      '-ac',
      '2',
      '-c:a',
      codec!,
      '-y',
      file,
    ]);
    for (const action of ['before', 'boundary', 'after', 'back', 'reload']) {
      let advanced: { transition: { seconds: number } } | undefined;
      const player = new LocalCore(
        executable,
        join(root, `seek-policy-${extension}-${action}`),
        (name, payload) => {
          if (name === 'audio:advanced') advanced = payload as typeof advanced;
        },
        true,
      );
      t.after(() => player.close());
      const call = <T>(
        method: LocalMethod | InternalLocalMethod,
        args: Record<string, unknown> = {},
      ) => player.invoke(method, args) as Promise<T>;
      await call('audio.setCrossfade', { seconds: 0.4 });
      const session = await call<number>('audio.beginLoad');
      await call('audio.load', { path: file, session });
      const deadline = Date.now() + 5000;
      while (!(await call<boolean>('audio.prepare', { path: file }))) {
        assert.ok(Date.now() < deadline);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      await call('audio.queueNext', { path: file, session, token: action });
      const position = action === 'before' ? 0.55 : action === 'boundary' ? 0.6 : 0.8;
      await call('audio.seek', { session, position });
      if (action === 'back') await call('audio.seek', { session, position: 0.55 });
      if (action === 'reload') await call('audio.load', { path: file, session, position });
      await call('audio.resume', { session });
      while (!advanced) {
        assert.ok(Date.now() < deadline, `${extension}/${action}: no gapless or crossfade advance`);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      if (action === 'before' || action === 'back')
        assert.ok(
          Math.abs(advanced.transition.seconds - 0.4) < 0.01,
          `${extension}/${action}: normal overlap must be restored`,
        );
      else
        assert.equal(
          advanced.transition.seconds,
          0,
          `${extension}/${action}: seek must not trigger a shortened overlap`,
        );
      await player.close();
    }
  }
});
await test('output: same-rate rerouting preserves online decoders and the queued track', async (t) => {
  const heard: { name: string; payload: unknown }[] = [];
  const player = new LocalCore(
    executable,
    join(root, 'output-same-rate'),
    (name, payload) => heard.push({ name, payload }),
    true,
  );
  const source = join(root, 'output-same-rate.wav');
  ffmpeg(['-f', 'lavfi', '-i', 'aevalsrc=0.3|0.3:s=48000:d=1', '-y', source]);
  const bytes = readFileSync(source);
  let requests = 0;
  const platform = createServer((request, response) => {
    requests++;
    const start = Number(/^bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0);
    response.writeHead(206, {
      'Content-Range': `bytes ${start}-${bytes.length - 1}/${bytes.length}`,
      'Content-Length': String(bytes.length - start),
    });
    response.end(bytes.subarray(start));
  });
  t.after(async () => {
    await player.close();
    platform.closeAllConnections();
    await new Promise<void>((resolve) => platform.close(() => resolve()));
  });
  platform.listen(0, '127.0.0.1');
  await once(platform, 'listening');
  const address = platform.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}`;
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  const session = await call<number>('audio.beginLoad');
  await call('audio.load', { path: url + '/first', session });
  const deadline = Date.now() + 6000;
  while (!(await call<boolean>('audio.prepare', { path: url + '/next' }))) {
    assert.ok(Date.now() < deadline);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(
    await call('audio.queueNext', { path: url + '/next', session, token: 'same-rate' }),
    true,
  );
  await call('audio.resume', { session });
  await new Promise((resolve) => setTimeout(resolve, 150));
  const opens = requests;
  await call('audio.testOutput', { sample_rate: 48000, reroute: true });
  let snapshot: { status: string; path: string };
  do {
    snapshot = await call('audio.snapshot');
    assert.ok(Date.now() < deadline, 'queued playback did not end after same-rate rerouting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  } while (snapshot.status !== 'ended');
  assert.equal(snapshot.path, url + '/next');
  assert.equal(requests, opens, 'same-rate rerouting reopened an online stream');
  assert.equal(heard.filter((event) => event.name === 'audio:output-reset').length, 0);
  assert.equal(heard.filter((event) => event.name === 'audio:advanced').length, 1);
  assert.equal(heard.filter((event) => event.name === 'audio:next-cleared').length, 0);
  assert.equal(heard.filter((event) => event.name === 'audio:playback-error').length, 0);
});

await test('output: stopped rerouting and output selection stay closed until the next load', async (t) => {
  const player = new LocalCore(executable, join(root, 'output-stopped'), () => {}, true);
  t.after(() => player.close());
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  const path = join(nested, '测试.wav');
  const session = await call<number>('audio.beginLoad');
  await call('audio.play', { path, session });
  await call('audio.stop');
  await call('audio.testOutput', { sample_rate: 44100, reroute: true });
  assert.equal((await call<{ device_started: boolean }>('audio.testOutput')).device_started, false);
  assert.equal((await call<{ status: string }>('audio.snapshot')).status, 'idle');
  await call('audio.setOutput', { device: null });
  assert.equal((await call<{ device_started: boolean }>('audio.testOutput')).device_started, false);
  const next = await call<number>('audio.beginLoad');
  await call('audio.play', { path, session: next });
  assert.deepEqual(await call('audio.testOutput'), { sample_rate: 44100, device_started: true });
  await call('audio.stop');
  await call('audio.testOutput', { sample_rate: 96000, reroute: true });
  assert.equal((await call<{ device_started: boolean }>('audio.testOutput')).device_started, false);
  const last = await call<number>('audio.beginLoad');
  await call('audio.play', { path, session: last });
  assert.deepEqual(await call('audio.testOutput'), { sample_rate: 96000, device_started: true });
});

await test('output: changing sample rates during playback preserves progress, PCM, history and EOF', async (t) => {
  const source = join(root, 'output-rate-change.wav');
  ffmpeg([
    '-f',
    'lavfi',
    '-i',
    'aevalsrc=0.4|0.4:s=48000:d=1.2',
    '-c:a',
    'pcm_f32le',
    '-y',
    source,
  ]);
  for (const [initial, target, reroute, paused] of [
    [48000, 44100, false, false],
    [44100, 96000, true, false],
    [96000, 48000, false, false],
    [48000, 192000, true, true],
  ] as const) {
    const heard: { name: string; payload: unknown }[] = [];
    const player = new LocalCore(
      executable,
      join(root, `output-rate-${initial}-${target}`),
      (name, payload) => heard.push({ name, payload }),
      true,
    );
    t.after(() => player.close());
    const call = <T>(
      method: LocalMethod | InternalLocalMethod,
      args: Record<string, unknown> = {},
    ) => player.invoke(method, args) as Promise<T>;
    await call('audio.testOutput', { sample_rate: initial });
    await call('history.setEnabled', { enabled: true });
    await call('audio.captureStart');
    const session = await call<number>('audio.beginLoad');
    await call('audio.play', {
      path: source,
      session,
      duration: 1.2,
      history: {
        trigger: 'select',
        context_type: null,
        context_ref: null,
        user_queued: false,
        shuffle: false,
        repeat_mode: 'off',
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (paused) await call('audio.pause', { session });
    const before = await call<{ position: number }>('audio.snapshot');
    assert.ok(before.position > 0, 'rate switch must occur after real output');
    await call('audio.testOutput', { sample_rate: target, reroute });
    if (!reroute) await call('audio.setOutput', { device: null });
    const after = await call<{ position: number; status: string; session_id: number }>(
      'audio.snapshot',
    );
    assert.equal(after.session_id, session);
    assert.equal(after.status, paused ? 'paused' : 'playing');
    assert.ok(
      Math.abs(after.position - before.position) < 0.1,
      'output rebuild moved the playhead',
    );
    assert.deepEqual(await call('audio.testOutput'), { sample_rate: target, device_started: true });
    await call('audio.captureRead');
    if (paused) await call('audio.resume', { session });
    const deadline = Date.now() + 4000;
    let snapshot: { position: number; status: string };
    do {
      await new Promise((resolve) => setTimeout(resolve, 10));
      snapshot = await call('audio.snapshot');
      assert.ok(Date.now() < deadline, `output rebuild ${initial}->${target} did not drain to EOF`);
    } while (snapshot.status !== 'ended');
    assert.ok(Math.abs(snapshot.position - 1.2) < 0.002);
    const pcm = await call<number[]>('audio.captureRead');
    assert.ok(pcm.length > target, 'new device produced too few PCM frames');
    assert.ok(pcm.every((sample) => Number.isFinite(sample) && Math.abs(sample) <= 1));
    assert.ok(
      pcm.some((sample) => Math.abs(sample - 0.4) < 0.00001),
      'rebuild lost the audio',
    );
    assert.equal(heard.filter((event) => event.name === 'audio:ended').length, 1);
    assert.equal(heard.filter((event) => event.name === 'audio:output-error').length, 0);
    assert.equal(heard.filter((event) => event.name === 'audio:playback-error').length, 0);
    const history = await call<{
      play_events: { session_id: number; listened_ms: number; end_reason: string }[];
    }>('history.export');
    const row = history.play_events.find((row) => row.session_id === session);
    assert.ok(row);
    assert.equal(row.end_reason, 'completed');
    assert.ok(Math.abs(row.listened_ms - 1200) < 40, 'rate switch corrupted listened duration');
    await player.close();
  }
});
await test('output: rerouting waits for the backend restart before rebuilding', async (t) => {
  const events: string[] = [];
  const player = new LocalCore(
    executable,
    join(root, 'output-restart-window'),
    (name) => events.push(name),
    true,
  );
  t.after(() => player.close());
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  const session = await call<number>('audio.beginLoad');
  await call('audio.play', { path: join(nested, '测试.wav'), session });
  await call('audio.testOutput', { sample_rate: 96000, reroute: true, suspend_reroute: true });
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.deepEqual(await call('audio.testOutput'), { sample_rate: 48000, device_started: false });
  assert.equal(events.filter((name) => name === 'audio:output-reset').length, 0);
  assert.equal((await call<{ status: string }>('audio.snapshot')).status, 'playing');
  await assert.rejects(call('audio.setOutput', { device: null }), /still rerouting/);
  await call('audio.testOutput', { resume_reroute: true });
  assert.deepEqual(await call('audio.testOutput'), { sample_rate: 96000, device_started: true });
  assert.equal(events.filter((name) => name === 'audio:output-reset').length, 1);
});

await test('output: idle selection validates opening without starting and rolls back failures', async (t) => {
  const player = new LocalCore(executable, join(root, 'output-idle-validation'), () => {}, true);
  t.after(() => player.close());
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  await call('audio.setOutput', { device: null });
  assert.equal((await call<{ device_started: boolean }>('audio.testOutput')).device_started, false);
  const previous = await call('audio.output');
  const devices = await call<{ id: string }[]>('audio.outputs');
  assert.ok(devices[0]);
  await call('audio.testOutput', { fail_open: true });
  await assert.rejects(call('audio.setOutput', { device: devices[0].id }), /cannot be opened/);
  assert.deepEqual(await call('audio.output'), previous);
  assert.equal((await call<{ status: string }>('audio.snapshot')).status, 'idle');
  assert.equal((await call<{ device_started: boolean }>('audio.testOutput')).device_started, false);
  await call('audio.testOutput', { fail_open: false });
  const session = await call<number>('audio.beginLoad');
  await call('audio.play', { path: join(nested, '测试.wav'), session });
  assert.equal((await call<{ status: string }>('audio.snapshot')).status, 'playing');
});

await test('output: stale-device synchronization failures never poison subsequent opens', async (t) => {
  const player = new LocalCore(executable, join(root, 'output-release-failure'), () => {}, true);
  t.after(() => player.close());
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  const path = join(nested, '测试.wav');
  let session = await call<number>('audio.beginLoad');
  await call('audio.play', { path, session });
  await call('audio.stop');
  await call('audio.testOutput', { fail_release: true, sample_rate: 44100, reroute: true });
  await call('audio.testOutput', { fail_open: true });
  session = await call<number>('audio.beginLoad');
  await assert.rejects(call('audio.play', { path, session }), /cannot be opened/);
  await call('audio.testOutput', { fail_open: false });
  session = await call<number>('audio.beginLoad');
  await call('audio.play', { path, session });
  assert.deepEqual(await call('audio.testOutput'), { sample_rate: 44100, device_started: true });
  await call('audio.testOutput', { sample_rate: 96000 });
  await call('audio.setOutput', { device: null });
  assert.deepEqual(await call('audio.testOutput'), { sample_rate: 96000, device_started: true });
  await call('audio.stop');
  // Simulate a late backend restart after the user has already stopped playback.
  await call('audio.testOutput', { resume_reroute: true, reroute: true });
  assert.equal((await call<{ device_started: boolean }>('audio.testOutput')).device_started, false);
  session = await call<number>('audio.beginLoad');
  await call('audio.play', { path, session });
  assert.equal((await call<{ status: string }>('audio.snapshot')).status, 'playing');
});

await test('output: failed backend restart times out and permits manual recovery', async (t) => {
  for (const failOpen of [false, true]) {
    const events: string[] = [];
    const player = new LocalCore(
      executable,
      join(root, `output-restart-timeout-${failOpen}`),
      (name) => events.push(name),
      true,
    );
    t.after(() => player.close());
    const call = <T>(
      method: LocalMethod | InternalLocalMethod,
      args: Record<string, unknown> = {},
    ) => player.invoke(method, args) as Promise<T>;
    const session = await call<number>('audio.beginLoad');
    await call('audio.play', { path: join(nested, '测试.wav'), session });
    await call('audio.testOutput', {
      sample_rate: 48000,
      reroute: true,
      suspend_reroute: true,
      fail_open: failOpen,
      fail_release: true,
    });
    const deadline = Date.now() + 3500;
    while (!events.includes(failOpen ? 'audio:output-error' : 'audio:output-reset')) {
      assert.ok(Date.now() < deadline, 'failed restart was never rebuilt after its timeout');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const snapshot = await call<{
      session_id: number;
      status: string;
      output_unavailable: boolean;
    }>('audio.snapshot');
    assert.equal(snapshot.session_id, session);
    assert.equal(snapshot.status, failOpen ? 'paused' : 'playing');
    assert.equal(snapshot.output_unavailable, failOpen);
    if (failOpen) {
      await call('audio.testOutput', { fail_open: false, sample_rate: 96000 });
      await call('audio.setOutput', { device: null });
      await call('audio.resume', { session });
      assert.deepEqual(await call('audio.testOutput'), {
        sample_rate: 96000,
        device_started: true,
      });
      assert.equal((await call<{ status: string }>('audio.snapshot')).status, 'playing');
    }
    await player.close();
  }
});

await test('output: format changes without a reroute notification rebuild playing and paused output', async (t) => {
  const source = join(root, 'output-property-change.wav');
  ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=14', '-y', source]);
  for (const paused of [false, true]) {
    const events: string[] = [];
    const player = new LocalCore(
      executable,
      join(root, `output-format-property-${paused}`),
      (name) => events.push(name),
      true,
    );
    t.after(() => player.close());
    const call = <T>(
      method: LocalMethod | InternalLocalMethod,
      args: Record<string, unknown> = {},
    ) => player.invoke(method, args) as Promise<T>;
    const session = await call<number>('audio.beginLoad');
    await call('audio.play', { path: source, session });
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (paused) await call('audio.pause', { session });
    let resets = 0;
    for (const rate of [44100, 96000, 96000, 48000]) {
      const before = await call<{ position: number }>('audio.snapshot');
      // The Windows property change invalidates the old client without a rerouted event.
      await call('audio.testOutput', {
        sample_rate: rate,
        format_changed: true,
        suspend_reroute: true,
        fail_release: true,
      });
      const deadline = Date.now() + 3000;
      while (events.filter((name) => name === 'audio:output-reset').length <= resets) {
        assert.ok(Date.now() < deadline, 'format change was not recovered');
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      resets++;
      assert.deepEqual(await call('audio.testOutput'), { sample_rate: rate, device_started: true });
      const after = await call<{ status: string; position: number; session_id: number }>(
        'audio.snapshot',
      );
      assert.equal(after.session_id, session);
      assert.equal(after.status, paused ? 'paused' : 'playing');
      assert.ok(Math.abs(after.position - before.position) < 0.1);
    }
    if (paused) await call('audio.resume', { session });
    await call('audio.seek', { session, position: 13.8 });
    const deadline = Date.now() + 3000;
    while ((await call<{ status: string }>('audio.snapshot')).status !== 'ended') {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(events.filter((name) => name === 'audio:output-error').length, 0);
    assert.equal(events.filter((name) => name === 'audio:output-reset').length, 4);
    await player.close();
  }
});

await test('output: an invalidated stopped client is reopened before decoding the next track', async (t) => {
  const player = new LocalCore(executable, join(root, 'output-invalid-stopped'), () => {}, true);
  t.after(() => player.close());
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  const path = join(nested, '测试.wav');
  let session = await call<number>('audio.beginLoad');
  await call('audio.play', { path, session });
  await call('audio.stop');
  await call('audio.testOutput', { fail_restart: true });
  session = await call<number>('audio.beginLoad');
  await call('audio.play', { path, session });
  assert.deepEqual(await call('audio.testOutput'), { sample_rate: 48000, device_started: true });
  assert.equal((await call<{ status: string }>('audio.snapshot')).status, 'playing');
});

await test('output: preparation before a format check preserves the live device until tick rebuilds it', async (t) => {
  const events: string[] = [];
  const player = new LocalCore(
    executable,
    join(root, 'output-prepare-format'),
    (name) => events.push(name),
    true,
  );
  t.after(() => player.close());
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    player.invoke(method, args) as Promise<T>;
  const path = join(nested, '测试.wav');
  const session = await call<number>('audio.beginLoad');
  await call('audio.play', { path, session });
  await new Promise((resolve) => setTimeout(resolve, 100));
  const before = await call<{ position: number }>('audio.snapshot');
  // Deliver preparation after the format change but before the command thread's next tick.
  // The response is captured before tick; prepare must still be using the original output.
  assert.deepEqual(
    await call('audio.testOutput', {
      sample_rate: 96000,
      format_changed: true,
      prepare_path: path,
    }),
    { sample_rate: 48000, device_started: true },
  );
  assert.deepEqual(await call('audio.testOutput'), { sample_rate: 96000, device_started: true });
  const after = await call<{ session_id: number; position: number; status: string }>(
    'audio.snapshot',
  );
  assert.equal(after.session_id, session);
  assert.equal(after.status, 'playing');
  assert.ok(Math.abs(after.position - before.position) < 0.1);
  assert.equal(events.filter((name) => name === 'audio:output-reset').length, 1);
  const deadline = Date.now() + 6000;
  while ((await call<{ status: string }>('audio.snapshot')).status !== 'ended') {
    assert.ok(
      Date.now() < deadline,
      'preparation during a format change left PCM or limiter frames stuck',
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(events.filter((name) => name === 'audio:ended').length, 1);
  assert.equal(events.filter((name) => name === 'audio:playback-error').length, 0);
});
