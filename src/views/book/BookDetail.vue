<script setup lang="ts">
import type { BookChapter, BookItem } from '@wuji-tauri/source-extension';
import type { BookSource } from '@/types';
import type { OfflineBook } from '@/utils/offlineBooks';
import { storeToRefs } from 'pinia';
import { showFailToast, showToast } from 'vant';
import { computed, onActivated, ref, watch } from 'vue';
import ReaderSwitchSource from '@/components/dialog/ReaderSwitchSource.vue';
import ChapterDownloadSheet from '@/components/download/ChapterDownloadSheet.vue';
import PlatformSwitch from '@/components/platform/PlatformSwitch.vue';
import { useBookResume } from '@/hooks/useBookResume';
import { useBookSwitchSource } from '@/hooks/useBookSwitchSource';
import { usePageDataLoader } from '@/hooks/usePageDataLoader';
import { startSourceSwitch } from '@/hooks/useShelfSourceSwitch';
import AppBookDetail from '@/layouts/app/book/BookDetail.vue';
import DesktopBookDetail from '@/layouts/desktop/book/BookDetail.vue';
import { router } from '@/router';
import {
  useBookShelfStore,
  useSettingStore,
  useStore,
  useSubscribeSourceStore,
} from '@/store';
import {
  confirmSwitchSource,
  ensureBookSource,
  findBookItemById,
} from '@/utils/bookSourceAccess';
import { latestReading } from '@/utils/chapterDirectory';

const { bookId, sourceId } = defineProps({
  bookId: String,
  sourceId: String,
});

const showChapterDownload = ref(false);

const store = useStore();
const shelfStore = useBookShelfStore();
const settings = useSettingStore();
const subscribeStore = useSubscribeSourceStore();
const { bookShelf } = storeToRefs(shelfStore);

const book = ref<BookItem>();
const { cachedBook } = useBookResume();
const cached = ref<OfflineBook>();
const displayedBook = computed(() => book.value && !book.value.chapters?.length && cached.value
  ? { ...book.value, chapters: cached.value.chapters }
  : book.value);
const bookSource = ref<BookSource>();
const shouldReload = ref(false);
const lastRead = computed(() => book.value && latestReading(book.value, [
  ...bookShelf.value.flatMap(shelf => shelf.books),
  ...(settings.showViewHistory ? shelfStore.bookHistory : []),
]));
const inShelf = computed(() => {
  for (const shelf of bookShelf.value) {
    if (shelf.books.some(book => book.book.id === bookId && book.book.sourceId === sourceId)) {
      return true;
    }
  }
  return false;
});
const showAddShelfSheet = ref(false);
const addShelfActions = computed(() => {
  return bookShelf.value.map(shelf => ({
    name: shelf.name,
    subname: `共 ${shelf.books.length || 0} 本书`,
    callback: () => {
      if (book.value) {
        shelfStore.addToBookShelf(book.value, shelf.id);
      }
      showAddShelfSheet.value = false;
    },
  }));
});

const {
  showSwitchSourceDialog,
  allSourceResults,
  switchTargetBook,
  searchAllSources,
  switchSource,
  openSwitchSource,
  isSearching,
  searchProgress,
} = useBookSwitchSource();

const { run: loadPage, loading, interrupted } = usePageDataLoader({
  onFailed: () => {
    shouldReload.value = true;
    showFailToast('加载失败，请检查网络或订阅源状态');
  },
});

function clear() {
  cached.value = undefined;
  book.value = undefined;
  bookSource.value = undefined;
  shouldReload.value = false;
}

async function loadData() {
  await loadPage(async (signal) => {
    clear();
    if (!bookId || !sourceId) {
      showFailToast('跳转参数错误');
      shouldReload.value = true;
      return true;
    }

    const local = await cachedBook(sourceId, bookId);
    if (signal.aborted)
      return true;
    if (local) {
      cached.value = local;
      book.value = findBookItemById(bookId, sourceId) ?? { id: bookId, sourceId, title: local.title };
    }
    const loaded = await subscribeStore.waitForLoaded(10000, !local);
    if (signal.aborted)
      return true;
    if (local && (!loaded || !store.getBookSource(sourceId))) {
      shouldReload.value = true;
      return true;
    }
    if (!loaded) {
      showFailToast('订阅源加载超时，请稍后重试');
      shouldReload.value = true;
      return true;
    }

    const ensured = await ensureBookSource(sourceId!);
    if (signal.aborted)
      return true;
    if (!ensured.ok) {
      book.value = findBookItemById(bookId, sourceId);
      if (ensured.action === 'switch') {
        if (book.value)
          openSwitchSource(book.value);
        else
          showToast('无法换源：找不到书籍信息');
      }
      shouldReload.value = true;
      return true;
    }
    bookSource.value = ensured.source;

    book.value = store.getBookItem(bookSource.value, bookId) ?? book.value;
    if (!book.value) {
      shouldReload.value = true;
      return false;
    }

    const detail = await store.bookDetail(bookSource.value, book.value, {
      silent: true,
    }).catch(() => null);

    if (signal.aborted)
      return true;

    if (detail?.chapters?.length || (detail && !book.value.chapters?.length)) {
      book.value = detail;
    }
    if (!detail?.chapters?.length && !local) {
      const confirmed = await confirmSwitchSource('获取章节列表失败，是否换源搜索？');
      if (signal.aborted)
        return true;
      if (confirmed)
        openSwitchSource(book.value);
      else
        showToast('章节列表为空');
    }

    shouldReload.value = !detail || !detail.chapters?.length;
    // 已向用户提供换源选择，避免自动重试重复弹出询问。
    return true;
  });
}

function toChapter(_book: BookItem, chapter: BookChapter) {
  router.push({
    name: 'BookRead',
    params: {
      bookId,
      sourceId,
      chapterId: chapter.id,
    },
  });
}

async function onSelectSwitchSource(newBookItem: BookItem) {
  if (!newBookItem.chapters?.length) {
    showToast('章节为空');
    return;
  }
  if (lastRead.value) {
    await switchSource(newBookItem, {
      chapterId: lastRead.value.id,
      readingChapter: lastRead.value,
      originalChapters: book.value?.chapters,
    });
    return;
  }
  startSourceSwitch(book.value, { kind: 'book', item: newBookItem }, false);
  showSwitchSourceDialog.value = false;
  router.push({
    name: 'BookDetail',
    params: {
      bookId: newBookItem.id,
      sourceId: newBookItem.sourceId,
    },
  });
}

watch(
  [() => bookId, () => sourceId],
  () => {
    loadData();
  },
  { immediate: true },
);

function onDownload() {
  if (!bookSource.value || !book.value?.chapters?.length) {
    showToast('下载需要可用的书源和完整目录');
    return;
  }
  showChapterDownload.value = true;
}

onActivated(() => {
  if (!loading.value && (interrupted.value || shouldReload.value)) {
    loadData();
  }
});
</script>

<template>
  <PlatformSwitch>
    <ChapterDownloadSheet
      v-if="book && bookSource"
      v-model:show="showChapterDownload"
      category="Book"
      :item="book"
      :source-id="bookSource.item.id"
    />
    <template #app>
      <AppBookDetail
        :book="displayedBook"
        :book-source="bookSource"
        :last-read="lastRead" :failed="!loading && shouldReload" :in-shelf="inShelf"
        :add-to-shelf="() => (showAddShelfSheet = true)"
        :to-chapter="toChapter"
        :on-download="onDownload"
        @retry="loadData"
      />
    </template>
    <template #desktop>
      <DesktopBookDetail
        :book="displayedBook"
        :book-source="bookSource"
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
    <ReaderSwitchSource
      v-model:show="showSwitchSourceDialog" kind="book"
      :item="switchTargetBook || book"
      :search-result="allSourceResults"
      :searching="isSearching"
      :search-progress="searchProgress"
      :current-chapter="lastRead || book?.chapters?.[0]"
      :search="searchAllSources"
      :select="onSelectSwitchSource"
    />
  </PlatformSwitch>
</template>

<style scoped lang="less"></style>
