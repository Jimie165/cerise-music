export const HIDE_ARTIST_BREAKPOINT = 650;
export const HIDE_ALBUM_BREAKPOINT = 900;
export const SONG_LIST_BREAKPOINTS = [HIDE_ARTIST_BREAKPOINT, HIDE_ALBUM_BREAKPOINT];

const FAVORITE_WIDTH = 24;
const DURATION_WIDTH = 48;
const MENU_WIDTH = 40;

export function getSongListGridColumns({
  hideAlbum,
  hideArtist,
  showFavorite,
  showSource = false,
  showCover = true,
}: {
  hideAlbum: boolean;
  hideArtist: boolean;
  showFavorite: boolean;
  showSource?: boolean;
  showCover?: boolean;
}): string {
  const favorite = showFavorite ? `${FAVORITE_WIDTH}px ` : '';
  const controls = `${DURATION_WIDTH}px ${MENU_WIDTH}px`;

  if (hideAlbum && !hideArtist && !showSource) {
    // Split the visible text area 55/45 after accounting for the cover or track number,
    // its 12px gap, the 8px space after the title, and the 8px grid gaps.
    const nonTextInTitle = (showCover ? 44 : 28) + 12 + 8;
    const nonTextWidth =
      nonTextInTitle +
      DURATION_WIDTH +
      MENU_WIDTH +
      (showFavorite ? FAVORITE_WIDTH + 4 * 8 : 3 * 8);
    const titleWidth = `calc((100% - ${nonTextWidth}px) * 0.55 + ${nonTextInTitle}px)`;
    return `${favorite}minmax(0,${titleWidth}) minmax(0,1fr) ${controls}`;
  }

  // In the source layout, the artist sits below the title and the album takes the artist column.
  const titleWeight = showSource ? 3 : 4;
  let columns = `${favorite}minmax(0,${titleWeight}fr)`;
  if (!hideArtist) columns += ' minmax(0,3fr)';
  if (!hideAlbum) columns += showSource ? ' 72px' : ' minmax(0,3fr)';
  // Fixed widths keep the independently rendered header and rows aligned.
  return `${columns} ${controls}`;
}
