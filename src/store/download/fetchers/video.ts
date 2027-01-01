import type { VideoItem, VideoResource, VideoSource, VideoUrlMap } from '@wuji-tauri/source-extension';
import type { DownloadTask } from '../types';
import { sanitizePathName } from '@/utils';
import { alignVideoUrlForDownload } from '@/utils/videoDownloadProxy';
import { isHlsVideoSource } from '@/utils/videoPlaybackProxy';
import { resolveVideoEpisodeUrl } from '@/utils/videoPlayResolver';
import { useStore } from '../../store';
import { resolveEpisodes } from '../selection';
import { finishCollection, invokePlugin, isTaskRunning, uniqueCollectionName } from '../utils';

async function dispatchEpisodeChunkDownload(params: {
  taskId: string;
  index: number;
  episodeTitle: string;
  saveRootPath: string;
  target: VideoUrlMap;
}) {
  const { taskId, index, episodeTitle, saveRootPath, target } = params;
  const { url } = target;
  const headers = target.headers ?? {};
  const safeEpisodeTitle = sanitizePathName(episodeTitle, {
    removeSpaces: false,
  });

  if (isHlsVideoSource(target)) {
    console.log(
      `[VideoFetcher] Dispatching M3U8 chunk download for: ${episodeTitle}`,
    );
    const subSavePath = `${saveRootPath}/${safeEpisodeTitle}.ts`;
    await invokePlugin('download_m3u8_chunk', {
      taskId,
      index,
      url,
      savePath: subSavePath,
      headers,
    });
    return;
  }

  console.log(
    `[VideoFetcher] Dispatching HTTP chunk for: ${episodeTitle}`,
  );
  await invokePlugin('download_remote_chunk', {
    taskId,
    index,
    title: safeEpisodeTitle,
    url,
    headers,
  });
}

export async function doRunVideoCollectionFetcher(
  video: VideoItem,
  source: VideoSource,
  resource: VideoResource,
  taskId: string,
  deps: {
    getTasks: () => DownloadTask[];
    addTask: (task: any) => Promise<void>;
    loadTasks: () => Promise<void>;
  },
) {
  const store = useStore();
  const saved = deps.getTasks().find(t => t.id === taskId)?.extra?.episodes;
  const episodes = resolveEpisodes(resource.episodes || [], saved);
  const totalEpisodes = episodes.length;

  console.log(
    `[VideoFetcher] Episode processing loop starting for: ${video.title}`,
  );

  // 等待状态同步
  let retry = 0;
  while (!isTaskRunning(deps.getTasks(), taskId) && retry < 6) {
    console.log(
      `[VideoFetcher] Waiting for task ${taskId} (attempt ${retry + 1})...`,
    );
    await new Promise(r => setTimeout(r, 500));
    retry++;
  }

  if (!isTaskRunning(deps.getTasks(), taskId)) {
    console.warn(
      `[VideoFetcher] Task ${taskId} status sync failed, aborting.`,
    );
    return;
  }

  // 确保任务总分片数正确
  const tasks = deps.getTasks();
  const taskInStore = tasks.find(t => t.id === taskId);
  if (taskInStore && (taskInStore.totalChunks ?? 0) !== totalEpisodes) {
    await deps.addTask({ ...taskInStore, totalChunks: totalEpisodes });
  }

  const names = new Map<string, number>();
  for (let i = 0; i < totalEpisodes; i++) {
    const { episode, title } = episodes[i];
    const name = sanitizePathName(title, { removeSpaces: false });
    const episodeTitle = uniqueCollectionName(names, name);
    if (!isTaskRunning(deps.getTasks(), taskId)) {
      console.log(`[VideoFetcher] Task ${taskId} stopped, exiting loop.`);
      return;
    }

    // 检查该集是否已下载
    const currentTask = deps.getTasks().find(t => t.id === taskId);
    if (currentTask?.completedChunks.includes(i)) {
      console.log(
        `[VideoFetcher] Episode ${i + 1} already completed, skipping.`,
      );
      continue;
    }

    if (!episode)
      continue;
    console.log(
      `[VideoFetcher] Processing ${i + 1}/${totalEpisodes}: ${episode.title}`,
    );

    // 首次直连，失败后再启用 WebView 解析；两次采用相同的代理和媒体类型判断。
    for (const allowWebviewFallback of [false, true]) {
      if (!isTaskRunning(deps.getTasks(), taskId))
        return;
      try {
        const { raw, resolved, webviewUsed } = await resolveVideoEpisodeUrl({
          source,
          video,
          resource,
          episode,
          videoPlay: (s, v, r, e) => store.videoPlay(s, v, r, e),
          allowWebviewFallback,
        });
        if (resolved.isLive)
          break;
        const target = await alignVideoUrlForDownload(resolved, { pageUrl: raw.url, webviewUsed });
        if (!isTaskRunning(deps.getTasks(), taskId))
          return;
        await dispatchEpisodeChunkDownload({
          taskId,
          index: i,
          episodeTitle,
          saveRootPath: taskInStore?.savePath || video.title || 'video',
          target,
        });
        break;
      }
      catch (error) {
        if (!isTaskRunning(deps.getTasks(), taskId))
          return;
        console.warn('[VideoFetcher] 下载剧集失败', episode.title, error);
      }
    }
  }

  await finishCollection(taskId, totalEpisodes, deps);
}

export function getVideoCollectionSavePath(video: VideoItem) {
  const videoId = sanitizePathName(video.id, { removeSpaces: true });
  return sanitizePathName(video.title || videoId, {
    removeSpaces: false,
    maxLength: 60,
  }) || '视频';
}
