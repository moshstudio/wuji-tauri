import type { PlaylistInfo, SongInfo, SongSource } from '@wuji-tauri/source-extension';
import type { DownloadTask } from '../types';
import { joinSongArtists } from '@wuji-tauri/components/components/cards/song/index.ts';
import pLimit from 'p-limit';
import { sanitizePathName } from '@/utils';
import { useSongCacheStore } from '../../songCacheStore';
import { useSongStore } from '../../songStore';
import { useStore } from '../../store';
import { resolvePlaylistSongs } from '../selection';
import { finishCollection, getAudioExtFromUrl, invokePlugin, isTaskRunning, TASK_PREFIX, uniqueCollectionName } from '../utils';

export async function runMusicPlaylistFetcher(
  playlist: PlaylistInfo,
  source: SongSource | undefined,
  taskId: string,
  deps: {
    getTasks: () => DownloadTask[];
    addTask: (task: Omit<DownloadTask, 'status' | 'downloadedSize' | 'totalSize' | 'completedChunks' | 'createdAt'>) => Promise<void>;
    runBackgroundTask: (id: string, fn: () => Promise<void>) => void;
    loadTasks: () => Promise<void>;
  },
) {
  return deps.runBackgroundTask(taskId, async () => {
    const store = useStore();
    const songStore = useSongStore();
    const songCacheStore = useSongCacheStore();

    const fetchPage = async (p: number) => {
      if (source)
        return await store.songPlaylistDetail(source, playlist, p, { silent: true });
      return p === 1 ? playlist : null;
    };

    const firstPage = await fetchPage(1);
    if (!firstPage)
      throw new Error('无法加载歌单详情');

    const totalPages = firstPage.list?.totalPage || 1;
    const allSongs: SongInfo[] = [...(firstPage.list?.list || [])];

    // 获取所有页面的歌曲列表以获得准确的总数
    for (let p = 2; p <= totalPages; p++) {
      if (!isTaskRunning(deps.getTasks(), taskId))
        return;
      const page = await fetchPage(p);
      if (!page?.list?.list?.length)
        throw new Error(`歌单第 ${p} 页加载失败`);
      allSongs.push(...page.list.list);
    }

    const tasks = deps.getTasks();
    const task = tasks.find(t => t.id === taskId);
    if (!task || !isTaskRunning(tasks, taskId))
      return;
    const nameCounters = new Map<string, number>();
    const { snapshot, entries } = resolvePlaylistSongs(allSongs, (song) => {
      const artists = joinSongArtists(song.artists);
      const songName = song.name || '未知歌曲';
      const baseName = sanitizePathName(
        artists ? `${songName} - ${artists}` : songName,
        { removeSpaces: false },
      );
      return uniqueCollectionName(nameCounters, baseName);
    }, task.extra?.songs);

    const totalCount = entries.length;
    if (task.totalChunks !== totalCount || task.extra?.songs !== snapshot) {
      await deps.addTask({
        ...task,
        totalChunks: totalCount,
        extra: { ...task.extra, songs: snapshot },
      });
    }
    const limit = pLimit(3);
    const promises = entries.map(async ({ song, title: safeTitle }, index) => {
      const currentTask = deps.getTasks().find(t => t.id === taskId);
      if (!song || currentTask?.completedChunks.includes(index))
        return;

      return limit(async () => {
        if (!isTaskRunning(deps.getTasks(), taskId))
          return;
        try {
          const selected = await songStore.resolveDownloadSong(song);
          if (!selected || !isTaskRunning(deps.getTasks(), taskId))
            return;
          const cacheFile = await songCacheStore.getCachedSongFile(selected);
          if (cacheFile) {
            await invokePlugin('append_collection_chunk', {
              taskId,
              index,
              title: safeTitle,
              cacheFile,
            });
            return;
          }

          // 获取播放地址并下载
          const url = await songStore.getSongPlayUrl(selected, {
            silent: true,
            switchSource: false,
          });
          if (url) {
            await invokePlugin('download_remote_chunk', {
              taskId,
              index,
              title: safeTitle + getAudioExtFromUrl(url),
              url,
              headers: selected.playHeaders || {},
            });
          }
        }
        catch (e) {
          console.error(`[MusicFetcher] Failed for ${song.name}:`, e);
        }
      });
    });

    await Promise.allSettled(promises);

    await finishCollection(taskId, totalCount, deps);
  });
}

export function getMusicTaskId(song: SongInfo) {
  return `${TASK_PREFIX.MUSIC}${sanitizePathName(song.sourceId)}_${sanitizePathName(song.id)}`;
}

export function getMusicPlaylistTaskId(playlist: PlaylistInfo) {
  return `${TASK_PREFIX.MUSIC_PLAYLIST}${sanitizePathName(playlist.sourceId)}_${sanitizePathName(playlist.id)}`;
}

export function getMusicSavePath(song: SongInfo, playUrl: string) {
  const artists = joinSongArtists(song.artists);
  const songName = song.name || '未知歌曲';
  const rawName = artists ? `${songName} - ${artists}` : songName;
  return `${sanitizePathName(rawName, { removeSpaces: false })}${getAudioExtFromUrl(playUrl)}`;
}
