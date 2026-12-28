<script setup lang="ts">
import type { ComicChapter, ComicItem } from '@wuji-tauri/source-extension';
import { showConfirmDialog, showToast } from 'vant';
import { shallowRef } from 'vue';
import { useComicSourceSearch } from '@/hooks/useReaderSourceSearch';
import { pendingSourceSwitch, startSourceSwitch } from '@/hooks/useShelfSourceSwitch';
import { router } from '@/router';
import { useStore } from '@/store';
import { matchComicChapter, refreshComicCatalog } from '@/utils/readerSources';
import ReaderSwitchSource from './ReaderSwitchSource.vue';

const store = useStore();
const { showSwitchSourceDialog, allSourceResults, searchAllSources, openSwitchSource, isSearching, searchProgress, target } = useComicSourceSearch();
const chapter = shallowRef<ComicChapter>();

function open(item?: ComicItem, current?: ComicChapter) {
  if (!item)
    return;
  chapter.value = current;
  openSwitchSource(item);
}

async function offer(item: ComicItem, current?: ComicChapter, message = '当前漫画源不可用，是否换源搜索？') {
  const route = router.currentRoute.value;
  const confirmed = await showConfirmDialog({
    title: '换源搜索',
    message,
    confirmButtonText: '换源',
    cancelButtonText: '取消',
  }).then(() => true, () => false);
  if (confirmed && route === router.currentRoute.value)
    open(item, current);
}

async function select(item: ComicItem) {
  if (!item.chapters?.length)
    return;
  const current = chapter.value;
  const match = current ? matchComicChapter(item.chapters, current, target.value?.chapters) : undefined;
  if (match?.exact)
    match.chapter.readingPage = current?.readingPage;
  showSwitchSourceDialog.value = false;
  startSourceSwitch(target.value, { kind: 'comic', item }, !!current && !match?.exact);
  const params = { comicId: item.id, sourceId: item.sourceId };
  if (current && !match) {
    await router.push({ name: 'ComicDetail', params });
    return;
  }
  const source = store.getComicSource(item.sourceId);
  if (source && !pendingSourceSwitch('comic', item)) {
    if (match && !match.exact)
      showToast(`未精确匹配，已打开：${match.chapter.title}`);
    refreshComicCatalog(store.getComicItem(source, item.id), item);
  }
  await router.push({
    name: 'ComicRead',
    params: { ...params, chapterId: (match?.chapter ?? item.chapters[0]).id },
  });
}

defineExpose({ open, offer });
</script>

<template>
  <ReaderSwitchSource
    v-model:show="showSwitchSourceDialog" kind="comic" :item="target" :current-chapter="chapter"
    :searching="isSearching" :search-progress="searchProgress" :search-result="allSourceResults"
    :search="searchAllSources" :select="select"
  />
</template>
