export const getInterludeFocusOffsetPx = () => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 18;
  const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const vmin = Math.min(window.innerWidth, window.innerHeight) / 100;
  return Math.round(Math.min(Math.max(0.9 * rootFontSize, 2.4 * vmin), 1.5 * rootFontSize));
};

export const getInterludeRowHeightPx = () => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 48;
  const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const vmin = Math.min(window.innerWidth, window.innerHeight) / 100;
  return Math.min(Math.max(2.8 * rootFontSize, 6.8 * vmin), 4.5 * rootFontSize);
};

/** 紧凑布局的主歌词字号，与 LyricsLineItem 的默认字号一致。 */
const getNarrowLyricFontSizePx = () => {
  const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const vmin = Math.min(window.innerWidth, window.innerHeight) / 100;
  return Math.min(Math.max(1.76 * rootFontSize, 4.73 * vmin), 3.26 * rootFontSize);
};

/** 紧凑布局中从行顶到焦点的距离：歌词取首行基线；间奏的行中心与单行歌词的中心同高。 */
export const getNarrowFocusAnchorPx = () => {
  const fontSize = getNarrowLyricFontSizePx();
  const firstBaseline = fontSize * 1.41;
  const singleLineCenter = fontSize * 1.05;
  return {
    line: firstBaseline,
    interlude: getInterludeRowHeightPx() / 2 + firstBaseline - singleLineCenter,
  };
};

export const getInterludeNeighborShiftPx = () => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 5;
  const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const vmin = Math.min(window.innerWidth, window.innerHeight) / 100;
  return Math.min(Math.max(0.25 * rootFontSize, 0.7 * vmin), 0.5 * rootFontSize);
};
