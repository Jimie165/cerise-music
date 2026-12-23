import { parseError } from '@shared/errors';

export const errorMessage = (error: unknown, fallback = '请求失败，请重试'): string =>
  parseError(error).text || fallback;
