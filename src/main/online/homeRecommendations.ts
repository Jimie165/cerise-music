import { album, neRequest, qqRequest, track } from '@main/online/catalog.js';
import { field as f, list, requestError, str } from '@main/online/http.js';
import type { Json } from '@main/online/http.js';
import type { Credentials } from '@main/online/platforms.js';
import type {
  MusicProvider,
  OnlineRecommendationItem,
  OnlineRecommendationSection,
} from '@shared/music-catalog.js';

// Public discovery and listening history do not belong in the personal home feed.
const isPublicShelf = (id: string, title: string) =>
  /TOPLIST|RECENT|HISTORY|NEW_SONG|NEW_ALBUM|NEW_MUSIC/.test(id) ||
  /^(排行榜|官方榜单|热门歌单|新歌速递|新碟上架|最近|再听一次)/.test(title);
const itemKey = (item: OnlineRecommendationItem) =>
  item.kind === 'song'
    ? `song:${item.track.id}`
    : item.kind === 'album'
      ? `album:${item.album.id}`
      : `playlist:${item.playlist.id}`;
const unique = (items: OnlineRecommendationItem[]) => [
  ...new Map(items.map((item) => [itemKey(item), item])).values(),
];
const isQqSongCard = (card: Json) =>
  f(card, 'type') === 200 && (f(card, 'subtype') === 0 || f(card, 'subtype') === 201);

function neteaseItem(resource: Json): OnlineRecommendationItem | null {
  const type = str(f(resource, 'resourceType'));
  const info = f(resource, 'resourceExtInfo');
  const cover = str(f(resource, 'uiElement', 'image', 'imageUrl'));
  if (type === 'song') {
    const raw = f(info, 'songData') ?? f(info, 'song');
    if (!raw) return null;
    const song = track('netease', raw);
    return song.id && song.title
      ? { kind: 'song', track: { ...song, cover: song.cover || cover } }
      : null;
  }
  const id = str(f(resource, 'resourceId'));
  const name = str(f(resource, 'uiElement', 'mainTitle', 'title'));
  if (!/^[1-9]\d*$/.test(id) || !name) return null;
  if (type === 'list')
    return {
      kind: 'playlist',
      playlist: { id, name, cover, count: Number(f(info, 'trackCount')) || 0, owned: false },
    };
  if (type === 'album')
    return {
      kind: 'album',
      album: album('netease', { id, name, picUrl: cover, artists: f(info, 'artists') }),
    };
  return null;
}

function qqTitle(shelf: Json): string {
  const template = str(f(shelf, 'title_template'));
  const content = str(f(shelf, 'title_content')).trim();
  if (/[「《“"]\{String\}[」》”"]/.test(template))
    return content ? template.replace('{String}', () => content).trim() : '为你推荐';
  const at = template.indexOf('{String}');
  const title = (at < 0 ? template : template.slice(at + '{String}'.length))
    .replace(/^[\s，,！!：:]+/, '')
    .trim();
  return title ? (at < 0 && content ? `${title} · ${content}` : title) : '为你推荐';
}

export async function homeRecommendations(
  provider: MusicProvider,
  credentials: Credentials,
  signal?: AbortSignal,
): Promise<OnlineRecommendationSection[]> {
  if (provider === 'kugou') return []; // Kugou exposes recommendation cards instead of this feed.
  if (provider === 'netease') {
    const response = await neRequest(
      credentials,
      '/api/homepage/block/page',
      { refresh: true },
      signal,
    );
    const blocks = f(response, 'data', 'blocks');
    if (!Array.isArray(blocks)) throw new Error('网易云首页推荐数据格式异常');
    const sections: OnlineRecommendationSection[] = [];
    for (const block of blocks) {
      const id = str(f(block, 'blockCode'));
      const title =
        str(f(block, 'uiElement', 'subTitle', 'title')) ||
        str(f(block, 'uiElement', 'mainTitle', 'title'));
      if (!id || !title || isPublicShelf(id, title)) continue;
      const items = unique(
        list(f(block, 'creatives'))
          .flatMap((creative) => list(f(creative, 'resources')))
          .map(neteaseItem)
          .filter((item) => item !== null),
      );
      if (items.length && !sections.some((section) => section.id === id))
        sections.push({ id, title, items });
    }
    return sections;
  }
  const qq = (module: string, method: string, param: Json) =>
    qqRequest(credentials, module, method, param, 'android', signal);
  const readFeed = async () => {
    const response = await qq('music.recommend.RecommendFeed', 'get_recommend_feed', {
      page: 1,
      direction: 0,
      s_num: 0,
      client_time: Math.floor(Date.now() / 1000),
      v_cache: [],
      ext: { has_login: '1', phone_language: 'zh-CN', client_time_zone: 'Asia/Shanghai' },
    });
    if (f(response, 'retcode') !== 0) {
      const code = str(f(response, 'retcode'));
      throw requestError(`QQ 音乐请求失败（${code}）`, code === '429');
    }
    const shelves = f(response, 'v_shelf');
    if (!Array.isArray(shelves)) throw new Error('QQ 首页推荐数据格式异常');
    return shelves
      .map((shelf, index) => ({
        id: `qq-feed-${str(f(shelf, 'id')) || index}`,
        title: qqTitle(shelf),
        cards: list(f(shelf, 'v_niche')).flatMap((niche) => list(f(niche, 'v_card'))),
      }))
      .filter((shelf) => !isPublicShelf(shelf.id, shelf.title));
  };
  const readable = await readFeed();
  // QQ's continuation pages are not usable. Re-read the first screen for another pick,
  // retaining each shelf's order and stopping when it no longer contributes playable cards.
  const cardKey = (card: Json) =>
    isQqSongCard(card)
      ? `song:${str(f(card, 'id'))}`
      : f(card, 'type') === 500 && f(card, 'jumptype') === 3003 && f(card, 'subtype') === 513
        ? `playlist:${str(f(card, 'id'))}`
        : '';
  const playlistKeys = (cards: Json[]) =>
    new Set(cards.map(cardKey).filter((key) => key.startsWith('playlist:')));
  const target = 12;
  for (
    let read = 1;
    read < 4 &&
    readable.some((shelf) => {
      const count = playlistKeys(shelf.cards).size;
      return count > 0 && count < target;
    });
    read++
  ) {
    let added = 0;
    for (const next of await readFeed()) {
      const shelf = readable.find((item) => item.id === next.id && item.title === next.title);
      // A different recommendation heading is another pick, not a continuation of this shelf.
      if (!shelf) continue;
      const seen = new Set(shelf.cards.map(cardKey).filter(Boolean));
      let playlistCount = playlistKeys(shelf.cards).size;
      for (const card of next.cards) {
        const key = cardKey(card);
        if (!key || seen.has(key)) continue;
        if (key.startsWith('playlist:')) {
          if (playlistCount >= target) continue;
          playlistCount++;
        }
        seen.add(key);
        shelf.cards.push(card);
        added++;
      }
    }
    if (!added) break;
  }
  const songIds = [
    ...new Set(
      readable.flatMap((shelf) =>
        shelf.cards.filter(isQqSongCard).map((card) => Number(f(card, 'id'))),
      ),
    ),
  ].filter((id) => Number.isSafeInteger(id) && id > 0);
  const songs = new Map<number, ReturnType<typeof track>>();
  // Feed cards only carry numeric song IDs. Resolve them in batches using the existing normalizer.
  for (let from = 0; from < songIds.length; from += 20) {
    const ids = songIds.slice(from, from + 20);
    const detail = await qq('music.trackInfo.UniformRuleCtrl', 'CgiGetTrackInfo', {
      ids,
      types: ids.map(() => 1),
    });
    const tracks = f(detail, 'tracks');
    if (!Array.isArray(tracks)) throw new Error('QQ 推荐歌曲数据格式异常');
    for (const raw of tracks) {
      const song = track('qq', raw);
      if (song.id && song.title) songs.set(Number(f(raw, 'id')), song);
    }
  }
  return readable
    .map((shelf) => {
      const items = unique(
        shelf.cards.flatMap((card): OnlineRecommendationItem[] => {
          const id = Number(f(card, 'id'));
          if (!Number.isSafeInteger(id) || id <= 0) return [];
          if (isQqSongCard(card)) {
            const song = songs.get(id);
            return song ? [{ kind: 'song', track: song }] : [];
          }
          if (f(card, 'type') !== 500 || f(card, 'jumptype') !== 3003 || f(card, 'subtype') !== 513)
            return [];
          const name = str(f(card, 'title'));
          return name
            ? [
                {
                  kind: 'playlist',
                  playlist: {
                    id: String(id),
                    name,
                    cover: str(f(card, 'cover')),
                    count: 0,
                    owned: false,
                  },
                },
              ]
            : [];
        }),
      );
      return { id: shelf.id, title: shelf.title, items };
    })
    .filter((shelf) => shelf.items.length);
}
