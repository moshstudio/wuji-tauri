import type { Activity } from '@/utils/recentActivity';
import { showToast } from 'vant';
import { useRouter } from 'vue-router';
import { useSongStore, useSubscribeSourceStore } from '@/store';
import { useSongActivity } from '@/store/songActivity';
import { ensureSource } from '@/utils/sourceAccess';

export function useResumeActivity() {
  const router = useRouter();
  const subscriptions = useSubscribeSourceStore();
  return async ({ id, sourceId, chapterId, kind }: Activity) => {
    if (!await subscriptions.waitForLoaded()) {
      showToast('订阅源加载超时，请稍后重试');
      return;
    }
    if (kind === 'song') {
      const row = useSongActivity().history.find(item => item.song.id === id && item.song.sourceId === sourceId);
      if (row)
        await useSongStore().resumeSong(row.song);
      return;
    }
    if (kind === 'video') {
      if ((await ensureSource(sourceId, 'video')).ok)
        await router.push({ name: 'VideoDetail', params: { sourceId, videoId: id } });
    }
    else if (kind === 'book') {
      await router.push(chapterId
        ? { name: 'BookRead', params: { sourceId, bookId: id, chapterId } }
        : { name: 'BookDetail', params: { sourceId, bookId: id } });
    }
    else {
      await router.push(chapterId
        ? { name: 'ComicRead', params: { sourceId, comicId: id, chapterId } }
        : { name: 'ComicDetail', params: { sourceId, comicId: id } });
    }
  };
}
