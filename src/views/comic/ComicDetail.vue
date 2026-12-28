<script setup lang="ts">
import type { ComicChapter, ComicItem } from '@wuji-tauri/source-extension';
import type { ComicSource } from '@/types';
import { storeToRefs } from 'pinia';
import { showFailToast, showToast } from 'vant';
import { computed, onActivated, ref, useTemplateRef, watch } from 'vue';
import ComicSourcePicker from '@/components/dialog/ComicSourcePicker.vue';
import ChapterDownloadSheet from '@/components/download/ChapterDownloadSheet.vue';
import PlatformSwitch from '@/components/platform/PlatformSwitch.vue';
import { usePageDataLoader } from '@/hooks/usePageDataLoader';
import { previewItem } from '@/hooks/useShelfSourceSwitch';
import AppComicDetail from '@/layouts/app/comic/ComicDetail.vue';
import DesktopComicDetail from '@/layouts/desktop/comic/ComicDetail.vue';
import { router } from '@/router';
import {
  useComicShelfStore,
  useSettingStore,
  useStore,
  useSubscribeSourceStore,
} from '@/store';
import { latestReading } from '@/utils/chapterDirectory';
import { ensureSource } from '@/utils/sourceAccess';

const { comicId, sourceId } = defineProps({
  comicId: String,
  sourceId: String,
});

const picker = useTemplateRef('picker');
const showChapterDownload = ref(false);

const store = useStore();
const shelfStore = useComicShelfStore();
const settings = useSettingStore();
const subscribeStore = useSubscribeSourceStore();
const { comicShelf } = storeToRefs(shelfStore);

const comic = ref<ComicItem>();
const comicSource = ref<ComicSource>();
const shouldReload = ref(false);
const lastRead = computed(() => comic.value && latestReading(comic.value, [
  ...comicShelf.value.flatMap(shelf => shelf.comics),
  ...(settings.showViewHistory ? shelfStore.comicHistory : []),
]));
const inShelf = computed(() => {
  for (const shelf of comicShelf.value) {
    if (shelf.comics.some(comic => comic.comic.id === comicId && comic.comic.sourceId === sourceId)) {
      return true;
    }
  }
  return false;
});
const showAddShelfSheet = ref(false);
const addShelfActions = computed(() => {
  return comicShelf.value.map(shelf => ({
    name: shelf.name,
    subname: `共 ${shelf.comics.length || 0} 本漫画`,
    callback: () => {
      if (comic.value) {
        shelfStore.addToComicSelf(comic.value, shelf.id);
      }
      showAddShelfSheet.value = false;
    },
  }));
});

const { run: loadPage, loading, interrupted } = usePageDataLoader({
  onFailed: () => {
    shouldReload.value = true;
    showFailToast('加载失败，请检查网络或订阅源状态');
  },
});

async function loadData() {
  await loadPage(async (signal) => {
    comic.value = undefined;
    comicSource.value = undefined;
    shouldReload.value = false;

    if (!comicId || !sourceId) {
      showFailToast('跳转参数错误');
      shouldReload.value = true;
      return true;
    }

    const loaded = await subscribeStore.waitForLoaded();
    if (signal.aborted)
      return true;
    if (!loaded) {
      showFailToast('订阅源加载超时，请稍后重试');
      shouldReload.value = true;
      return true;
    }

    const saved = shelfStore.findSavedComic(sourceId, comicId);
    const ensured = await ensureSource(sourceId, 'comic', { silentMissing: !!saved });
    if (signal.aborted)
      return true;
    if (!ensured.ok) {
      if (saved && ensured.action !== 'cancelled') {
        comic.value = saved.comic;
        void picker.value?.offer(saved.comic, saved.lastReadChapter);
      }
      shouldReload.value = true;
      return true;
    }
    comicSource.value = ensured.source;

    const preview = previewItem('comic', sourceId, comicId);
    if (preview?.chapters?.length) {
      comic.value = preview;
      return true;
    }
    comic.value = store.getComicItem(comicSource.value, comicId);
    if (!comic.value) {
      shouldReload.value = true;
      return false;
    }

    const detail = await store.comicDetail(comicSource.value, comic.value, { silent: true }).catch(() => null);

    if (signal.aborted)
      return true;

    if (detail) {
      comic.value = detail;
    }
    if (!detail?.chapters?.length && comic.value)
      void picker.value?.offer(comic.value, lastRead.value, '获取目录失败，是否换源搜索？');

    shouldReload.value = !detail || !detail.chapters?.length;
    return true;
  });
}

function toChapter(_comic: ComicItem, chapter: ComicChapter) {
  router.push({
    name: 'ComicRead',
    params: {
      comicId,
      sourceId,
      chapterId: chapter.id,
    },
  });
}

watch(
  [() => comicId, () => sourceId],
  () => {
    loadData();
  },
  { immediate: true },
);

function onDownload() {
  if (comic.value && comicSource.value) {
    if (!comic.value.chapters?.length) {
      showToast('章节列表加载中，请稍后');
      return;
    }
    showChapterDownload.value = true;
  }
}

onActivated(() => {
  if (!loading.value && (interrupted.value || shouldReload.value)) {
    loadData();
  }
});
</script>

<template>
  <PlatformSwitch>
    <ComicSourcePicker ref="picker" />
    <ChapterDownloadSheet
      v-if="comic && comicSource"
      v-model:show="showChapterDownload"
      category="Comic"
      :item="comic"
      :source-id="comicSource.item.id"
    />
    <template #app>
      <AppComicDetail
        :comic="comic"
        :comic-source="comicSource"
        :last-read="lastRead" :failed="!loading && shouldReload" :in-shelf="inShelf"
        :add-to-shelf="() => (showAddShelfSheet = true)"
        :to-chapter="toChapter"
        :on-download="onDownload"
        @retry="loadData"
      />
    </template>
    <template #desktop>
      <DesktopComicDetail
        :comic="comic"
        :comic-source="comicSource"
        :last-read="lastRead" :failed="!loading && shouldReload" :in-shelf="inShelf"
        :add-to-shelf="() => (showAddShelfSheet = true)"
        :to-chapter="toChapter"
        :on-download="onDownload"
        @retry="loadData"
      />
    </template>
    <van-action-sheet
      v-model:show="showAddShelfSheet" class="media-sheet"
      teleport="body"
      title="添加到书架"
      :actions="addShelfActions"
    />
  </PlatformSwitch>
</template>

<style scoped lang="less"></style>
