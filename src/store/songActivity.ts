import type { SongInfo } from '@wuji-tauri/source-extension';
import type { SongHistory, SongProgress, SongQueue } from '@/utils/songResume';
import { historyLimit, slimSong, SyncTypes } from '@wuji-tauri/sync';
import { nanoid } from 'nanoid';
import { defineStore } from 'pinia';
import { enqueueHistoryUpsert, syncHistoryDiff } from '@/utils/historySync';
import { sameMedia } from '@/utils/shelfIdentity';
import { accountReady, useAccountData } from './accountData';
import { createKVStore } from './utils';

export const useSongActivity = defineStore('songActivity', () => {
  const { storage } = createKVStore('songActivity');
  const history = useAccountData<SongHistory[]>(SyncTypes.SongHistory, 'songHistory', [], storage, 500);
  const progress = useAccountData<SongProgress[]>(SyncTypes.SongProgress, 'songProgress', [], storage, 500);
  const queue = useAccountData<SongQueue[]>(SyncTypes.SongQueue, 'songQueue', [], storage, 500);
  const clean = (song: SongInfo) => slimSong(song) as unknown as SongInfo;
  let activeList: SongInfo[] | undefined;
  let queueId = '';

  function clearHistory(id?: string, sourceId?: string) {
    const previous = history.value;
    history.value = id ? previous.filter(row => row.song.id !== id || row.song.sourceId !== sourceId) : [];
    syncHistoryDiff(SyncTypes.SongHistory, previous, history.value);
  }

  function resumeQueue(list: SongInfo[], id: string) {
    activeList = list;
    queueId = id;
  }

  function record(current: SongInfo, list: SongInfo[], position: number, started = false) {
    if (!accountReady.value || !current?.sourceId || !current.id || !Number.isFinite(position))
      return;
    const song = clean(current);
    const lastReadTime = Date.now();
    if (started) {
      const previous = history.value;
      history.value = [
        { song, lastReadTime, _sourceScoped: true },
        ...previous.filter(row => !sameMedia(row.song, song)),
      ].slice(0, historyLimit(SyncTypes.SongHistory));
      syncHistoryDiff(SyncTypes.SongHistory, previous, history.value, song);
    }
    // 播放队列在换列表或切换随机模式时整体替换。跨设备冲突后再次播放也需要重新关联。
    if (activeList !== list || queue.value[0]?.session.queueId !== queueId) {
      activeList = list;
      queueId = nanoid();
      const songs = list.filter(item => item?.sourceId && item.id).map(clean);
      if (!songs.some(item => sameMedia(item, song)))
        songs.unshift(song);
      queue.value = [{ lastReadTime, session: { id: 'current', songs, queueId } }];
      enqueueHistoryUpsert(SyncTypes.SongQueue, queue.value[0]);
    }
    progress.value = [{ lastReadTime, session: { id: 'current', queueId, song, position: Math.max(0, position) } }];
    enqueueHistoryUpsert(SyncTypes.SongProgress, progress.value[0]);
  }
  return { history, progress, queue, record, clearHistory, resumeQueue };
});
