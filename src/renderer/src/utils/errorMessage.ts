import i18n from '@/i18n/index';
import type zhCN from '@/i18n/zh-CN';
import { parseError } from '@shared/errors';

// The most helpful reason comes first; an error can carry several codes.
const codesByPriority = [
  'SESSION_EXPIRED',
  'NOT_CONNECTED',
  'RATE_LIMITED',
  'AUDIO_RESTRICTED',
  'LOGIN_FAILED',
  'CANCELLED',
  'SOURCE_SWITCH_FAILED',
  'AUDIO_UNAVAILABLE',
  'NO_SONGS',
  'NO_LYRICS',
  'NO_NEW_SONGS',
  'ARTIST_NOT_FOUND',
] as const satisfies (keyof typeof zhCN.errorCodes)[];

/** The text to show for an error; `fallback` names the message for one without a known reason. */
export function describeError(
  error: unknown,
  fallback: keyof typeof zhCN.errors = 'request',
): string {
  const { codes, text } = parseError(error);
  // The backend describes errors in Chinese only.
  if (text && i18n.language === 'zh-CN') return text;
  const code = codesByPriority.find((known) => codes.includes(known));
  return code ? i18n.t(`errorCodes.${code}`) : i18n.t(`errors.${fallback}`);
}

/** For errors reported once; the original is logged, as only Chinese shows its text. */
export function errorMessage(error: unknown, fallback?: keyof typeof zhCN.errors): string {
  if (i18n.language !== 'zh-CN') console.error(error);
  return describeError(error, fallback);
}
