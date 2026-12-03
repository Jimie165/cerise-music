import type { SongMetadata } from '@/types';

export interface QueueEntry {
  /** 队列项的稳定标识：增删和拖拽后同一项保持不变，供虚拟列表、拖拽与过渡动画识别。 */
  id: string;
  song: SongMetadata;
  originalIndex: number;
}

export const VIRTUOSO_OVERSCAN = 600;

// 队列操作以不可变方式更新，未改动的项沿用同一歌曲对象，因此以对象引用区分队列项。
const songKeys = new WeakMap<SongMetadata, number>();
let nextSongKey = 0;

function songKey(song: SongMetadata): number {
  let key = songKeys.get(song);
  if (key === undefined) {
    key = nextSongKey++;
    songKeys.set(song, key);
  }
  return key;
}

/**
 * 按当前播放位置拆分“队列中的下一首歌”和“下一首”。
 */
export function splitQueueEntries(
  playlist: SongMetadata[],
  currentSongIndex: number,
): { queueList: QueueEntry[]; nextFromList: QueueEntry[] } {
  const nextItems = playlist.slice(currentSongIndex + 1);
  let lastQueuedOffset = -1;
  for (let index = nextItems.length - 1; index >= 0; index--) {
    if (nextItems[index].is_queue_item) {
      lastQueuedOffset = index;
      break;
    }
  }
  // 同一对象在列表中重复出现时按出现次序区分。
  const occurrences = new Map<SongMetadata, number>();
  const entries = nextItems.map((song, index) => {
    const occurrence = occurrences.get(song) ?? 0;
    occurrences.set(song, occurrence + 1);
    return {
      id: `${songKey(song)}:${occurrence}`,
      song,
      originalIndex: currentSongIndex + 1 + index,
    };
  });

  // Keep the displayed queue in playback order. Context songs between the
  // current position and the last manual queue item belong to that queue block.
  const queueList = lastQueuedOffset >= 0 ? entries.slice(0, lastQueuedOffset + 1) : [];
  const nextFromList = entries.slice(lastQueuedOffset + 1);

  return { queueList, nextFromList };
}
