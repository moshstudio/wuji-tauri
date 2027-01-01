import type { SongInfo } from '@wuji-tauri/source-extension';
import { sameMedia } from './shelfIdentity';

export interface SongHistory {
  song: SongInfo;
  lastReadTime: number;
  _sourceScoped?: boolean;
}
export interface SongProgress {
  lastReadTime: number;
  session: { id: 'current'; queueId: string; song: SongInfo; position: number };
}
export interface SongQueue {
  lastReadTime: number;
  session: { id: 'current'; queueId: string; songs: SongInfo[] };
}

// 进度和队列独立下载，不能把另一台设备的旧队列拼到当前进度上。
export function songResumePlan(progress?: SongProgress, queue?: SongQueue, requested?: SongInfo) {
  // 只下载了另一份更新的队列时，避免首页继续展示之前账号内的旧进度。
  const queueOnly = queue && progress && queue.lastReadTime > progress.lastReadTime
    && queue.session.queueId !== progress.session.queueId;
  const current = queueOnly ? undefined : progress?.session;
  const list = queue?.session;
  const song = requested ?? current?.song ?? list?.songs[0];
  if (!song)
    return;
  const matches = current && sameMedia(song, current.song);
  const useQueue = list && (!current || (matches && list.queueId === current.queueId))
    && list.songs.some(item => sameMedia(song, item));
  return {
    song,
    position: matches ? current.position : 0,
    songs: useQueue ? list.songs : [song],
  };
}

export function songTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}
