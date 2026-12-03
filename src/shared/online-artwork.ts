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

function neteaseThumbnail(url: URL, size: number): string {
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

const qqSizes = [1500, 1200, 800, 500, 300, 150, 90];
// Above the largest now-playing cover on any display; stored originals reach 4000 px and
// several megabytes.
const largestArtwork = 2000;

/**
 * QQ and Kugou photos carry their size in the path. QQ serves only fixed sizes, never beyond the
 * stored image. Kugou renders any size from the stored file, so the size a URL happens to name is
 * no limit. Kugou singer photos are capped like QQ's at 1500 px.
 */
function sizedPhoto(url: URL) {
  const qq =
    url.hostname === 'y.gtimg.cn' &&
    url.pathname.match(/^(\/music\/photo_new\/T00[12]R)(\d+)x\2(M000[\w-]+\.jpg)$/i);
  if (qq)
    return {
      qq: true,
      size: Number(qq[2]),
      resize: (pixels: number) => `${qq[1]}${pixels}x${pixels}${qq[3]}`,
      original: `${qq[1]}1500x1500${qq[3]}`,
    };
  const kugou =
    (url.hostname.endsWith('.kugou.com') ||
      url.hostname.endsWith('.kgimg.com') ||
      url.hostname.endsWith('.kugou.cn')) &&
    url.pathname.match(
      /^(\/(stdmusic|uploadpic\/softhead|soft\/collection)\/)(?:\d{1,4}\/)?(\d{8}\/[\w/-]+\.\w+)$/,
    );
  if (kugou)
    return {
      qq: false,
      size: Infinity,
      resize: (pixels: number) => `${kugou[1]}${pixels}/${kugou[3]}`,
      original: `${kugou[1]}${kugou[2] === 'uploadpic/softhead' ? 1500 : largestArtwork}/${kugou[3]}`,
    };
  return null;
}

function withPath(url: URL, pathname: string): string {
  const result = new URL(url);
  result.pathname = pathname;
  return result.href;
}

export function onlineArtworkThumbnail(url: URL, size: CoverThumbnailSize): string | null {
  if (isNeteaseArtwork(url)) return neteaseThumbnail(url, size);
  const photo = sizedPhoto(url);
  if (!photo) return null;
  // Common CDN sizes stay small in bytes; Kugou's arbitrary sizes are often larger.
  const pixels = size === 128 ? 150 : size === 512 ? 500 : 800;
  if (photo.size <= Math.max(size, pixels)) return url.href;
  return withPath(url, photo.resize(pixels));
}

/**
 * The largest version used, at most `largestArtwork` wide. Netease's width-only thumbnail keeps
 * the proportions and returns the uploaded image itself when it is smaller.
 */
export function onlineArtworkOriginal(url: URL): string {
  if (isNeteaseArtwork(url)) {
    const original = new URL(url);
    original.searchParams.delete('param');
    original.searchParams.set('imageView', '');
    original.searchParams.set('thumbnail', `${largestArtwork}x0`);
    return original.href;
  }
  const photo = sizedPhoto(url);
  return photo ? withPath(url, photo.original) : url.href;
}

/** A version no longer than `longest` on either edge, or null when the CDN cannot serve one. */
export function onlineArtworkAtMost(
  url: URL,
  longest: number,
  dimensions?: { width: number; height: number },
): string | null {
  if (isNeteaseArtwork(url)) {
    const source = new URL(url);
    if (dimensions) source.searchParams.set('param', `${dimensions.width}y${dimensions.height}`);
    return neteaseThumbnail(source, longest);
  }
  const photo = sizedPhoto(url);
  if (!photo) return null;
  // Never larger than the size the URL already names.
  const limit = Math.min(longest, photo.size);
  const size = photo.qq ? qqSizes.find((pixels) => pixels <= limit) : limit;
  return size ? withPath(url, photo.resize(size)) : null;
}

/** Try the requested size, or the largest version, first. Offline, reuse any cached size. */
export function onlineArtworkCandidates(
  value: string | null | undefined,
  size?: CoverThumbnailSize,
  cacheOnly = false,
): string[] {
  const url = onlineArtworkUrl(value);
  if (!url) return [];
  const first = size ? onlineArtworkThumbnail(url, size) : onlineArtworkOriginal(url);
  const candidates = new Set([first ?? url.href, url.href]);
  if (cacheOnly) {
    for (const alternate of [768, 512, 128] as const)
      candidates.add(onlineArtworkThumbnail(url, alternate) ?? url.href);
    // The now-playing page and system media controls cache the largest version.
    candidates.add(onlineArtworkOriginal(url));
  }
  return [...candidates];
}
