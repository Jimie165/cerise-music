import type { LyricsLine } from '@/types';

/** Language tags to try for each interface language, best match first. */
const automaticTags: Record<string, RegExp[]> = {
  'zh-CN': [/^zh-(?!.*hant).*(hans|cn|sg)/, /^zh\b/],
  en: [/^en\b/],
};

/**
 * The translation shown under a line. "auto" follows the interface language; a line without the
 * wanted language shows whatever translation it has.
 */
export function lineTranslation(
  { translation, translations = {} }: LyricsLine,
  setting: string,
  interfaceLanguage: string,
): string | null | undefined {
  if (translations[setting]) return translations[setting];
  const tags = Object.keys(translations);
  const match = automaticTags[interfaceLanguage]
    ?.map((pattern) => tags.find((tag) => pattern.test(tag)))
    .find(Boolean);
  return match ? translations[match] : translation;
}
