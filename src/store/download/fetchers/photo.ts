import type { PhotoItem, PhotoSource } from '@wuji-tauri/source-extension';
import type { DownloadTask } from '../types';
import pLimit from 'p-limit';
import { sanitizePathName } from '@/utils';
import { useStore } from '../../store';
import { finishCollection, invokePlugin, isTaskRunning, TASK_PREFIX } from '../utils';

export async function runPhotoAlbumFetcher(
  photo: PhotoItem,
  source: PhotoSource,
  taskId: string,
  deps: {
    getTasks: () => DownloadTask[];
    addTask: (task: any) => Promise<void>;
    runBackgroundTask: (id: string, fn: () => Promise<void>) => void;
    loadTasks: () => Promise<void>;
  },
) {
  return deps.runBackgroundTask(taskId, async () => {
    const store = useStore();
    let totalImages = 0;

    const fetchPage = async (p: number) => {
      if (photo.noDetail)
        return { photos: [photo.cover].flat(), photosHeaders: photo.coverHeaders, totalPage: 1 };
      for (let retry = 0; retry < 3; retry++) {
        const res = await store.photoDetail(source, photo, p, {
          silent: true,
        });
        if (res)
          return res;
        if (retry < 2)
          await new Promise(r => setTimeout(r, 1500));
      }
      return null;
    };

    const firstPage = await fetchPage(1);
    if (!firstPage)
      throw new Error('获取相册详情失败');

    const totalPage = Number(firstPage.totalPage) || 1;
    const chunkLimit = pLimit(10);

    for (let p = 1; p <= totalPage; p++) {
      if (!isTaskRunning(deps.getTasks(), taskId))
        return;
      const detail = p === 1 ? firstPage : await fetchPage(p);
      if (!detail?.photos?.length)
        throw new Error(`相册第 ${p} 页加载失败`);
      const pageImagesCount = detail.photos.length;
      const currentTotal = totalImages + pageImagesCount;

      // 动态更新总张数
      const tasks = deps.getTasks();
      const currentTask = tasks.find(t => t.id === taskId);
      const oldTotalChunks = currentTask?.totalChunks ?? 0;

      if (currentTask && (oldTotalChunks < currentTotal || (p === totalPage && oldTotalChunks !== currentTotal)))
        await deps.addTask({ ...currentTask, totalChunks: currentTotal });

      const pagePushPromises = detail.photos.map((imgUrl, iInPage) => {
        const currentIndex = totalImages + iInPage;
        return chunkLimit(() =>
          invokePlugin('download_remote_chunk', {
            taskId,
            index: currentIndex,
            url: imgUrl,
            title: `${currentIndex + 1}`,
            headers: detail.photosHeaders || {},
          }),
        );
      });
      // 等待所有当前页的图片下载尝试完成，避免单张失败中断整个任务
      await Promise.allSettled(pagePushPromises);
      totalImages += pageImagesCount;
    }

    await finishCollection(taskId, totalImages, deps);
  });
}

export function getPhotoTaskId(photo: PhotoItem) {
  return `photo_${sanitizePathName(photo.id)}_${Date.now()}`;
}

export function getPhotoAlbumTaskId(photo: PhotoItem) {
  return `${TASK_PREFIX.PHOTO_ALBUM}${sanitizePathName(photo.sourceId)}_${sanitizePathName(photo.id)}`;
}

export function getPhotoSavePath(photo: PhotoItem) {
  return `${sanitizePathName(photo.title || String(Date.now()), { removeSpaces: false })}.jpg`;
}

export function getPhotoAlbumSavePath(photo: PhotoItem, taskId: string) {
  return sanitizePathName(photo.title || taskId, {
    removeSpaces: false,
  });
}
