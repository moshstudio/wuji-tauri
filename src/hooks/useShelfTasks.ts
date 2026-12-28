import type { Entry, Shelf, ShelfRow } from '@/utils/shelf';
import { cloneDeep } from 'lodash';
import { showConfirmDialog, showToast } from 'vant';
import { onDeactivated, onUnmounted, ref } from 'vue';
import { useDownloadStore, useStore, useSubscribeSourceStore } from '@/store';
import { entries, media } from '@/utils/shelf';
import { mediaKey, sameMedia } from '@/utils/shelfIdentity';
import { runSourceBatch } from '@/utils/sourceBatch';

export function useShelfTasks(groups: () => Shelf[]) {
  const store = useStore();
  const downloads = useDownloadStore();
  const subscriptions = useSubscribeSourceStore();
  const progress = ref('');
  let controller: AbortController | undefined;
  function stop() {
    controller?.abort();
    controller = undefined;
    progress.value = '';
  }
  onDeactivated(stop);
  onUnmounted(stop);

  async function fetchDetail(entry: Entry) {
    const item = media(entry);
    const options = { silent: true };
    if ('book' in entry) {
      const source = store.getBookSource(item.sourceId);
      const book = source && await store.bookDetail(source, cloneDeep(entry.book), options);
      if (book?.chapters?.length && sameMedia(book, item))
        return { book };
    }
    if ('comic' in entry) {
      const source = store.getComicSource(item.sourceId);
      const comic = source && await store.comicDetail(source, cloneDeep(entry.comic), options);
      if (comic?.chapters?.length && sameMedia(comic, item))
        return { comic };
    }
    if ('video' in entry) {
      const source = store.getVideoSource(item.sourceId);
      const video = source && await store.videoDetail(source, cloneDeep(entry.video), options);
      if (video?.resources?.some(r => r.episodes?.length) && sameMedia(video, item))
        return { video };
    }
    return null;
  }

  async function refresh(rows: ShelfRow[]) {
    if (progress.value || !rows.length)
      return;
    controller = new AbortController();
    const { signal } = controller;
    let failed = 0;
    let updated = 0;
    let done = 0;
    progress.value = `刷新中 0/${rows.length}`;
    try {
      if (!await subscriptions.waitForLoaded()) {
        if (!signal.aborted)
          showToast('订阅源加载超时，请稍后重试');
        return;
      }
      const byKey = new Map<string, Entry[]>();
      for (const group of groups()) {
        for (const entry of entries(group)) {
          const key = mediaKey(media(entry));
          const copies = byKey.get(key) || [];
          copies.push(entry);
          byKey.set(key, copies);
        }
      }
      const jobs = rows.map(row => ({ row, state: 'idle' as const }));
      await runSourceBatch(jobs, signal, job => fetchDetail(job.row.entry), ({ row }, result) => {
        if (!result) {
          failed++;
        }
        else {
          const old = media(row.entry);
          const before = 'chapters' in old ? old.chapters?.length : 'resources' in old ? old.resources?.reduce((n, r) => n + (r.episodes?.length || 0), 0) : 0;
          const after = result.book?.chapters?.length || result.comic?.chapters?.length || result.video?.resources?.reduce((n, r) => n + (r.episodes?.length || 0), 0);
          if ((after || 0) > (before || 0))
            updated++;
          for (const copy of byKey.get(row.key) || []) {
            if ('book' in copy && result.book)
              copy.book = result.book;
            if ('comic' in copy && result.comic)
              copy.comic = result.comic;
            if ('video' in copy && result.video) {
              const { lastWatchResourceId, lastWatchEpisodeId } = copy.video;
              copy.video = { ...result.video, lastWatchResourceId, lastWatchEpisodeId };
            }
          }
        }
        progress.value = `刷新中 ${++done}/${rows.length}`;
      });
      if (!signal.aborted)
        showToast(`已刷新 ${done} 项，${updated} 项有更新，${failed} 项失败`);
    }
    finally {
      if (!signal.aborted)
        stop();
    }
  }

  async function downloadOne(entry: Entry, signal: AbortSignal) {
    const item = media(entry);
    if ('book' in entry || 'comic' in entry) {
      const work = 'book' in entry ? entry.book : entry.comic;
      const detail = work.chapters?.length ? null : await fetchDetail(entry);
      const data = detail?.book || detail?.comic || work;
      if (signal.aborted || !data.chapters?.length)
        return false;
      return downloads.startChapterDownload('book' in entry ? 'Book' : 'Comic', data, item.sourceId, 1, data.chapters.length);
    }
    if ('video' in entry) {
      const source = store.getVideoSource(item.sourceId);
      if (!source)
        return false;
      const v = entry.video.resources?.some(r => r.episodes?.length) ? entry.video : (await fetchDetail(entry))?.video;
      const resource = v?.resources?.find(r => r.id === v.lastWatchResourceId && r.episodes?.length) || v?.resources?.find(r => r.episodes?.length);
      if (signal.aborted || !v || !resource?.episodes?.length)
        return false;
      return downloads.startVideoCollectionDownload(v, source, resource, resource.episodes.map(e => e.id));
    }
    const source = store.getPhotoSource(item.sourceId);
    if (!source)
      return false;
    return downloads.startPhotoAlbumDownload(entry, source);
  }

  async function download(rows: ShelfRow[]) {
    if (!rows.length || progress.value)
      return;
    const confirmed = await showConfirmDialog({
      title: '下载所选内容',
      message: `将为 ${rows.length} 项收藏创建完整下载任务，可能占用较多流量和存储空间。视频使用上次观看或首条可用线路。`,
      confirmButtonText: '开始下载',
    }).catch(() => false);
    if (!confirmed || progress.value || !await downloads.checkPermission())
      return;
    let added = 0;
    let done = 0;
    controller = new AbortController();
    const { signal } = controller;
    try {
      for (const row of rows) {
        if (signal.aborted)
          return;
        progress.value = `添加任务 ${++done}/${rows.length}`;
        if (await downloadOne(row.entry, signal).catch(() => false))
          added++;
      }
      if (!signal.aborted)
        showToast(`已添加 ${added} 项，跳过或失败 ${rows.length - added} 项`);
    }
    finally {
      if (!signal.aborted)
        stop();
    }
  }
  return { refresh, progress, download, stop };
}
