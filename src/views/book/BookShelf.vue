<script setup lang="ts">
import type { BookChapter, BookItem, BookItemInShelf, BookSource } from '@wuji-tauri/source-extension';
import type { ShelfRow } from '@/utils/shelf';
import { showLoadingToast, showToast } from 'vant';
import { ref } from 'vue';
import ReaderSwitchSource from '@/components/dialog/ReaderSwitchSource.vue';
import ShelfPage from '@/components/shelf/ShelfPage.vue';
import { useBookResume } from '@/hooks/useBookResume';
import { useBookSwitchSource } from '@/hooks/useBookSwitchSource';

import { router } from '@/router';
import { useBookShelfStore, useStore, useSubscribeSourceStore } from '@/store';
import {
  confirmSwitchSource,
  ensureBookSource,
} from '@/utils/bookSourceAccess';

const store = useStore();
const { resumeCached } = useBookResume();
const shelfStore = useBookShelfStore();
const subscribeStore = useSubscribeSourceStore();

const pendingChapterId = ref<string>();
const pendingChapter = ref<BookChapter>();

const {
  showSwitchSourceDialog,
  allSourceResults,
  switchTargetBook,
  searchAllSources,
  openSwitchSource,
  switchSource,
  isSearching,
  searchProgress,
} = useBookSwitchSource();

function rememberPendingChapter(
  book: BookItemInShelf,
  chapterId?: string,
) {
  pendingChapterId.value
    = chapterId || book.lastReadChapter?.id || book.book.chapters?.[0]?.id;
  pendingChapter.value
    = book.lastReadChapter
      || book.book.chapters?.find(c => c.id === pendingChapterId.value)
      || (pendingChapterId.value
        ? ({ id: pendingChapterId.value, title: '' } as BookChapter)
        : undefined);
}
async function continueToBook(source: BookSource, book: BookItemInShelf, chapterId?: string) {
  if (!book.book.chapters?.length) {
    const t = showLoadingToast({
      message: '正在获取章节',
      duration: 0,
      closeOnClick: true,
      closeOnClickOverlay: false,
    });
    const detail = await store.bookDetail(source, book.book, { silent: true }).catch(() => null).finally(() => t.close());
    if (!detail?.chapters?.length) {
      rememberPendingChapter(book, chapterId);
      if (await confirmSwitchSource('获取章节列表失败，是否换源搜索？'))
        openSwitchSource(book.book);
      return;
    }
    book.book = detail;
  }

  chapterId ||= book.lastReadChapter?.id || book.book.chapters![0].id;
  if (!book.book.chapters?.some(chapter => chapter.id === chapterId)) {
    showToast('上次阅读的章节已变化，请重新选择');
    router.push({ name: 'BookDetail', params: { bookId: book.book.id, sourceId: book.book.sourceId } });
    return;
  }
  router.push({
    name: 'BookRead',
    params: {
      bookId: book.book.id,
      sourceId: book.book.sourceId,
      chapterId,
    },
  });
}

async function toBook(book: BookItemInShelf, chapterId?: string) {
  if (await resumeCached(book.book, undefined, chapterId))
    return;
  const loaded = await subscribeStore.waitForLoaded();
  if (!loaded) {
    showToast('订阅源加载超时，请稍后重试');
    return;
  }

  const ensured = await ensureBookSource(book.book.sourceId);
  if (!ensured.ok) {
    if (ensured.action === 'switch') {
      rememberPendingChapter(book, chapterId);
      openSwitchSource(book.book);
    }
    return;
  }

  await continueToBook(ensured.source, book, chapterId);
}

async function onSelectSwitchSource(newBookItem: BookItem) {
  await switchSource(newBookItem, {
    chapterId: pendingChapterId.value,
    readingChapter: pendingChapter.value,
    originalChapters: switchTargetBook.value?.chapters,
  });
}

function resume({ entry }: ShelfRow) {
  if ('book' in entry)
    toBook(entry).catch(() => showToast('加载失败，请稍后重试'));
}
function changeSource({ entry }: ShelfRow) {
  if ('book' in entry) {
    rememberPendingChapter(entry);
    openSwitchSource(entry.book);
  }
}
</script>

<template>
  <div class="h-full">
    <ShelfPage
      kind="book" :shelves="shelfStore.bookShelf"
      :create="shelfStore.createBookShelf" :remove="shelfStore.removeBookShelf"
      @resume="resume" @switch-source="changeSource"
    />
    <ReaderSwitchSource
      v-model:show="showSwitchSourceDialog" kind="book"
      :item="switchTargetBook"
      :search-result="allSourceResults"
      :searching="isSearching"
      :search-progress="searchProgress"
      :current-chapter="pendingChapter"
      :search="searchAllSources"
      :select="onSelectSwitchSource"
    />
  </div>
</template>
