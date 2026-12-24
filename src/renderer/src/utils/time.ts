import i18n from '@/i18n/index';

/**
 * 将秒数格式化为 mm:ss
 * @param seconds 总秒数
 * @returns 格式化后的字符串 (例如 "03:45")
 */
export const formatTime = (seconds: number): string => {
  if (!seconds || isNaN(seconds)) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
};

/** The length of a whole album or playlist, in hours and minutes. */
export const formatTotalDuration = (seconds: number): string => {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0
    ? i18n.t('listeningStats.hoursMinutes', { hours, minutes })
    : i18n.t('listeningStats.minutes', { minutes });
};
