import type { DownloadTask } from './types';

export function downloadState(status: DownloadTask['status']) {
  const key = (typeof status === 'string' ? status : Object.keys(status ?? {})[0] || '').toLowerCase();
  switch (key) {
    case 'pending':
    case 'downloading':
    case 'paused':
    case 'completed':
      return key;
    case 'error':
      return 'failed';
    default:
      return 'unknown';
  }
}

export const downloadTabs = { all: '全部', downloading: '进行中', paused: '已暂停', failed: '失败', completed: '已完成' };

export function groupDownloads(tasks: DownloadTask[]) {
  const groups: Record<keyof typeof downloadTabs, DownloadTask[]> = {
    all: tasks,
    downloading: [],
    paused: [],
    failed: [],
    completed: [],
  };
  for (const task of tasks) {
    const state = downloadState(task.status);
    if (state !== 'unknown')
      groups[state === 'pending' ? 'downloading' : state].push(task);
  }
  return groups;
}

export function matchesDownload(task: DownloadTask, category: string, keyword: string) {
  return !task.id.includes('_sub_') && (!category || task.category === category)
    && (!keyword || [task.title, task.savePath, task.sourceId].some(value => value?.toLowerCase().includes(keyword)));
}

export function downloadPercent(task: DownloadTask, collection: boolean) {
  let ratio = 0;
  if (!collection && task.totalSize > 0) {
    ratio = task.downloadedSize / task.totalSize;
  }
  else if (task.totalChunks && task.totalChunks > 0) {
    const count = task.totalChunks;
    const completed = new Set(task.completedChunks.filter(i => i >= 0 && i < count));
    let total = completed.size;
    for (const [key, partial] of Object.entries(task.chunkProgress || {})) {
      const index = Number(key);
      if (index >= 0 && index < count && index < 1000000 && !completed.has(index) && Number.isFinite(partial))
        total += Math.max(0, Math.min(1, partial));
    }
    ratio = total / count;
  }
  return Math.max(0, Math.min(99, Math.floor(ratio * 100)));
}

export function remainingTime(task: DownloadTask, collection: boolean) {
  if (collection || !task.bytesPerSecond || task.bytesPerSecond <= 0 || task.totalSize <= task.downloadedSize)
    return '';
  const seconds = Math.ceil((task.totalSize - task.downloadedSize) / task.bytesPerSecond);
  if (seconds < 60)
    return `约 ${seconds} 秒`;
  if (seconds < 3600)
    return `约 ${Math.ceil(seconds / 60)} 分钟`;
  return `约 ${Math.floor(seconds / 3600)} 小时 ${Math.floor(seconds % 3600 / 60)} 分钟`;
}
