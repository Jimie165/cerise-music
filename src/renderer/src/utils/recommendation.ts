export type MoodId = 'love' | 'blue' | 'happy' | 'focus' | 'heartbreak' | 'energy' | 'chill';

/**
 * What a generated collection is, independent of the text shown for it. Collections of the same
 * kind are told apart by their parameters; `artist` is the normalized key, `name` its display text.
 */
export type Recommendation =
  | {
      kind:
        | 'personalMix'
        | 'discoveryMix'
        | 'favoritesMix'
        | 'replayMix'
        | 'personalRadio'
        | 'discoveryRadio'
        | 'recommendedAlbums'
        | 'likedAlbums'
        | 'favoriteArtists';
    }
  | { kind: 'mood'; mood: MoodId }
  | { kind: 'yearMemory'; year: string }
  | { kind: 'decadeAlbums'; decade: number }
  | { kind: 'similarAlbums'; album: string }
  | { kind: 'numberedMix'; number: number }
  | { kind: 'artistMix' | 'artistRadio' | 'similarArtists'; artist: string; name: string };

const MOOD_TITLES: Record<MoodId, string> = {
  love: '爱情',
  blue: '心情有点 Blue',
  happy: '开心能量棒',
  focus: '凝神专注',
  heartbreak: '心碎',
  energy: '精力充沛',
  chill: '乐享悠闲',
};

export function recommendationKey(recommendation: Recommendation): string {
  const { kind } = recommendation;
  switch (kind) {
    case 'mood':
      return `${kind}:${recommendation.mood}`;
    case 'yearMemory':
      return `${kind}:${recommendation.year}`;
    case 'decadeAlbums':
      return `${kind}:${recommendation.decade}`;
    case 'similarAlbums':
      return `${kind}:${recommendation.album}`;
    case 'numberedMix':
      return `${kind}:${recommendation.number}`;
    case 'artistMix':
    case 'artistRadio':
    case 'similarArtists':
      return `${kind}:${recommendation.artist}`;
    default:
      return kind;
  }
}

export function recommendationTitle(recommendation: Recommendation): string {
  switch (recommendation.kind) {
    case 'personalMix':
      return '你的精选集';
    case 'discoveryMix':
      return '音乐新发现';
    case 'favoritesMix':
      return '爱不释耳';
    case 'replayMix':
      return '久违的好歌';
    case 'personalRadio':
      return '我的电台';
    case 'discoveryRadio':
      return '探索电台';
    case 'recommendedAlbums':
      return '今日推荐';
    case 'likedAlbums':
      return '收录你喜爱歌曲的专辑';
    case 'favoriteArtists':
      return '喜爱的艺人';
    case 'mood':
      return MOOD_TITLES[recommendation.mood];
    case 'yearMemory':
      return `${recommendation.year} 音乐回忆`;
    case 'decadeAlbums':
      return `${recommendation.decade} 年代`;
    case 'similarAlbums':
      return `更多相似作品 · ${recommendation.album}`;
    case 'numberedMix':
      return `热门合辑 ${recommendation.number}`;
    case 'artistMix':
      return `${recommendation.name} 合辑`;
    case 'artistRadio':
      return `${recommendation.name}与类似艺人`;
    case 'similarArtists':
      return `更多相似艺人 · ${recommendation.name}`;
  }
}

/** The fields a queue context or page target needs to refer to a generated collection. */
export const recommendationSource = (recommendation: Recommendation) => ({
  name: recommendationTitle(recommendation),
  recommendation,
});

/** Saved items keep the name they were stored with; generated collections are named when shown. */
export const sourceTitle = (recommendation: Recommendation | undefined, name: string) =>
  recommendation ? recommendationTitle(recommendation) : name;
