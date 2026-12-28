<script setup lang="ts">
import type { ComicItem } from '@wuji-tauri/source-extension';
import type { ComicSource } from '@/types';
import type { ComicHistory } from '@/types/comic';
import { storeToRefs } from 'pinia';
import { showConfirmDialog, showLoadingToast, showToast } from 'vant';
import { ref, useTemplateRef } from 'vue';
import ComicSourcePicker from '@/components/dialog/ComicSourcePicker.vue';
import PlatformSwitch from '@/components/platform/PlatformSwitch.vue';
import { useSourceSearch } from '@/hooks/useSourceSearch';
import AppComicList from '@/layouts/app/comic/ComicList.vue';
import DesktopComicList from '@/layouts/desktop/comic/ComicList.vue';
import { router } from '@/router';
import {
  useComicShelfStore,
  useStore,
  useSubscribeSourceStore,
} from '@/store';
import { shouldLoadHomeRecommend } from '@/utils/homeRecommend';
import { ensureSource } from '@/utils/sourceAccess';
import { listAction } from '@/utils/sourceListRequest';

const store = useStore();
const comicShelfStore = useComicShelfStore();
const subscribeStore = useSubscribeSourceStore();
const { comicHistory } = storeToRefs(comicShelfStore);
const { comicSources } = storeToRefs(store);

const searchValue = ref('');
const picker = useTemplateRef('picker');

const recommend = listAction(
  async (signal: AbortSignal, force: boolean = false) => {
    await Promise.all(
      comicSources.value.map(async (source) => {
        if (!shouldLoadHomeRecommend(source.item.id, source.list, force))
          return;
        if (signal.aborted)
          return;
        await store.comicRecommendList(source, 1, undefined, signal);
      }),
    );
  },
);

const search = useSourceSearch(comicSources, searchValue, recommend, {
  list: (source, text, signal) => store.comicSearch(source, text, 1, signal),
}, () => subscribeStore.waitForLoaded(10000, false));

const toPage = listAction(
  async (
    signal: AbortSignal,
    source: ComicSource,
    pageNo?: number,
    type?: string,
    showLoading = false,
  ) => {
    const toast = showLoading
      ? showLoadingToast({
          message: '加载中',
          duration: 0,
          closeOnClick: true,
          closeOnClickOverlay: false,
        })
      : null;
    try {
      if (!searchValue.value) {
        await store.comicRecommendList(source, pageNo, type, signal);
      }
      else {
        await store.comicSearch(source, searchValue.value, pageNo, signal);
      }
    }
    finally {
      toast?.close();
    }
  },
);
function toDetail(source: ComicSource, item: ComicItem) {
  router.push({
    name: 'ComicDetail',
    params: {
      comicId: item.id,
      sourceId: source.item.id,
    },
  });
}

async function hisrotyToComic(comic: ComicHistory) {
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

  const chapterId = comic.lastReadChapter?.id || comic.comic.chapters![0].id;
  router.push({
    name: 'ComicRead',
    params: {
      comicId: comic.comic.id,
      sourceId: comic.comic.sourceId,
      chapterId,
    },
  });
}

function clearHistory(id?: string, sourceId?: string) {
  showConfirmDialog({
    title: '提示',
    message: id ? '移除此条历史？已开启的历史同步会同步删除记录。' : '清空本分类历史？已开启的历史同步会同步删除记录。',
    confirmButtonText: '确定',
    cancelButtonText: '取消',
  }).then((confirm) => {
    if (confirm === 'confirm') {
      comicShelfStore.clearComicHistory(id, sourceId);
    }
  }).catch(() => {});
}

async function openBaseUrl(source: ComicSource) {
  const sc = await store.sourceClass(source.item);
  if (sc && sc.baseUrl) {
    // open(sc.baseUrl);
  }
}
</script>

<template>
  <PlatformSwitch>
    <ComicSourcePicker ref="picker" />
    <template #app>
      <AppComicList
        v-model:search-value="searchValue"
        :comic-sources="comicSources"
        :comic-history="comicHistory"
        :recommend="recommend"
        :search="search"
        :to-page="toPage"
        :to-detail="toDetail"
        :history-to-comic="hisrotyToComic"
        :clear-history="clearHistory"
        :open-base-url="openBaseUrl"
      />
    </template>
    <template #desktop>
      <DesktopComicList
        v-model:search-value="searchValue"
        :comic-sources="comicSources"
        :comic-history="comicHistory"
        :recommend="recommend"
        :search="search"
        :to-page="toPage"
        :to-detail="toDetail"
        :history-to-comic="hisrotyToComic"
        :clear-history="clearHistory"
        :open-base-url="openBaseUrl"
      />
    </template>
  </PlatformSwitch>
</template>

<style scoped lang="less"></style>
