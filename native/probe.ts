/* oxlint-disable */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
const { LocalCore } = await import(pathToFileURL(resolve('src/main/local-core.ts')).href);
const win = process.platform === 'win32';
const root = mkdtempSync(resolve('build/probe-'));
const file = join(root, 'a.wav');
const frames = 48000 * 6,
  wav = Buffer.alloc(44 + frames * 4);
wav.write('RIFF', 0);
wav.writeUInt32LE(36 + frames * 4, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(2, 22);
wav.writeUInt32LE(48000, 24);
wav.writeUInt32LE(192000, 28);
wav.writeUInt16LE(4, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(frames * 4, 40);
for (let i = 0; i < frames; i++) {
  const v = Math.round(9000 * Math.sin(i * 0.0288));
  wav.writeInt16LE(v, 44 + i * 4);
  wav.writeInt16LE(v, 46 + i * 4);
}
writeFileSync(file, wav);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now();
const pulses: { t: number; n: number }[] = [];
const core = new LocalCore(
  resolve('build/native/release/cerise-core' + (win ? '.exe' : '')),
  join(root, 'db'),
  (name: string, p: any) => {
    if (name === 'audio:pulse') pulses.push({ t: now(), n: p.reports.length });
  },
  true,
);
const call = (m: string, a = {}) => core.invoke(m, a) as Promise<any>;
const fmt = (xs: number[]) => xs.map((x) => x.toFixed(0)).join(' ');
const begun: number[] = [],
  exportMs: number[] = [];
const first: number[] = [],
  firstMove: number[] = [],
  off: number[] = [],
  call1: number[] = [];
for (let i = 0; i < 8; i++) {
  const session = await call('audio.beginLoad');
  await call('audio.load', {
    path: file,
    session,
    duration: 6,
    history: {
      trigger: 'select',
      context_type: 'album',
      context_ref: 'a',
      user_queued: false,
      shuffle: false,
      repeat_mode: 'off',
      end_reason: 'switch',
      expected_session: 0,
    },
  });
  await call('audio.setReactive', { enabled: false });
  await call('audio.seek', { position: 1 });
  let t = now();
  await call('audio.resume');
  await call('audio.setReactive', { enabled: true });
  call1.push(now() - t);
  t = now();
  pulses.length = 0;
  while (!pulses.length && now() - t < 1000) await wait(2);
  first.push(now() - t);
  const p0 = (await call('audio.snapshot')).position;
  t = now();
  while ((await call('audio.snapshot')).position === p0 && now() - t < 1000) await wait(2);
  firstMove.push(now() - t);
  await wait(200);
  await call('history.setEnabled', { enabled: false });
  t = now();
  let row: any;
  do {
    row = (await call('history.export')).play_events.at(-1);
    if (row?.end_reason !== 'history_off') await wait(2);
  } while (row?.end_reason !== 'history_off' && now() - t < 1000);
  off.push(now() - t);
  t = now();
  await call('history.export');
  exportMs.push(now() - t);
  const count = (await call('history.export')).play_events.length;
  await call('history.setEnabled', { enabled: true });
  t = now();
  while ((await call('history.export')).play_events.length === count && now() - t < 1000)
    await wait(2);
  begun.push(now() - t);
}
{
  const session = await call('audio.beginLoad');
  await call('audio.play', { path: file, session, duration: 6 });
  await wait(500);
  const p = (await call('audio.snapshot')).position,
    t = now();
  await wait(1500);
  const q = (await call('audio.snapshot')).position;
  console.log('clock speed:', (((q - p) * 1000) / (now() - t)).toFixed(3));
  const steps: number[] = [];
  let last = q,
    at = now();
  while (steps.length < 30) {
    const x = (await call('audio.snapshot')).position;
    if (x !== last) {
      steps.push(now() - at);
      last = x;
      at = now();
    }
    await wait(1);
  }
  console.log('position update gaps ms:', fmt(steps));
}
console.log('history begun ms:', fmt(begun));
console.log('history.export ms:', fmt(exportMs));
const late: number[] = [];
for (let i = 0; i < 15; i++) {
  const t = now();
  await wait(30);
  late.push(now() - t);
}
console.log('node 30 ms timer:', fmt(late));
await call('audio.resume').catch(() => {});
pulses.length = 0;
await wait(1000);
const gaps = pulses.slice(1).map((p, i) => p.t - pulses[i].t);
console.log('resume+enable ms:', fmt(call1));
console.log('first pulse ms:', fmt(first));
console.log('position step ms:', fmt(firstMove));
console.log('history_off ms:', fmt(off));
console.log('pulse gaps ms:', fmt(gaps));
await core.close();
