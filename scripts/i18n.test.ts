import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

registerHooks({
  resolve(specifier, context, next) {
    const root = specifier.startsWith('@/')
      ? 'src/renderer/src'
      : specifier.startsWith('@shared/')
        ? 'src/shared'
        : null;
    if (!root) return next(specifier, context);
    const file = specifier.slice(specifier.indexOf('/') + 1) + '.ts';
    return next(pathToFileURL(resolve(root, file)).href, context);
  },
});
const load = (file: string): Promise<unknown> =>
  import(pathToFileURL(resolve('src/renderer/src', file)).href);

type Messages = { [key: string]: string | Messages };
const { default: zh } = (await load('i18n/zh-CN.ts')) as { default: Messages };
const { default: en } = (await load('i18n/en.ts')) as { default: Messages };
const { default: i18n, applyLanguage } = (await load('i18n/index.ts')) as {
  default: { language: string; t: (key: string) => string };
  applyLanguage: (setting: string) => void;
};
const { errorMessage } = (await load('utils/errorMessage.ts')) as {
  errorMessage: (error: unknown, fallback?: string) => string;
};

/** Every message with its variables. */
function variables(messages: Messages, path = ''): [key: string, names: string][] {
  return Object.entries(messages).flatMap(([key, value]) => {
    if (typeof value !== 'string') return variables(value, `${path}${key}.`);
    const names = [...value.matchAll(/{{\s*(\w+)/g)].map((match) => match[1]!);
    return [[path + key, [...new Set(names)].sort().join()]];
  });
}

/** Languages differ in their plural forms, so those of one message are checked here and then count as one. */
function summary(messages: Messages, language: string): Record<string, string> {
  const required = new Intl.PluralRules(language).resolvedOptions().pluralCategories;
  const result: Record<string, string> = {};
  const plurals = new Map<string, string[]>();
  for (const [key, names] of variables(messages)) {
    const [, base, form] = /^(.*)_(zero|one|two|few|many|other)$/.exec(key) ?? [];
    if (!base || !form) {
      result[key] = names;
      continue;
    }
    const plural = `${base} (plural)`;
    assert.equal(names, result[plural] ?? names, `${language} ${key} uses other variables`);
    result[plural] = names;
    plurals.set(base, [...(plurals.get(base) ?? []), form]);
  }
  for (const [base, forms] of plurals)
    assert.deepEqual(forms.sort(), [...required].sort(), `${language} ${base} plural forms`);
  return result;
}
const compare = (zhMessages: Messages, enMessages: Messages) =>
  assert.deepEqual(summary(enMessages, 'en'), summary(zhMessages, 'zh-CN'));

await test('both languages have the same messages with the same variables', () => {
  compare(zh, en);
});

await test('the message check covers every plural form', () => {
  const songs = { songs_other: '{{count}} 首歌曲' };
  compare(songs, { songs_one: '{{count}} song', songs_other: '{{count}} songs' });
  const wrong: Messages[] = [
    { songs_other: '{{count}} songs' },
    { songs_one: '{{count}} song' },
    { songs_one: '{{number}} song', songs_other: '{{count}} songs' },
    { songs_one: '{{number}} song', songs_other: '{{number}} songs' },
    { songs: '{{count}} songs' },
  ];
  for (const messages of wrong)
    assert.throws(() => compare(songs, messages), assert.AssertionError, JSON.stringify(messages));
});

await test('the language follows the setting, or the system', (t) => {
  t.after(() => applyLanguage('zh-CN'));
  const system = t.mock.getter(navigator, 'language', () => 'zh-TW');
  applyLanguage('system');
  assert.equal(i18n.t('settings.general.language'), '语言');
  system.mock.mockImplementation(() => 'ja');
  applyLanguage('system');
  assert.equal(i18n.t('settings.general.language'), 'Language');
  applyLanguage('zh-CN');
  assert.equal(i18n.t('settings.general.language'), '语言');
});

await test('errors are shown in the interface language', (t) => {
  t.after(() => applyLanguage('zh-CN'));
  const logged = t.mock.method(console, 'error', () => {});
  const limited = new Error(
    "Error invoking remote method 'online:invoke': Error: RATE_LIMITED: 平台请求失败（HTTP 429）",
  );
  const unknown = new Error('EACCES: permission denied');

  applyLanguage('zh-CN');
  assert.equal(errorMessage(limited), '平台请求失败（HTTP 429）');
  assert.equal(errorMessage(undefined, 'save'), '保存失败');
  logged.mock.resetCalls();

  applyLanguage('en');
  assert.equal(errorMessage(limited), 'Too many requests. Try again later.');
  // The original reason says more than the failed attempt to find another source.
  assert.equal(
    errorMessage('AUDIO_UNAVAILABLE: NOT_CONNECTED: SOURCE_SWITCH_FAILED: 请先连接账号'),
    'Sign in to your account to continue.',
  );
  assert.equal(errorMessage(unknown, 'save'), 'Unable to save your changes.');
  assert.equal(errorMessage(unknown), 'Something went wrong. Try again.');
  assert.deepEqual(
    logged.mock.calls.map((call) => (call.arguments as unknown[])[0]).slice(-1),
    [unknown],
    'the untouched error stays in the log',
  );
});

await test('saved recommendation covers follow the language and keep their background', async (t) => {
  t.after(() => applyLanguage('zh-CN'));
  const { personalCoverArt, savedCoverArt } = (await load('features/home/personalCoverArt.ts')) as {
    personalCoverArt: (recommendation: object, shape: string, index: number) => string;
    savedCoverArt: (cover: string, recommendation?: object) => string;
  };
  const covers = [
    { kind: 'personalMix' },
    { kind: 'replayMix' },
    { kind: 'yearMemory', year: '2025' },
    { kind: 'mood', mood: 'happy' },
    { kind: 'numberedMix', number: 3 },
    { kind: 'artistMix', artist: 'a', name: 'A & B' },
  ].flatMap((recommendation) => [0, 1, 2, 3].map((index) => ({ recommendation, index })));
  const draw = () =>
    covers.map(({ recommendation, index }) => personalCoverArt(recommendation, 'square', index));
  const saved = draw();
  applyLanguage('en');
  const translated = saved.map((cover, i) => savedCoverArt(cover, covers[i]!.recommendation));
  assert.deepEqual(translated, draw());
  assert.match(decodeURIComponent(translated[0]!), />Essentials</);

  for (const photo of ['https://example.com/artist.jpg', 'C:/Music/cover.jpg'])
    assert.equal(savedCoverArt(photo, { kind: 'personalMix' }), photo);
  assert.equal(savedCoverArt(saved[0]!), saved[0], 'records without an identity keep their cover');
});
