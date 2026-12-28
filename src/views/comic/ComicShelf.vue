<script setup lang="ts">
import type {
  ComicItemInShelf,
} from '@wuji-tauri/source-extension';
import type { ShelfRow } from '@/utils/shelf';
import { showLoadingToast, showToast } from 'vant';
import { useTemplateRef } from 'vue';
import ComicSourcePicker from '@/components/dialog/ComicSourcePicker.vue';
import ShelfPage from '@/components/shelf/ShelfPage.vue';

import { router } from '@/router';
import { useComicShelfStore, useStore, useSubscribeSourceStore } from '@/store';
import { ensureSource } from '@/utils/sourceAccess';

const store = useStore();
const shelfStore = useComicShelfStore();
const subscribeStore = useSubscribeSourceStore();
const picker = useTemplateRef('picker');

async function toComic(comic: ComicItemInShelf, chapterId?: string) {
  const loaded = await subscribeStore.waitForLoaded();
  if (!loaded) {
    showToast('订阅源加载超时，请稍后重试');
    return;
  }
  const ensured = await ensureSource(comic.comic.sourceId, 'comic', { silentMissing: true });
  if (!ensured.ok) {
    if (ensured.action !== 'cancelled')
      await picker.value?.offer(comic.comic, comic.lastReadChapter);
    return;
  }
  const source = ensured.source;
  if (!comic.comic.chapters?.length) {
    // 章节为空，获取章节
    const t = showLoadingToast({
      message: '正在获取章节',
      duration: 0,
      closeOnClick: true,
      closeOnClickOverlay: false,
    });
    const detail = await store.comicDetail(source, comic.comic, { silent: true }).catch(() => null).finally(() => t.close());
    if (!detail?.chapters?.length) {
      await picker.value?.offer(comic.comic, comic.lastReadChapter, '获取目录失败，是否换源搜索？');
      return;
    }
    comic.comic = detail;
  }

  chapterId ||= comic.lastReadChapter?.id || comic.comic.chapters![0].id;
  if (!comic.comic.chapters?.some(chapter => chapter.id === chapterId)) {
    showToast('上次阅读的章节已变化，请重新选择');
    router.push({ name: 'ComicDetail', params: { comicId: comic.comic.id, sourceId: comic.comic.sourceId } });
    return;
  }
  router.push({
    name: 'ComicRead',
    params: {
      comicId: comic.comic.id,
      sourceId: comic.comic.sourceId,
      chapterId,
    },
  });
}

function resume({ entry }: ShelfRow) {
  if ('comic' in entry)
    toComic(entry).catch(() => showToast('加载失败，请稍后重试'));
}

function changeSource({ entry }: ShelfRow) {
  if ('comic' in entry)
    picker.value?.open(entry.comic, entry.lastReadChapter);
}
</script>

<template>
  <div class="h-full">
    <ShelfPage
      kind="comic" :shelves="shelfStore.comicShelf"
      :create="shelfStore.createComicShelf" :remove="shelfStore.removeComicShelf"
      @resume="resume" @switch-source="changeSource"
    />
    <ComicSourcePicker ref="picker" />
  </div>
</template>
