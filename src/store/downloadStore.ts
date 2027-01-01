import type {
  BookItem,
  ComicItem,
  PhotoItem,
  PhotoSource,
  PlaylistInfo,
  SongInfo,
  SongSource,
  VideoItem,
  VideoResource,
  VideoSource,
} from '@wuji-tauri/source-extension';
import type { DownloadTask } from '@/store/download/types';
import { listen } from '@tauri-apps/api/event';
import { save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import { type as osType } from '@tauri-apps/plugin-os';
import { defineStore } from 'pinia';
import {
  showFailToast,
  showLoadingToast,
  showSuccessToast,
  showToast,
} from 'vant';
import { computed, ref, toRef, watch } from 'vue';
import { videoOverlayTarget } from '@/composables/useVideoOverlayTarget';
import { router } from '@/router';
import {
  invokePlugin,
  TASK_PREFIX,
} from '@/store/download/utils';
import { bytesToSize, sanitizePathName } from '@/utils';
import { createShelfSourceLookup } from '@/utils/shelf';
import { alignVideoUrlForDownload } from '@/utils/videoDownloadProxy';
import { isHlsVideoSource } from '@/utils/videoPlaybackProxy';
import { resolveVideoEpisodeUrl } from '@/utils/videoPlayResolver';
import { showVipDialog } from '@/utils/vip';
import { askDownloadChoice } from './download/conflict';
import { runBookFetcher } from './download/fetchers/book';
import { runComicFetcher } from './download/fetchers/comic';
import {
  getMusicPlaylistTaskId,
  getMusicSavePath,
  getMusicTaskId,
  runMusicPlaylistFetcher,
} from './download/fetchers/music';
import {
  getPhotoAlbumSavePath,
  getPhotoAlbumTaskId,
  getPhotoSavePath,
  getPhotoTaskId,
  runPhotoAlbumFetcher,
} from './download/fetchers/photo';
import {
  doRunVideoCollectionFetcher,
  getVideoCollectionSavePath,
} from './download/fetchers/video';
import { downloadState } from './download/progress';
import { resolveDownloadPlaylist, resolveSingleEpisode, selectionKey, snapshotChapters, snapshotEpisodes } from './download/selection';
import { videoResumeIssue } from './download/videoResume';
import { useServerStore } from './serverStore';
import { useSettingStore } from './settingStore';
import { useSongCacheStore } from './songCacheStore';
import { useSongShelfStore } from './songShelfStore';
import { useSongStore } from './songStore';
import { useStore } from './store';
import { useSubscribeSourceStore } from './subscribeSourceStore';

export const useDownloadStore = defineStore('download', () => {
  // --- State ---
  const tasks = ref<DownloadTask[]>([]);
  const byId = computed(() => new Map(tasks.value.map(task => [task.id, task])));
  const removed = new Set<string>();
  let changesDuringRead: Set<string> | undefined;
  let reading = Promise.resolve();
  let initialization: Promise<void> | undefined;
  const runningFetchers = new Set<string>();
  const resuming = new Set<string>();
  // 网速统计状态
  const trafficMap = new Map<
    string,
    { lastSize: number; lastTime: number; lastSpeed: string; rate: number }
  >();
  const fetcherRegistry = new Map<
    string,
    (id: string, task: DownloadTask) => void | Promise<void>
  >();

  const settingStore = useSettingStore();
  const downloadPath = toRef(settingStore, 'downloadPath');

  async function loadDownloadPath() {
    if (osType() === 'android' || !settingStore.downloadPath) {
      const defaultPath = await invokePlugin<string>('get_download_dir');
      settingStore.downloadPath = defaultPath;
    }
    else {
      await invokePlugin('set_download_dir', {
        path: settingStore.downloadPath,
      });
    }
  }

  watch(downloadPath, async (newPath) => {
    if (newPath)
      await invokePlugin('set_download_dir', { path: newPath });
  });

  // --- Core Task Management ---

  function loadTasks() {
    // 串行读取快照，保留等待原生响应期间到达的更新。
    const read = reading.then(async () => {
      const changed = new Set<string>();
      changesDuringRead = changed;
      try {
        const snapshot = await invokePlugin<DownloadTask[]>('get_tasks');
        const next = new Map<string, DownloadTask>();
        for (const task of snapshot) {
          if (removed.has(task.id))
            continue;
          const live = byId.value.get(task.id);
          if (live && changed.has(task.id)) {
            next.set(task.id, live);
            continue;
          }
          if (live && task.status === 'downloading') {
            task.speed = live.speed;
            task.bytesPerSecond = live.bytesPerSecond;
          }
          next.set(task.id, task);
        }
        for (const id of changed) {
          const live = byId.value.get(id);
          if (live && !removed.has(id))
            next.set(id, live);
        }
        tasks.value = [...next.values()];
      }
      finally {
        changesDuringRead = undefined;
      }
    });
    reading = read.catch(() => {});
    return read;
  }

  async function addTask(
    task: Omit<
      DownloadTask,
      | 'status'
      | 'downloadedSize'
      | 'totalSize'
      | 'completedChunks'
      | 'createdAt'
    >,
    reset = false,
  ) {
    if (!reset && removed.has(task.id))
      throw new Error('TASK_STOPPED');
    removed.delete(task.id);
    trafficMap.delete(task.id);
    const { headers = {}, extra = {}, totalChunks = 0, ...rest } = task;
    await invokePlugin('add_task', {
      ...rest,
      headers,
      extra,
      totalChunks,
      reset,
    });
    await loadTasks();
  }

  async function pauseTask(id: string) {
    console.log(`[DownloadManager] Pausing task: ${id}`);
    await invokePlugin('pause_task', { id });
  }

  async function removeTasks(ids: string[], deleteFile = false) {
    const targets = new Set(ids.filter(id => byId.value.has(id) && !removed.has(id)));
    if (!targets.size)
      return 0;
    const previous = byId.value;
    // 立即停止合集抓取，忽略已删除任务的迟到进度。失败的记录恢复到列表中。
    for (const id of targets)
      removed.add(id);
    tasks.value = tasks.value.filter(t => !targets.has(t.id));
    let count = 0;
    for (const id of targets) {
      try {
        await invokePlugin('remove_task', { id, deleteFile });
        trafficMap.delete(id);
        count++;
      }
      catch {
        removed.delete(id);
        changesDuringRead?.add(id);
        tasks.value.push(previous.get(id)!);
      }
    }
    return count;
  }

  async function removeTask(id: string, deleteFile = false) {
    return removeTasks([id], deleteFile);
  }

  async function markTaskError(id: string, error: string) {
    await invokePlugin('mark_task_error', { id, error });
  }

  // --- Fetcher Framework ---

  function registerFetcher(
    prefix: string,
    fetcher: (id: string, task: DownloadTask) => void | Promise<void>,
  ) {
    fetcherRegistry.set(prefix, fetcher);
  }

  function runBackgroundTask(id: string, taskFn: () => Promise<void>) {
    if (runningFetchers.has(id))
      return;
    runningFetchers.add(id);

    (async () => {
      try {
        await taskFn();
      }
      catch (e) {
        const errorMsg = String(e);
        console.error(`[DownloadManager] Task ${id} run error:`, e);

        // 如果是由于任务停止造成的异常（识别后端返回的 TASK_STOPPED），不需要在界面显示为下载异常
        if (!errorMsg.includes('TASK_STOPPED')) {
          await markTaskError(id, `下载异常: ${e}`);
        }
      }
      finally {
        runningFetchers.delete(id);
      }
    })();
  }

  const videoSubscriptions = computed(() => {
    const subscriptions = useSubscribeSourceStore();
    return createShelfSourceLookup('video', subscriptions.subscribeSources, subscriptions.isLoaded);
  });

  function getVideoResumeIssue(task: DownloadTask) {
    return videoResumeIssue(task, id => videoSubscriptions.value(id), (id) => {
      const source = useStore().getVideoSource(id);
      return !!source && !source.item.disable;
    });
  }

  async function resumeTask(id: string) {
    console.log(`[DownloadManager] Resuming task: ${id}`);
    trafficMap.delete(id); // 重置网速统计，避免从旧值跳跃

    if (runningFetchers.has(id) || resuming.has(id))
      return false;

    const task = tasks.value.find(t => t.id === id);
    if (!task)
      return false;
    const state = downloadState(task.status);
    if (state !== 'paused' && state !== 'failed' && state !== 'pending')
      return false;
    resuming.add(id);

    // 匹配注册的抓取器进行信息刷新或启动合集循环
    let bestMatch: { prefix: string; fetcher: (id: string, task: DownloadTask) => void | Promise<void> } | null = null;
    for (const [prefix, fetcher] of fetcherRegistry.entries()) {
      if (id.startsWith(prefix)) {
        if (!bestMatch || prefix.length > bestMatch.prefix.length) {
          bestMatch = { prefix, fetcher };
        }
      }
    }

    const single = bestMatch?.prefix === TASK_PREFIX.MUSIC || bestMatch?.prefix === TASK_PREFIX.VIDEO;
    try {
      // 在原生端切换为下载中、校验分片前检查来源，避免无法恢复的合集先进入下载状态。
      if (bestMatch?.prefix === TASK_PREFIX.VIDEO_COLL || (bestMatch?.prefix === TASK_PREFIX.VIDEO && state !== 'pending')) {
        const issue = getVideoResumeIssue(task);
        if (issue) {
          await markTaskError(id, issue.message);
          return false;
        }
      }
      // 单文件先刷新过期链接，合集则需先切换状态才能进入抓取循环。
      if (bestMatch && single && state !== 'pending' && !task.extra?.cacheFile)
        await bestMatch.fetcher(id, task);
      await invokePlugin('resume_task', { id });
      await loadTasks();
      const active = tasks.value.find(t => t.id === id);
      if (!single && active && bestMatch)
        await bestMatch.fetcher(id, active);
      return !!active;
    }
    catch (error) {
      if (!String(error).includes('TASK_STOPPED'))
        await markTaskError(id, String(error)).catch(() => {});
      return false;
    }
    finally {
      resuming.delete(id);
    }
  }

  async function checkPermission(): Promise<boolean> {
    const serverStore = useServerStore();
    if (!serverStore.hasFeature('download_management')) {
      showVipDialog('下载功能为会员专属，是否前往查看会员方案？');
      return false;
    }
    return true;
  }

  const preparing = new Set<string>();

  async function prepareTask(params: {
    id: string;
    sourceId: string;
    title: string;
    url: string;
    savePath: string;
    category: DownloadTask['category'];
    totalChunks?: number;
    headers?: Record<string, string>;
    extra?: Record<string, string>;
  }, taskKind: 'collection' | 'single') {
    const { id, title, savePath } = params;
    if (preparing.has(id))
      return false;
    preparing.add(id);
    try {
      if (!(await checkPermission()))
        return false;
      await setupListener();
      if (runningFetchers.has(id) && !byId.value.has(id))
        throw new Error('上次下载正在结束，请稍后重试');
      const existing = byId.value.get(id);
      const state = existing && downloadState(existing.status);
      if (existing && existing.sourceId !== params.sourceId)
        throw new Error('已有来自其他来源的同名任务，请在下载管理中查看');
      const conflict = state || (await invokePlugin<boolean>('check_path_exists', { path: savePath }) && 'occupied');
      if (conflict) {
        const choice = await askDownloadChoice(conflict, title);
        if (choice === 'cancel')
          return false;
        if (choice === 'view') {
          await router.push({ name: 'DownloadManager' });
          return false;
        }
        const current = byId.value.get(id);
        if (current?.createdAt !== existing?.createdAt || (current && downloadState(current.status) !== state)
          || runningFetchers.has(id) || resuming.has(id)) {
          throw new Error('任务状态已变化，请在下载管理中查看');
        }
        if (choice === 'resume') {
          if (!(await resumeTask(id)))
            throw new Error('恢复下载失败，请在下载管理中查看');
          showToast({ message: '已恢复下载', teleport: videoOverlayTarget() });
          return true;
        }
      }
      await addTask({ ...params, extra: { ...params.extra, taskKind } }, true);
      showToast({ message: '下载任务已添加', teleport: videoOverlayTarget() });
      void resumeTask(id);
      return true;
    }
    catch (error) {
      showFailToast({ message: error instanceof Error ? error.message : String(error), teleport: videoOverlayTarget() });
      return false;
    }
    finally {
      preparing.delete(id);
    }
  }

  // --- Category Fetchers Registration ---

  registerFetcher(TASK_PREFIX.BOOK, async (id, task) => {
    const store = useStore();
    const source = store.getBookSource(task.sourceId);
    const bookId = task.extra?.bookId;
    if (!source || !bookId)
      throw new Error('无法恢复下载，请检查书籍源和任务信息');

    const book: BookItem = store.getBookItem(source, bookId) || {
      id: bookId,
      title: task.extra?.itemTitle || task.title,
      url: task.url,
      sourceId: task.sourceId,
      chapters: [],
    };
    await runBookFetcher(book, source, id, {
      getTasks: () => tasks.value,
      addTask,
      runBackgroundTask,
      loadTasks,
    });
  });

  registerFetcher(TASK_PREFIX.COMIC, async (id, task) => {
    const store = useStore();
    const source = store.getComicSource(task.sourceId);
    const comicId = task.extra?.comicId;
    if (!source || !comicId)
      throw new Error('无法恢复下载，请检查漫画源和任务信息');

    const comic: ComicItem = store.getComicItem(source, comicId) || {
      id: comicId,
      title: task.extra?.itemTitle || task.title,
      url: task.url,
      sourceId: task.sourceId,
      chapters: [],
    };
    await runComicFetcher(comic, source, id, {
      getTasks: () => tasks.value,
      addTask,
      runBackgroundTask,
      loadTasks,
    });
  });

  registerFetcher(TASK_PREFIX.MUSIC_PLAYLIST, async (id, task) => {
    const store = useStore();
    const shelfStore = useSongShelfStore();
    const playlistId = task.extra?.playlistId;
    if (!playlistId)
      throw new Error('缺少歌单信息，无法恢复下载');

    const { local, playlist: saved } = resolveDownloadPlaylist(
      [shelfStore.songLikeShelf, ...shelfStore.songCreateShelf],
      shelfStore.songPlaylistShelf,
      playlistId,
      task.sourceId,
      task.extra?.playlistKind,
    );
    const source = local ? undefined : store.getSongSource(task.sourceId);
    if (local && !saved?.list?.list?.length)
      throw new Error('原本地歌单已删除或为空');
    if (!local && !source)
      throw new Error('原歌单来源不可用，请检查后重试');
    const playlist: PlaylistInfo = saved || {
      id: playlistId,
      name: task.title.replace('歌单: ', ''),
      url: task.url,
      sourceId: task.sourceId,
      picUrl: '',
      list: { list: [], page: 1, totalPage: 1 },
    };

    await runMusicPlaylistFetcher(playlist, source, id, {
      getTasks: () => tasks.value,
      addTask,
      runBackgroundTask,
      loadTasks,
    });
  });

  registerFetcher(TASK_PREFIX.PHOTO_ALBUM, async (id, task) => {
    const store = useStore();
    const source = store.getPhotoSource(task.sourceId);
    const photoId = task.extra?.photoId;
    if (!source || !photoId)
      throw new Error('无法恢复下载，请检查相册源和任务信息');

    const photoItem: PhotoItem = store.getPhotoItem(source, photoId) || {
      id: photoId,
      title: task.title,
      url: task.url,
      sourceId: task.sourceId,
      cover: '',
    };
    await runPhotoAlbumFetcher(photoItem, source, id, {
      getTasks: () => tasks.value,
      addTask,
      runBackgroundTask,
      loadTasks,
    });
  });

  registerFetcher(TASK_PREFIX.VIDEO, async (_id, task) => {
    const store = useStore();
    const source = store.getVideoSource(task.sourceId);
    const videoId = task.extra?.videoId;
    const episodeId = task.extra?.episodeId;
    // 无选集信息的直链任务只使用原地址，不能推断为第一集。
    if (!episodeId)
      return;
    if (!source || !videoId)
      throw new Error(getVideoResumeIssue(task)?.message || '视频源已变更，请重试');

    const video: VideoItem = {
      id: videoId,
      title: task.title.split(' - ')[0],
      url: videoId,
      sourceId: task.sourceId,
    };

    console.log(`[VideoFetcher] Refreshing URL for single video: ${task.title}`);
    const detail = await store.videoDetail(source, video);
    const { resource, episode } = resolveSingleEpisode(detail?.resources || [], task.extra?.resourceId, episodeId);
    const { raw, resolved: urlMap, webviewUsed } = await resolveVideoEpisodeUrl({
      source,
      video,
      resource,
      episode,
      videoPlay: (s, v, r, e) => store.videoPlay(s, v, r, e),
      allowWebviewFallback: true,
    });
    const downloadTarget = await alignVideoUrlForDownload(urlMap, {
      pageUrl: raw.url,
      webviewUsed,
    });
    console.log(`[VideoFetcher] URL refreshed for ${task.title}`);
    await addTask({
      ...task,
      url: downloadTarget.url,
      extra: { ...task.extra, videoFormat: isHlsVideoSource(downloadTarget) ? 'hls' : 'http' },
      headers: { ...(task.headers || {}), ...(downloadTarget.headers || {}) },
    });
  });

  registerFetcher(TASK_PREFIX.VIDEO_COLL, async (id, task) => {
    if (id.includes('_sub_'))
      return;
    const store = useStore();
    const source = store.getVideoSource(task.sourceId);
    const videoId = task.extra?.videoId;
    if (!source || !videoId)
      throw new Error(getVideoResumeIssue(task)?.message || '视频源已变更，请重试');

    const video: VideoItem = {
      id: videoId,
      title: task.extra?.videoTitle || task.title,
      url: task.extra?.videoUrl || videoId,
      sourceId: task.sourceId,
    };

    return runBackgroundTask(id, async () => {
      const detail = await store.videoDetail(source, video);
      if (!detail?.resources?.length)
        throw new Error('未发现内容资源');
      const resourceId = task.extra?.resourceId;
      const resources = detail.resources.filter(r => !resourceId || r.id === resourceId);
      const resource = resources.length === 1 ? resources[0] : undefined;
      if (!resource)
        throw new Error('原下载线路已不可用，请重新选择线路');
      await doRunVideoCollectionFetcher(detail, source, resource, id, {
        getTasks: () => tasks.value,
        addTask,
        loadTasks,
      });
    });
  });

  registerFetcher(TASK_PREFIX.MUSIC, async (_id, task) => {
    const store = useStore();
    const songStore = useSongStore();
    const source = store.getSongSource(task.sourceId);
    if (!source)
      return;

    const songId = task.extra?.songId;
    if (!source || !songId)
      return;

    const song: SongInfo = {
      id: songId,
      name: task.title.split(' - ')[0],
      sourceId: task.sourceId,
    };

    console.log(`[MusicFetcher] Refreshing URL for music: ${task.title}`);
    const url = await songStore.getSongPlayUrl(song, { silent: true, switchSource: false });
    if (url) {
      await addTask({
        ...task,
        url,
        headers: { ...(task.headers || {}), ...(song.playHeaders || {}) },
      });
      console.log(`[MusicFetcher] URL refreshed for ${task.title}`);
    }
  });

  registerFetcher(TASK_PREFIX.PHOTO, (_id, _task) => {
    // 图片通常不需要刷新 URL
  });

  // --- External API ---

  async function showInFolder(id: string, openFile = false) {
    try {
      await invokePlugin('show_in_folder', { id, openFile });
    }
    catch (e) {
      const task = tasks.value.find(t => t.id === id);
      showFailToast({ message: `${String(e)}\n${task?.savePath || ''}`, duration: 4000 });
    }
  }

  async function startChapterDownload(
    category: 'Book' | 'Comic',
    item: BookItem | ComicItem,
    sourceId: string,
    start: number,
    count: number,
  ) {
    const ids = snapshotChapters(item.chapters || [], start, count);
    const key = await selectionKey(sourceId, item.id, category, ids);
    const book = category === 'Book';
    const unit = book ? '章' : '话';
    const range = count === 1 ? `第 ${start} ${unit}` : `第 ${start}–${start + count - 1} ${unit}`;
    const title = item.title || (book ? '未命名书籍' : '未命名漫画');
    const name = sanitizePathName(title, { removeSpaces: false, maxLength: 55 }) || category;
    const folder = `${name} [${key}]`;
    return prepareTask({
      id: `${book ? TASK_PREFIX.BOOK : TASK_PREFIX.COMIC}${key}`,
      sourceId,
      title: `${title} · ${range}`,
      url: item.url || '',
      savePath: book ? `${folder}/${name} ${range}.txt` : folder,
      category,
      totalChunks: ids.length,
      extra: {
        [book ? 'bookId' : 'comicId']: item.id,
        itemTitle: title,
        chapters: JSON.stringify(ids),
      },
    }, 'collection');
  }

  async function startMusicDownload(
    song: SongInfo,
    source: SongSource,
    playUrl: string,
    headers: Record<string, string> = {},
  ) {
    const taskId = getMusicTaskId(song);
    const savePath = getMusicSavePath(song, playUrl);

    const cacheFile = await useSongCacheStore().getCachedSongFile(song);
    if (!cacheFile && (!playUrl || playUrl.startsWith('blob:'))) {
      showFailToast('歌曲缓存不可用，请重新获取播放地址');
      return;
    }
    await prepareTask({
      id: taskId,
      sourceId: source.item.id,
      title: song.name || '未知歌曲',
      url: cacheFile ? '' : playUrl,
      savePath,
      category: 'Music',
      headers,
      extra: cacheFile ? { songId: song.id, cacheFile } : { songId: song.id },
    }, 'single');
  }

  async function startMusicPlaylistDownload(
    playlist: PlaylistInfo,
    source?: SongSource,
  ) {
    const taskId = getMusicPlaylistTaskId(playlist);
    const totalCount = playlist.songCount ? Number(playlist.songCount) : (playlist.list?.list.length || 1);

    await prepareTask({
      id: taskId,
      sourceId: source?.item.id || playlist.sourceId || 'local',
      title: `歌单: ${playlist.name}`,
      url: playlist.url || '',
      savePath: sanitizePathName(playlist.name || taskId, { removeSpaces: false }),
      category: 'Music',
      totalChunks: totalCount,
      extra: { playlistId: playlist.id, playlistKind: source ? 'remote' : 'local' },
    }, 'collection');
  }

  async function directDownloadMusic(song: SongInfo, audio: Blob) {
    if (!(await checkPermission()))
      return;
    try {
      const ext = audio.type.includes('flac') ? 'flac' : audio.type.includes('wav') ? 'wav' : 'mp3';
      const defaultName = getMusicSavePath(song, `track.${ext}`);
      const filePath = await save({
        filters: [{ name: 'Music', extensions: ['mp3', 'flac', 'wav'] }],
        defaultPath: defaultName,
      });

      if (!filePath)
        return;

      const toast = showLoadingToast({
        message: '正在准备下载...',
        duration: 0,
        forbidClick: true,
      });
      try {
        toast.message = '正在写入文件...';
        const arrayBuffer = await audio.arrayBuffer();
        await writeFile(filePath, new Uint8Array(arrayBuffer));
      }
      finally {
        toast.close();
      }
      showToast('下载完成');
    }
    catch (e) {
      console.error('[Download] Direct download failed:', e);
      showFailToast(`下载失败: ${(e as Error).message}`);
    }
  }

  async function startPhotoDownload(
    photo: PhotoItem,
    source: PhotoSource,
    imageUrl: string,
    headers: Record<string, string> = {},
  ) {
    const taskId = getPhotoTaskId(photo);
    await prepareTask({
      id: taskId,
      sourceId: source.item.id,
      title: photo.title || '图片素材',
      url: imageUrl,
      savePath: getPhotoSavePath(photo),
      category: 'Image',
      headers,
      extra: { photoId: photo.id },
    }, 'single');
  }

  async function startPhotoAlbumDownload(
    photo: PhotoItem,
    source: PhotoSource,
  ) {
    const taskId = getPhotoAlbumTaskId(photo);
    return prepareTask({
      id: taskId,
      sourceId: source.item.id,
      title: photo.title || '未命名相册',
      url: photo.url || '',
      savePath: getPhotoAlbumSavePath(photo, taskId),
      category: 'Image',
      totalChunks: 1,
      extra: { photoId: photo.id },
    }, 'collection');
  }

  async function startVideoCollectionDownload(
    video: VideoItem,
    source: VideoSource,
    resource: VideoResource,
    selected: string[],
  ) {
    const picks = snapshotEpisodes(resource.episodes || [], selected);
    const key = await selectionKey(source.item.id, video.id, resource.id, selected);
    const label = picks.length === 1 ? picks[0].title : `已选 ${picks.length} 集`;
    const title = video.title || '未命名视频合集';
    return prepareTask({
      id: `${TASK_PREFIX.VIDEO_COLL}${key}`,
      sourceId: source.item.id,
      title: `${title} · ${label}`,
      url: video.id,
      savePath: `${getVideoCollectionSavePath(video)} [${key}]`,
      category: 'Video',
      totalChunks: picks.length,
      extra: {
        videoId: video.id,
        videoTitle: title,
        videoUrl: video.url || video.id,
        resourceId: resource.id,
        episodes: JSON.stringify(picks),
      },
    }, 'collection');
  }

  function setupListener() {
    initialization ??= initializeDownloads().catch((error) => {
      initialization = undefined;
      throw error;
    });
    return initialization;
  }

  async function initializeDownloads() {
    await Promise.all([loadTasks(), loadDownloadPath()]);
    await listen<DownloadTask>('download-progress', (event) => {
      const updatedTask = event.payload;
      if (removed.has(updatedTask.id))
        return;
      changesDuringRead?.add(updatedTask.id);

      // 实时网速计算
      const now = Date.now();
      const prev = trafficMap.get(updatedTask.id);
      const status = updatedTask.status;
      const statusStr
        = typeof status === 'string'
          ? status.toLowerCase()
          : (status && typeof status === 'object' && Object.keys(status)[0].toLowerCase()) || '';

      if (statusStr === 'downloading') {
        if (prev) {
          updatedTask.bytesPerSecond = prev.rate;
          const timeDiff = now - prev.lastTime;
          if (timeDiff >= 1000) {
            const sizeDiff = Math.max(
              0,
              updatedTask.downloadedSize - prev.lastSize,
            );
            const bytesPerSecond = (sizeDiff * 1000) / timeDiff;

            if (sizeDiff > 0 || timeDiff > 3000) {
              updatedTask.speed
                = bytesPerSecond > 0
                  ? `${bytesToSize(bytesPerSecond)}/s`
                  : '0 B/s';
              updatedTask.bytesPerSecond = bytesPerSecond;
              trafficMap.set(updatedTask.id, {
                rate: bytesPerSecond,
                lastSize: updatedTask.downloadedSize,
                lastTime: now,
                lastSpeed: updatedTask.speed,
              });
            }
            else {
              updatedTask.speed = prev.lastSpeed;
            }
          }
          else {
            updatedTask.speed = prev.lastSpeed;
          }
        }
        else {
          trafficMap.set(updatedTask.id, {
            lastSize: updatedTask.downloadedSize,
            lastTime: now,
            lastSpeed: '0 B/s',
            rate: 0,
          });
          updatedTask.speed = '0 B/s';
        }
      }
      else if (statusStr === 'pending') {
        updatedTask.speed = '0 B/s';
      }
      else {
        updatedTask.speed = '';
        trafficMap.delete(updatedTask.id);
      }

      const current = byId.value.get(updatedTask.id);
      if (current) {
        // 保持列表和任务引用稳定，让仅依赖标题、分类或日期的筛选与排序复用结果。
        Object.assign(current, updatedTask, {
          bytesPerSecond: updatedTask.bytesPerSecond,
          chunkProgress: updatedTask.chunkProgress,
        });
      }
      else {
        tasks.value.push(updatedTask);
      }
    });

    await listen<string>('showSuccessToast', (event) => {
      showSuccessToast(event.payload);
    }).catch(error => console.warn('无法监听下载提示', error));
  }

  async function checkFileExist(id: string) {
    return await invokePlugin<boolean>('check_task_file_exist', { id });
  }

  return {
    tasks,
    downloadPath,
    loadTasks,
    loadDownloadPath,
    updateDownloadPath: (path: string) => (settingStore.downloadPath = path),
    addTask,
    pauseTask,
    resumeTask,
    getVideoResumeIssue,
    removeTask,
    removeTasks,
    showInFolder,
    markTaskError,
    setupListener,
    startChapterDownload,
    startVideoCollectionDownload,
    startMusicDownload,
    startMusicPlaylistDownload,
    directDownloadMusic,
    startPhotoDownload,
    startPhotoAlbumDownload,
    checkFileExist,
    checkPermission,
  };
});
