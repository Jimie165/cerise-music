import { findOnlineArtistTrack, type ArtistData } from '@/features/library/utils/grouping';
import { findOnlineArtist } from '@/features/online-music/findOnlineArtist';
import { openOnlineDetail, openOnlineTrackDetail } from '@/features/online-music/onlineNavigation';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import type { FavoriteArtist, SongMetadata } from '@/types';

type LibraryArtist = Partial<ArtistData> & Pick<ArtistData, 'name'>;

/** Opens the artist of a song: online for an online song, otherwise in the library. */
export function openSongArtist(song: SongMetadata, onNavigate?: () => void) {
  if (song.online) {
    void openOnlineTrackDetail(song.online, 'artist', onNavigate);
    return;
  }
  useNavigationStore.getState().push({ type: 'artist_detail', data: { name: song.artist } });
  onNavigate?.();
}

/** Opens the album of a song: online for an online song, otherwise in the library. */
export function openSongAlbum(
  song: SongMetadata,
  { coverPreview, onNavigate }: { coverPreview?: string; onNavigate?: () => void } = {},
) {
  if (song.online) {
    void openOnlineTrackDetail(song.online, 'album', onNavigate, coverPreview);
    return;
  }
  useNavigationStore.getState().push({
    type: 'album_detail',
    data: { name: song.album, artist: song.artist, cover: song.cover_path, coverPreview },
  });
  onNavigate?.();
}

/** Opens what the library has of an artist, local and online songs alike. */
export function openLibraryArtist(artist: LibraryArtist, onNavigate?: () => void) {
  useSelectionStore.getState().clearSelection();
  useNavigationStore.getState().push({ type: 'artist_detail', data: artist });
  onNavigate?.();
}

let lovedArtistRequest = 0;

/**
 * Opens a loved artist online, looking up one who was loved from the library. Only the last artist
 * picked opens or fails, and only while the page they were picked on is still showing.
 */
export async function openLovedArtist(artist: FavoriteArtist) {
  const request = ++lovedArtistRequest;
  const origin = useNavigationStore.getState();
  const isCurrent = () => {
    const current = useNavigationStore.getState();
    return (
      request === lovedArtistRequest &&
      current.scrollKey === origin.scrollKey &&
      current.activeOverlay === origin.activeOverlay
    );
  };
  try {
    const target = await findOnlineArtist(artist);
    if (isCurrent()) openOnlineDetail('artist', target);
  } catch (error) {
    if (isCurrent()) throw error;
    console.error(error);
  }
}

/** Opens an artist online when one of the songs leads there, otherwise in the library. */
export function openCreditedArtist(
  songs: SongMetadata[],
  artist: LibraryArtist,
  onNavigate?: () => void,
) {
  const track = findOnlineArtistTrack(songs, artist.name);
  if (!track) {
    openLibraryArtist(artist, onNavigate);
    return;
  }
  useSelectionStore.getState().clearSelection();
  void openOnlineTrackDetail(track, 'artist', onNavigate);
}

/**
 * Opens an artist shown for a group of songs. Local songs are only found in the library, so a
 * single one keeps the artist there.
 */
export function openGroupedArtist(songs: SongMetadata[], artist: LibraryArtist) {
  if (songs.some((song) => !song.online)) openLibraryArtist(artist);
  else openCreditedArtist(songs, artist);
}
