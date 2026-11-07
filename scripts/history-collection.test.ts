import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { registerHooks } from 'node:module';
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/'))
      return next(
        pathToFileURL(resolve('src/renderer/src', specifier.slice(2) + '.ts')).href,
        context,
      );
    return next(specifier, context);
  },
});
const services = (await import(
  pathToFileURL(resolve('src/renderer/src/services/localService.ts')).href
)) as {
  invokeLocal: (method: string, args?: Record<string, unknown>) => Promise<unknown>;
  setHistoryContext: (read: () => Record<string, unknown>) => void;
};
type Event = { event_id: string; type: string; data: Record<string, unknown> };
const activity = (await import(
  pathToFileURL(resolve('src/renderer/src/services/activityService.ts')).href
)) as {
  activityRecorder: () => Promise<
    (type: string, data: Record<string, unknown>, eventId?: string) => Promise<void>
  >;
  flushActivities: () => Promise<void>;
  resetActivityCollection: () => void;
};
hooks.deregister();
function bridge(invoke: (method: string, args: Record<string, unknown>) => Promise<unknown>) {
  (globalThis as unknown as { window: unknown }).window = { cerise: { local: { invoke } } };
}
await test('history lookup failure cannot gate edits; deletion does not prefetch contents', async () => {
  const calls: { method: string; args: Record<string, unknown> }[] = [];
  bridge((method, args) => {
    calls.push({ method, args });
    if (method.startsWith('history.')) return Promise.reject(new Error('history unavailable'));
    return Promise.resolve(true);
  });
  services.setHistoryContext(() => ({ page: 'search', playback_session: 7 }));
  assert.equal(await services.invokeLocal('library.toggleFavorite', { id: 3 }), true);
  assert.equal(await services.invokeLocal('library.deletePlaylist', { id: 2 }), true);
  assert.deepEqual(
    calls.map((call) => call.method),
    ['library.toggleFavorite', 'library.deletePlaylist'],
  );
  assert.equal((calls[0]!.args.interaction as { page: string }).page, 'search');
  assert.equal(Object.hasOwn(calls[0]!.args.interaction as object, 'args'), false);
  const ids = [1234567, 2345678];
  await services.invokeLocal('library.batchToggleFavorite', { ids, isFavorite: true });
  assert.deepEqual(calls.at(-1)!.args.ids, ids);
  assert.equal(JSON.stringify(calls.at(-1)!.args).split('1234567').length - 1, 1);
  bridge(() => Promise.reject(new Error('mutation failed')));
  await assert.rejects(
    services.invokeLocal('library.toggleFavorite', { id: 3 }),
    /mutation failed/,
  );
  services.setHistoryContext(() => ({}));
});
await test('activity creation is independent of IPC; 130 events use one settings read and three transactions', async (t) => {
  activity.resetActivityCollection();
  t.after(() => activity.resetActivityCollection());
  const calls: string[] = [];
  const events: Event[] = [];
  bridge((method, args) => {
    calls.push(method);
    if (method === 'history.getSettings') return Promise.resolve({ enabled: true, epoch: 'run:1' });
    assert.equal(method, 'history.recordActivityBatch');
    const batch = args.events as Event[];
    assert.ok(batch.length <= 64);
    events.push(...batch);
    return Promise.resolve(true);
  });
  const record = await activity.activityRecorder();
  for (let index = 0; index < 130; index++) await record('exposure', { index });
  assert.equal(calls.length, 0);
  await activity.flushActivities();
  assert.equal(events.length, 130);
  assert.equal(calls.filter((method) => method === 'history.getSettings').length, 1);
  assert.equal(calls.filter((method) => method === 'history.recordActivityBatch').length, 3);
});
await test('disabled, failed and reset collection never writes old events and can recover', async (t) => {
  activity.resetActivityCollection();
  t.after(() => activity.resetActivityCollection());
  let enabled = false;
  let fail = false;
  const writes: Event[] = [];
  bridge((method, args) => {
    if (method === 'history.getSettings')
      return fail
        ? Promise.reject(new Error('restart'))
        : Promise.resolve({ enabled, epoch: 'run:1' });
    writes.push(...(args.events as Event[]));
    return Promise.resolve(true);
  });
  const stale = await activity.activityRecorder();
  await stale('search', { query: 'disabled' });
  await activity.flushActivities();
  assert.equal(writes.length, 0);
  activity.resetActivityCollection();
  enabled = true;
  await stale('search', { query: 'stale' });
  await activity.flushActivities();
  assert.equal(writes.length, 0);
  fail = true;
  const record = await activity.activityRecorder();
  await record('search', { query: 'failure' });
  const original = console.error;
  const errors: unknown[][] = [];
  console.error = (...args: unknown[]) => {
    errors.push(args);
  };
  try {
    await assert.rejects(activity.flushActivities(), /buffered for retry/);
  } finally {
    console.error = original;
  }
  assert.equal(errors.length, 2);
  fail = false;
  await record('search', { query: 'recovered' });
  await activity.flushActivities();
  assert.deepEqual(
    writes.map((event) => event.data.query),
    ['failure', 'recovered'],
  );
});

await test('failed batches retain all buffered events and replay the same IDs after a restart', async (t) => {
  activity.resetActivityCollection();
  t.after(() => activity.resetActivityCollection());
  const persisted = new Map<string, Event>();
  const attempts: string[][] = [];
  let fail = true;
  let run = 'old:0';
  bridge((method, args) => {
    if (method === 'history.getSettings') return Promise.resolve({ enabled: true, epoch: run });
    const batch = args.events as Event[];
    attempts.push(batch.map((event) => event.event_id));
    // Simulate committed rows followed by a lost acknowledgement.
    for (const event of batch) persisted.set(event.event_id, event);
    if (fail) return Promise.reject(new Error('core restart'));
    return Promise.resolve(true);
  });
  const record = await activity.activityRecorder();
  for (let index = 0; index < 130; index++) await record('search', { index });
  const original = console.error;
  console.error = () => {};
  try {
    await assert.rejects(activity.flushActivities(), /buffered for retry/);
  } finally {
    console.error = original;
  }
  assert.equal(attempts.length, 2);
  fail = false;
  run = 'new:0';
  await record('search', { index: 130 });
  await activity.flushActivities();
  assert.deepEqual(attempts[1], attempts[0]);
  assert.deepEqual(
    [...persisted.values()].map((event) => event.data.index),
    Array.from({ length: 131 }, (_, index) => index),
  );
});
await test('reset during a failed write preserves new events and never restores cleared events', async (t) => {
  activity.resetActivityCollection();
  t.after(() => activity.resetActivityCollection());
  let rejectWrite: (error: Error) => void = () => {};
  let started: () => void = () => {};
  const inFlight = new Promise<void>((resolve) => {
    started = resolve;
  });
  const oldWrite = new Promise<boolean>((_resolve, reject) => {
    rejectWrite = reject;
  });
  const writes: Event[] = [];
  let first = true;
  bridge((method, args) => {
    if (method === 'history.getSettings') return Promise.resolve({ enabled: true, epoch: 'run:1' });
    if (first) {
      first = false;
      started();
      return oldWrite;
    }
    writes.push(...(args.events as Event[]));
    return Promise.resolve(true);
  });
  const record = await activity.activityRecorder();
  await record('search', { query: 'cleared' });
  const flush = activity.flushActivities();
  await inFlight;
  activity.resetActivityCollection();
  const next = await activity.activityRecorder();
  await next('search', { query: 'new' });
  rejectWrite(new Error('old request failed'));
  await flush;
  assert.deepEqual(
    writes.map((event) => event.data.query),
    ['new'],
  );
});
await test('a changed recording epoch discards buffered events instead of replaying them', async (t) => {
  activity.resetActivityCollection();
  t.after(() => activity.resetActivityCollection());
  let epoch = 'run:0';
  let accepted = false;
  const stored: Event[] = [];
  bridge((method, args) => {
    if (method === 'history.getSettings') return Promise.resolve({ enabled: true, epoch });
    if (accepted) stored.push(...(args.events as Event[]));
    return Promise.resolve(accepted);
  });
  const record = await activity.activityRecorder();
  await record('search', { query: 'old' });
  await assert.rejects(activity.flushActivities(), /buffered for retry/);
  epoch = 'run:1';
  accepted = true;
  await activity.flushActivities();
  assert.equal(stored.length, 0);
});

await test('permanent native rejection isolates one event without blocking valid neighbours', async (t) => {
  activity.resetActivityCollection();
  t.after(() => activity.resetActivityCollection());
  const stored: Event[] = [];
  const attempts: number[] = [];
  bridge((method, args) => {
    if (method === 'history.getSettings') return Promise.resolve({ enabled: true, epoch: 'run:0' });
    const events = args.events as Event[];
    attempts.push(events.length);
    if (events.some((event) => event.data.index === 1))
      return Promise.reject(new Error('INVALID_INPUT: rejected event'));
    stored.push(...events);
    return Promise.resolve(true);
  });
  const record = await activity.activityRecorder();
  for (let index = 0; index < 3; index++) await record('search', { index });
  const errors: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    errors.push(args);
  };
  try {
    await activity.flushActivities();
  } finally {
    console.error = original;
  }
  assert.deepEqual(attempts, [3, 1, 1, 1]);
  assert.equal(errors.length, 1);
  await record('search', { index: 3 });
  await activity.flushActivities();
  assert.deepEqual(
    stored.map((event) => event.data.index),
    [0, 2, 3],
  );
});
await test('serialization and invalid IDs discard only bad events and snapshot mutable data', async (t) => {
  activity.resetActivityCollection();
  t.after(() => activity.resetActivityCollection());
  const stored: Event[] = [];
  bridge((method, args) =>
    method === 'history.getSettings'
      ? Promise.resolve({ enabled: true, epoch: 'run:0' })
      : (stored.push(...(args.events as Event[])), Promise.resolve(true)),
  );
  const record = await activity.activityRecorder();
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  const mutable = { nested: { value: 1 } };
  const errors: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    errors.push(args);
  };
  try {
    await record('search', circular);
    await record('search', { value: 1n });
    await record('search', {}, 'x'.repeat(161));
    await record('search', {}, '你'.repeat(54));
    await record('search', mutable);
    mutable.nested.value = 2;
    await activity.flushActivities();
  } finally {
    console.error = original;
  }
  assert.equal(errors.length, 4);
  assert.equal(stored.length, 1);
  assert.deepEqual(stored[0]!.data.nested, { value: 1 });
});
await test('explicit flush refreshes a stale cached epoch and retries in the same call', async (t) => {
  activity.resetActivityCollection();
  t.after(() => activity.resetActivityCollection());
  let epoch = 'old:0';
  const stored: Event[] = [];
  let settingsReads = 0;
  bridge((method, args) => {
    if (method === 'history.getSettings') {
      settingsReads++;
      return Promise.resolve({ enabled: true, epoch });
    }
    if (args.epoch !== epoch) return Promise.resolve(false);
    stored.push(...(args.events as Event[]));
    return Promise.resolve(true);
  });
  const record = await activity.activityRecorder();
  await record('search', { index: 0 });
  await activity.flushActivities();
  epoch = 'new:0';
  await record('search', { index: 1 });
  await activity.flushActivities();
  assert.equal(settingsReads, 2);
  assert.deepEqual(
    stored.map((event) => event.data.index),
    [0, 1],
  );
  epoch = 'new:1';
  await record('search', { index: 2 });
  await activity.flushActivities();
  assert.deepEqual(
    stored.map((event) => event.data.index),
    [0, 1],
  );
  await record('search', { index: 3 });
  await activity.flushActivities();
  assert.deepEqual(
    stored.map((event) => event.data.index),
    [0, 1, 3],
  );
});
