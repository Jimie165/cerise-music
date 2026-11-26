export type CoverThumbnailSize = 128 | 512 | 768;

const artworkDomains = [
  'music.126.net',
  'gtimg.cn',
  'qpic.cn',
  'qpic.qq.com',
  'y.qq.com',
  'kugou.com',
  'kgimg.com',
  'kugou.cn',
];

export function onlineArtworkUrl(value: string | null | undefined): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value.startsWith('//') ? `https:${value}` : value);
    return (url.protocol === 'https:' || url.protocol === 'http:') &&
      artworkDomains.some(
        (domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`),
      )
      ? url
      : null;
  } catch {
    return null;
  }
}

export function isNeteaseArtwork(url: URL): boolean {
  return url.hostname === 'music.126.net' || url.hostname.endsWith('.music.126.net');
}

export function neteaseThumbnail(url: URL, size: number): string {
  const dimensions = url.searchParams.get('param')?.match(/^([1-9]\d*)y([1-9]\d*)$/);
  const width = Number(dimensions?.[1] ?? size);
  const height = Number(dimensions?.[2] ?? size);
  const longest = Math.max(width, height);
  if (dimensions && longest <= size) return url.href;
  const scaled = (value: number) =>
    Number.isFinite(longest) ? Math.max(1, Math.round((value / longest) * size)) : size;
  const thumbnail = new URL(url);
  thumbnail.searchParams.set('param', `${scaled(width)}y${scaled(height)}`);
  return thumbnail.href;
}

export function onlineArtworkThumbnail(url: URL, size: CoverThumbnailSize): string | null {
  if (isNeteaseArtwork(url)) return neteaseThumbnail(url, size);
  const qq =
    url.hostname === 'y.gtimg.cn' &&
    url.pathname.match(/^(\/music\/photo_new\/T00[12]R)(\d+)x\2(M000[\w-]+\.jpg)$/i);
  const kugou =
    url.hostname.endsWith('.kugou.com') &&
    url.pathname.match(
      /^(\/(?:stdmusic|uploadpic\/softhead|soft\/collection)\/)(\d+)(\/[\w/-]+\.\w+)$/,
    );
  const photo = qq || kugou;
  if (!photo) return null;
  // QQ only serves fixed sizes; Kugou renders any size, but these stay small in bytes.
  const pixels = size === 128 ? 150 : size === 512 ? 500 : 800;
  if (Number(photo[2]) <= Math.max(size, pixels)) return url.href;
  const thumbnail = new URL(url);
  thumbnail.pathname = `${photo[1]}${qq ? `${pixels}x${pixels}` : pixels}${photo[3]}`;
  return thumbnail.href;
}

/** Try the requested size first. Offline, reuse any previously cached size. */
export function onlineArtworkCandidates(
  value: string | null | undefined,
  size?: CoverThumbnailSize,
  cacheOnly = false,
): string[] {
  const url = onlineArtworkUrl(value);
  if (!url) return [];
  const thumbnail = size && onlineArtworkThumbnail(url, size);
  const candidates = new Set(thumbnail ? [thumbnail, url.href] : [url.href]);
  if (cacheOnly) {
    for (const alternate of [768, 512, 128] as const)
      candidates.add(onlineArtworkThumbnail(url, alternate) ?? url.href);
  }
  return [...candidates];
}
