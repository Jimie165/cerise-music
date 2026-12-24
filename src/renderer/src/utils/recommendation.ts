import i18n from '@/i18n/index';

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
        | 'favoriteArtists'
        | 'dailySongs'
        | 'guessYouLike';
    }
  | { kind: 'mood'; mood: MoodId }
  | { kind: 'yearMemory'; year: string }
  | { kind: 'decadeAlbums'; decade: number }
  | { kind: 'similarAlbums'; album: string }
  | { kind: 'numberedMix'; number: number }
  | { kind: 'artistMix' | 'artistRadio' | 'similarArtists'; artist: string; name: string };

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
    case 'mood':
      return i18n.t(`recommendations.mood.${recommendation.mood}`);
    case 'yearMemory':
      return i18n.t('recommendations.yearMemory', { year: recommendation.year });
    case 'decadeAlbums':
      return i18n.t('recommendations.decadeAlbums', { decade: recommendation.decade });
    case 'similarAlbums':
      return i18n.t('recommendations.similarAlbums', { album: recommendation.album });
    case 'numberedMix':
      return i18n.t('recommendations.numberedMix', { number: recommendation.number });
    case 'artistMix':
    case 'artistRadio':
    case 'similarArtists':
      return i18n.t(`recommendations.${recommendation.kind}`, { name: recommendation.name });
    default:
      return i18n.t(`recommendations.${recommendation.kind}`);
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
