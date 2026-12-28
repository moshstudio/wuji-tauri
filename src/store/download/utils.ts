import type { DownloadTask } from '@/store/download/types';
import { invoke } from '@tauri-apps/api/core';

export const TASK_PREFIX = {
  BOOK: 'book_',
  COMIC: 'comic_',
  PHOTO_ALBUM: 'photo_album_',
  MUSIC_PLAYLIST: 'music_playlist_',
  VIDEO_COLL: 'video_coll_',
  MUSIC: 'music_',
  VIDEO: 'video_',
  PHOTO: 'photo_',
} as const;

export function getAudioExtFromUrl(url: string) {
  try {
    const cleanUrl = url.split('?')[0].split('#')[0];
    const lastDot = cleanUrl.lastIndexOf('.');
    if (lastDot > cleanUrl.lastIndexOf('/')) {
      const ext = cleanUrl.substring(lastDot).toLowerCase();
      const audioExts = [
        '.mp3',
        '.flac',
        '.wav',
        '.m4a',
        '.ogg',
        '.aac',
        '.mka',
        '.dsf',
        '.dff',
      ];
      if (audioExts.includes(ext))
        return ext;
    }
  }
  catch (e) {}
  return '.mp3';
}

export function invokePlugin<T = void>(
  method: string,
  args: Record<string, unknown> = {},
) {
  return invoke<T>(`plugin:download-manager|${method}`, args);
}

export function isTaskRunning(tasks: DownloadTask[], id: string) {
  const task = tasks.find(t => t.id === id);
  if (!task)
    return false;
  const status = task.status;
  return (
    status === 'downloading'
    || (typeof status === 'object' && status !== null && 'downloading' in status)
  );
}

// 按原始顺序给重名项分配文件名，恢复下载时已完成的项也参与编号。
export function uniqueCollectionName(names: Map<string, number>, title: string): string {
  const key = title.toLowerCase();
  let count = names.get(key) ?? 0;
  let candidate = title;
  while (names.has(candidate.toLowerCase())) {
    count++;
    candidate = `${title} (${count})`;
  }
  names.set(key, count);
  names.set(candidate.toLowerCase(), 0);
  return candidate;
}

export function missingChunks(total: number, completed: number[]): number {
  const saved = new Set(completed);
  let missing = 0;
  for (let i = 0; i < total; i++) {
    if (!saved.has(i))
      missing++;
  }
  return missing;
}

export async function finishCollection(taskId: string, total: number, deps: {
  getTasks: () => DownloadTask[];
  loadTasks: () => Promise<void>;
}) {
  await deps.loadTasks();
  const tasks = deps.getTasks();
  const task = tasks.find(t => t.id === taskId);
  if (!task || !isTaskRunning(tasks, taskId))
    return;
  if (!total)
    throw new Error('没有可下载的内容');
  const missing = missingChunks(total, task.completedChunks);
  if (missing)
    throw new Error(`${missing}/${total} 项未完成，请继续下载以补齐缺失内容`);
  await invokePlugin('finalize_collection_download', { taskId });
}
