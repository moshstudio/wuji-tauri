<script setup lang="ts">
import type {
  BookChapter,
  BookItem,
} from '@wuji-tauri/source-extension';
import type { BookSource } from '@/types';
import type { OfflineBook } from '@/utils/offlineBooks';
import type { LineData } from '@/utils/reader/types';
import { useDocumentVisibility, useEventListener } from '@vueuse/core';
import { storeToRefs } from 'pinia';
import { keepScreenOn } from 'tauri-plugin-keep-screen-on-api';
import { showToast } from 'vant';
import { computed, nextTick, onActivated, onDeactivated, onUnmounted, ref, toRaw, watch } from 'vue';
import { useRoute } from 'vue-router';
import MembershipCornerBadge from '@/components/badge/MembershipCornerBadge.vue';
import BookThemePicker from '@/components/book/BookThemePicker.vue';
import ReaderSwitchSource from '@/components/dialog/ReaderSwitchSource.vue';
import ChapterDownloadSheet from '@/components/download/ChapterDownloadSheet.vue';
import ReaderFeedback from '@/components/reader/ReaderFeedback.vue';
import SourceReplacement from '@/components/reader/SourceReplacement.vue';
import { useBookResume } from '@/hooks/useBookResume';
import { useBookSwitchSource } from '@/hooks/useBookSwitchSource';
import { useForegroundChapter } from '@/hooks/useForegroundChapter';
import { pendingSourceSwitch, previewItem } from '@/hooks/useShelfSourceSwitch';
import { useStatusBar } from '@/hooks/useStatusBar';
import { router } from '@/router';
import {
  useBookChapterStore,
  useBookShelfStore,
  useBookStore,
  useDisplayStore,
  useServerStore,
  useSettingStore,
  useStore,
  useSubscribeSourceStore,
  useTTSStore,
} from '@/store';
import { useBackStore } from '@/store/backStore';
import { useCloudSyncScheduler } from '@/store/cloudSyncScheduler';
import { retryOnFalse, sleep } from '@/utils';
import {
  confirmSwitchSource,
  ensureBookSource,
  findBookItemById,
  findMatchedChapter,
  getChapterIndex,
} from '@/utils/bookSourceAccess';
import { loadReadFont } from '@/utils/font';
import { showMembershipBadge } from '@/utils/membershipBadge';
import { restoreReadingPosition } from '@/utils/offlineBooks';
import { createSharedTask } from '@/utils/sharedTask';
import { showVipDialog } from '@/utils/vip';
import BookReadScroller from './BookReadScroller.vue';

import BookReadSwiper from './BookReadSwiper.vue';

const {
  chapterId,
  bookId,
  sourceId,
  isPrev = 'false',
} = defineProps<{
  chapterId: string;
  bookId: string;
  sourceId: string;
  isPrev?: string;
}>();

const { cachedBook, progress, readingRecord } = useBookResume();
const sync = useCloudSyncScheduler();
const restoredPosition = ref(0);
let applyingPosition = false;
const cachedDirectory = ref<OfflineBook>();
const errorMessage = ref('');
const readerVisit = ref(0);
const chapterStore = useBookChapterStore();
const settings = useSettingStore();
const isPrevBool = computed(() => isPrev === 'true');

const store = useStore();
const backStore = useBackStore();
const displayStore = useDisplayStore();
const bookStore = useBookStore();
useStatusBar(() => displayStore.isAppView && bookStore.currTheme.name !== '默认'
  ? bookStore.currTheme.bgColor
  : undefined);
const shelfStore = useBookShelfStore();
const ttsStore = useTTSStore();
const showChapterDownload = ref(false);
const loadingMessage = ref('');
const chapterFailed = ref(false);
const isRefreshingChapters = ref(false);
const subscribeStore = useSubscribeSourceStore();
const { webFonts } = storeToRefs(bookStore);
watch(() => bookStore.fontFamily, loadReadFont, { immediate: true });
watch(() => displayStore.showViewSettingDialog, (visible) => {
  if (visible)
    webFonts.value.forEach(font => loadReadFont(font.family));
});
const { bookShelf } = storeToRefs(shelfStore);
const route = useRoute();
const restoringPath = ref(router.options.history.state.restoreTab ? route.fullPath : '');
let displayedAt = 0;
let lastSavedChapter: string | undefined;

const bookSource = ref<BookSource>();
const book = ref<BookItem>();
const chapterList = ref<BookChapter[]>([]);
const readingChapter = ref<BookChapter>();
const readingChapterContent = ref<string>();
const prevChapterContent = ref<string>();
const nextChapterContent = ref<string>();

function hasGapBefore(id: string) {
  return !book.value?.chapters?.length && !!cachedDirectory.value?.gaps.has(id);
}

function saveProgress(item: BookItem, chapter: BookChapter, page?: number, first?: LineData) {
  if (applyingPosition || item !== book.value || chapterFailed.value)
    return;
  if (page !== undefined && first) {
    chapter.readingPage = page;
    chapter.readingParagraph = first.pIndex;
    chapter.readingOffset = first.textIndex;
  }
  if (pendingSourceSwitch('book', item)) {
    if (chapter === readingChapter.value && readingChapterContent.value)
      shelfStore.updateBookHistoryInfo(item, chapter);
    return;
  }
  shelfStore.updateBookReadInfo(item, chapter);
  displayedAt = Date.now();
  if (lastSavedChapter && lastSavedChapter !== chapter.id)
    void sync.flushNow();
  lastSavedChapter = chapter.id;
  if (cachedDirectory.value && settings.recordHistory)
    chapterStore.forgetLegacyPosition(cachedDirectory.value.cacheId);
}

const showReadModeSheet = ref(false);
interface ReadModeAction {
  name: string;
  value: 'slide' | 'scroll';
}

const readModeActions = computed(() => [
  { name: '侧滑翻页', value: 'slide', color: bookStore.readMode === 'slide' ? 'var(--van-primary-color)' : undefined },
  { name: '上下滚动', value: 'scroll', color: bookStore.readMode === 'scroll' ? 'var(--van-primary-color)' : undefined },
]);

function onSelectReadMode(action: ReadModeAction) {
  bookStore.readMode = action.value;
  showReadModeSheet.value = false;
}

const serverStore = useServerStore();

interface FontOption {
  label: string;
  family: string;
  feature?: string;
}

function selectFont(font: FontOption) {
  if (font.feature && !serverStore.hasFeature(font.feature)) {
    showVipDialog('此字体VIP可用, 是否去开通会员？', 'VIP功能');
    return;
  }
  bookStore.fontFamily = font.family;
}

const bookInShelf = computed(() => {
  if (!book.value)
    return false;
  for (const item of bookShelf.value) {
    for (const book of item.books) {
      if (book.book.id === bookId && book.book.sourceId === sourceId) {
        return true;
      }
    }
  }
  return false;
});

const showSelectShelf = ref(false);
const selectShelfActions = computed(() => {
  return shelfStore.bookShelf.map((shelf) => {
    return {
      name: shelf.name,
      subname: `${shelf.books.length || 0} 本书`,
      callback: () => {
        if (book.value) {
          shelfStore.addToBookShelf(book.value, shelf.id);
          showSelectShelf.value = false;
        }
      },
    };
  });
});

function addToShelf() {
  if (!book.value) {
    return;
  }
  if (shelfStore.bookShelf.length === 1) {
    shelfStore.addToBookShelf(book.value);
  }
  else {
    showSelectShelf.value = true;
  }
}

/**
 * 实现切换源功能
 */
const {
  showSwitchSourceDialog,
  allSourceResults,
  searchAllSources,
  openSwitchSource,
  switchSource: navigateSwitchSource,
  isSearching,
  searchProgress,
} = useBookSwitchSource();
let isPromptingSwitchSource = false;

function openCurrentSwitchSource() {
  openSwitchSource(book.value);
}

async function offerSwitchSource(
  message = '当前源无法获取本章内容，是否换源搜索并继续阅读？',
  emptyToast = '章节内容加载失败',
) {
  if (!book.value) {
    showToast(emptyToast);
    return;
  }
  if (isPromptingSwitchSource || showSwitchSourceDialog.value)
    return;

  const hasOtherSources = store.bookSources.some(
    source => source.item.id !== book.value?.sourceId,
  );
  if (!hasOtherSources) {
    showToast(emptyToast);
    return;
  }

  isPromptingSwitchSource = true;
  try {
    if (!(await confirmSwitchSource(message)))
      return;
    openCurrentSwitchSource();
  }
  finally {
    isPromptingSwitchSource = false;
  }
}

const switchChapter = computed(() => {
  if (readingChapter.value && !chapterFailed.value)
    return readingChapter.value;
  const saved = shelfStore.bookShelf.flatMap(shelf => shelf.books)
    .find(entry => entry.book.id === bookId && entry.book.sourceId === sourceId && entry.lastReadChapter?.id === chapterId);
  return saved?.lastReadChapter ?? findChapterByRouteId();
});

async function switchSource(newBookItem: BookItem) {
  await navigateSwitchSource(newBookItem, {
    chapterId,
    readingChapter: switchChapter.value,
    originalChapters: book.value?.chapters,
  });
}

const directoryLoads = createSharedTask<BookItem, void>();
let chapterGeneration = 0;
function cancelChapterLoad() {
  chapterGeneration++;
  bookStore.stopChapterPrefetch();
  prevChapterContent.value = undefined;
  nextChapterContent.value = undefined;
}
onUnmounted(() => {
  cancelChapterLoad();
  if (book.value)
    directoryLoads.invalidate(book.value);
});

const loadData = retryOnFalse()(async (ticket: number) => {
  if (ticket !== chapterGeneration)
    return true;
  if (book.value)
    directoryLoads.invalidate(book.value);
  book.value = undefined;
  bookSource.value = undefined;
  chapterList.value = [];
  readingChapter.value = undefined;
  readingChapterContent.value = undefined;
  if (!bookId || !sourceId || !chapterId) {
    return false;
  }

  cachedDirectory.value = undefined;
  const [cached, shelfReady] = await Promise.all([
    cachedBook(sourceId, bookId, chapterId),
    shelfStore.waitForReady(),
  ]);
  if (ticket !== chapterGeneration)
    return true;
  if (!shelfReady && !cached) {
    showToast('书架加载超时，请稍后重试');
    return false;
  }
  const local = cached?.chapters.some(ch => ch.id === chapterId);
  if (!local && !(await subscribeStore.waitForLoaded()) && !cached) {
    showToast('订阅源加载超时，请稍后重试');
    return false;
  }
  if (ticket !== chapterGeneration)
    return true;

  // 缓存索引只作为临时目录，不能覆盖收藏中的完整书籍信息或参与后续自动预缓存。
  cachedDirectory.value = cached;
  bookSource.value = store.getBookSource(sourceId);
  const preview = previewItem('book', sourceId, bookId);
  book.value = preview || findBookItemById(bookId, sourceId)
    || (bookSource.value && store.getBookItem(bookSource.value, bookId))
    || (cached && { id: bookId, sourceId, title: cached.title });
  if (!book.value) {
    if (!bookSource.value) {
      const ensured = await ensureBookSource(sourceId);
      if (!ensured.ok)
        return true;
    }
    return false;
  }

  chapterList.value = book.value.chapters?.length ? book.value.chapters : cached?.chapters ?? [];
  const target = findChapterByRouteId();
  if (target && !preview)
    restoreReadingPosition(target, progress(book.value, cached));
  return true;
});

/**
 * 路由 chapterId(.*) 会把末尾的 /true|/false 吞进 id。
 * 兼容历史错误 bookPath，以及 props 里带脏后缀的情况。
 */
function resolveChapterIdCandidates(rawId: string): string[] {
  const ids = [rawId];
  if (rawId.endsWith('/false') || rawId.endsWith('/true')) {
    ids.push(rawId.replace(/\/(false|true)$/, ''));
  }
  return ids;
}

function findChapterByRouteId(): BookChapter | undefined {
  const chapters = book.value?.chapters?.length ? book.value.chapters : cachedDirectory.value?.chapters;
  const candidates = resolveChapterIdCandidates(chapterId);
  if (chapters?.length) {
    for (const id of candidates) {
      const hit = chapters.find(c => c.id === id);
      if (hit)
        return hit;
    }
  }
  // lastRead / 当前已加载章节也按候选 id 匹配
  for (const id of candidates) {
    if (readingChapter.value?.id === id)
      return readingChapter.value;
  }
  for (const shelf of shelfStore.bookShelf) {
    for (const item of shelf.books) {
      if (item.book.id !== bookId || item.book.sourceId !== sourceId || !item.lastReadChapter)
        continue;
      if (candidates.includes(item.lastReadChapter.id))
        return item.lastReadChapter;
    }
  }
  for (const history of shelfStore.bookHistory) {
    if (history.book.id !== bookId || history.book.sourceId !== sourceId || !history.lastReadChapter)
      continue;
    if (candidates.includes(history.lastReadChapter.id))
      return history.lastReadChapter;
  }
  return undefined;
}

/** 缓存未命中时网络拉取，失败则短间隔软重试 */
async function bookReadWithRetry(
  chapter: BookChapter,
  refresh = false,
): Promise<string> {
  const source = bookSource.value;
  const currentBook = book.value;
  if (!currentBook)
    return '';
  if (!source)
    return (await chapterStore.getBookChapter(currentBook, chapter)) || '';
  const ticket = chapterGeneration;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) {
      if (ticket !== chapterGeneration)
        return '';
      if (chapter.id === chapterId)
        loadingMessage.value = `正在重试正文（${attempt}/2）`;
      await sleep(800);
      if (ticket !== chapterGeneration)
        return '';
    }
    const content = await store.bookRead(source, currentBook, chapter, {
      refresh,
      cacheMoreChapters: false,
    }).catch(() => null);
    if (content || refresh)
      return content || '';
  }
  return '';
}

async function loadAdjacentChapters(chapter: BookChapter) {
  const currentBook = book.value;
  const source = bookSource.value;
  const chapters = chapterList.value;
  if (!currentBook || !chapters.length)
    return;
  const ticket = chapterGeneration;
  const index = getChapterIndex(chapters, chapter);
  if (index < 0)
    return;

  if (source && currentBook.chapters?.length)
    void store.cacheBookChapters(source, currentBook, chapters[index]).catch(() => {});
  // 滚动阅读器根据视口自行加载相邻章节。
  if (bookStore.readMode !== 'slide')
    return;
  async function load(target: BookChapter | undefined, result: typeof nextChapterContent) {
    if (!target || !currentBook)
      return;
    const content = await (source
      ? store.bookRead(source, currentBook, target, { cacheMoreChapters: false })
      : chapterStore.getBookChapter(currentBook, target)).catch(() => undefined);
    if (ticket === chapterGeneration && readingChapter.value?.id === chapter.id && bookStore.readMode === 'slide')
      result.value = content || '';
  }
  await Promise.all([
    load(hasGapBefore(chapters[index + 1]?.id) ? undefined : chapters[index + 1], nextChapterContent),
    load(hasGapBefore(chapter.id) ? undefined : chapters[index - 1], prevChapterContent),
  ]);
}

watch(() => bookStore.readMode, (mode) => {
  prevChapterContent.value = undefined;
  nextChapterContent.value = undefined;
  if (mode === 'slide' && readingChapter.value)
    void loadAdjacentChapters(readingChapter.value);
});

/** 目录缺失时后台补拉，已有缓存正文时失败不弹窗 */
async function ensureChaptersInBackground() {
  if (book.value?.chapters?.length) {
    chapterList.value = book.value.chapters;
    return;
  }
  const currentBook = book.value;
  if (!currentBook)
    return;
  if (!bookSource.value) {
    await subscribeStore.waitForLoaded(10000, false);
    if (book.value !== currentBook)
      return;
    bookSource.value = store.getBookSource(sourceId);
  }
  const source = bookSource.value;
  if (!source)
    return;
  await directoryLoads.run(currentBook, async (current) => {
    try {
      const ret = await store.bookDetail(source, currentBook, {
        silent: true,
      });
      if (ret?.chapters?.length && current() && currentBook === book.value && source === bookSource.value) {
        Object.assign(currentBook, ret);
        if (currentBook.chapters?.length) {
          chapterList.value = currentBook.chapters;
          if (readingChapter.value) {
            const matched = findMatchedChapter(
              chapterList.value,
              readingChapter.value,
              readingChapter.value.id,
            );
            if (matched) {
              matched.readingPage = readingChapter.value.readingPage;
              matched.readingParagraph = readingChapter.value.readingParagraph;
              matched.readingOffset = readingChapter.value.readingOffset;
              readingChapter.value = matched;
            }
            if (!loadingMessage.value)
              void loadAdjacentChapters(readingChapter.value);
          }
        }
      }
    }
    catch {
      // 后台补目录失败时保持已展示的缓存正文
    }
  });
}

async function loadChapter(chapter?: BookChapter, refresh = false) {
  if (!book.value) {
    showToast('书籍不存在');
    backStore.back();
    return;
  }
  // 如果当前已经在读这一章，且由于路由参数微调触发（URL 跟随滚动），则静默跳过
  if (
    !refresh
    && !chapterFailed.value
    && !chapter
    && resolveChapterIdCandidates(chapterId).includes(
      readingChapter.value?.id || '',
    )
  ) {
    if (loadingMessage.value && readingChapter.value) {
      cancelChapterLoad();
      loadingMessage.value = '';
      void loadAdjacentChapters(readingChapter.value);
    }
    return;
  }

  cancelChapterLoad();
  const ticket = chapterGeneration;
  chapterFailed.value = false;
  errorMessage.value = '';
  loadingMessage.value = '正在加载正文';
  try {
    await fetchChapter(ticket, chapter, refresh);
  }
  catch {
    if (ticket === chapterGeneration)
      chapterFailed.value = true;
  }
  finally {
    if (ticket === chapterGeneration) {
      loadingMessage.value = '';
      if (chapterFailed.value && ttsStore.isReading && !ttsStore.speakingParagraph)
        ttsStore.stop();
    }
  }
}

// 正文可用后再一起提交章节、内容和进度，失败时保留原来正在读的页面。
function displayChapter(item: BookItem, chapter: BookChapter, content: string) {
  readingChapter.value = chapter;
  readingChapterContent.value = content;
  loadingMessage.value = '';
  // 系统回收后恢复旧路由不能算一次新阅读，否则会用本机时间覆盖电脑的进度。
  if (applyingPosition || restoringPath.value === route.fullPath) {
    const saved = readingRecord(item);
    displayedAt = saved?.lastReadChapter?.id === chapter.id ? saved.lastReadTime ?? 0 : 0;
    lastSavedChapter = chapter.id;
  }
  else {
    saveProgress(item, chapter);
  }
  restoringPath.value = '';
  if (!item.chapters?.length)
    void ensureChaptersInBackground();
  void loadAdjacentChapters(chapter);
}

const visibility = useDocumentVisibility();
const cancelForegroundChapter = useForegroundChapter({
  visible: () => !restoringPath.value && visibility.value === 'visible',
  reader: () => {
    if (!book.value || route.name !== 'BookRead' || ttsStore.isReading || loadingMessage.value
      || chapterFailed.value || pendingSourceSwitch('book', book.value) || showSwitchSourceDialog.value) {
      return;
    }
    return JSON.stringify([sourceId, bookId, chapterGeneration]);
  },
  chapterId: () => readingChapter.value?.id,
  displayedAt: () => displayedAt,
  position: () => book.value && readingRecord(book.value),
  refresh: () => sync.refreshProgress('book'),
  load: chapter => bookReadWithRetry(chapterList.value.find(c => c.id === chapter.id) ?? chapter),
  display(saved, content) {
    if (!book.value)
      return;
    const target = chapterList.value.find(c => c.id === saved.id) ?? { ...saved };
    restoreReadingPosition(target, saved);
    cancelChapterLoad();
    // 重新定位翻页和滚动视图。旧滚动视图卸载时不能写回原章节。
    applyingPosition = true;
    restoredPosition.value++;
    displayChapter(book.value, target, content);
    void nextTick(() => {
      applyingPosition = false;
    });
    void router.replace({
      params: { ...route.params, chapterId: target.id, isPrev: '' },
      query: route.query,
    });
  },
});
// 已开始本地操作时，迟到的网络响应不能抢走阅读位置。
useEventListener(document, ['pointerdown', 'keydown', 'wheel'], cancelForegroundChapter);
onDeactivated(cancelForegroundChapter);

async function fetchChapter(ticket: number, chapter: BookChapter | undefined, refresh: boolean) {
  if (!book.value)
    return;
  const routeChapterId = chapterId;
  const current = () => ticket === chapterGeneration && routeChapterId === chapterId;
  chapter ??= findChapterByRouteId();

  // 先显示可用正文。只有前台确实需要未缓存内容时才询问启用或换源。
  if (chapter && (!refresh || !bookSource.value || !readingChapterContent.value)) {
    const cached = await chapterStore.getBookChapter(book.value, chapter).catch(() => undefined);
    if (!current())
      return;
    if (cached)
      return displayChapter(book.value, chapter, cached);
  }

  if (!bookSource.value) {
    const ensured = await ensureBookSource(sourceId);
    if (!current())
      return;
    if (!ensured.ok) {
      chapterFailed.value = true;
      errorMessage.value = '本章没有可用缓存。可从目录选择其他章节或换源。';
      loadingMessage.value = '';
      if (ensured.action === 'switch')
        openCurrentSwitchSource();
      return;
    }
    bookSource.value = ensured.source;
  }

  if (!book.value.chapters?.length) {
    loadingMessage.value = '正在获取目录';
    await ensureChaptersInBackground();
    if (!current())
      return;
    const full = book.value.chapters?.find(ch => ch.id === (chapter?.id ?? chapterId));
    if (full) {
      restoreReadingPosition(full, chapter);
      chapter = full;
    }
  }

  chapter ??= findChapterByRouteId();
  if (!chapter && book.value.chapters?.length) {
    showToast('章节不存在');
    // 后台听书切章时保留书架的阅读路径。
    if (route.name === 'BookRead' && !ttsStore.isReading)
      backStore.back();
    return;
  }

  // 目录未取得时仍可使用上次阅读的章节信息直接获取正文。
  if (chapter) {
    loadingMessage.value = '正在加载正文';
    const content = await bookReadWithRetry(chapter, refresh);
    if (!current())
      return;
    if (content)
      return displayChapter(book.value, chapter, content);
  }

  loadingMessage.value = '';
  chapterFailed.value = true;
  if (readingChapterContent.value && chapter?.id !== readingChapter.value?.id)
    errorMessage.value = '章节加载失败，已保留当前阅读位置';
  await offerSwitchSource(book.value.chapters?.length
    ? '当前源无法获取本章内容，是否换源搜索并继续阅读？'
    : '获取章节列表失败，是否换源搜索并继续阅读？');
}

/** 同步书架 tab 记忆路径，不实际跳转（听书在其他模块后台切章时用） */
function syncBookReadTabPath(params: {
  chapterId: string;
  bookId?: string;
  sourceId?: string;
  isPrev?: string;
}) {
  if (!params.bookId || !params.sourceId)
    return;
  const resolved = router.resolve({
    name: 'BookRead',
    params: {
      chapterId: params.chapterId,
      bookId: params.bookId,
      sourceId: params.sourceId,
      isPrev: params.isPrev || '',
    },
  });
  displayStore.bookPath = resolved.fullPath;
}

/** 切章：在阅读页走路由；在其他模块则原地加载并只更新 bookPath */
function navigateToChapter(
  chapter: BookChapter,
  isPrev = false,
) {
  ttsStore.invalidatePlay();
  // isPrev 仅在为 true 时写入 URL。写成 'false' 会被 chapterId(.*) 吞掉，
  // 导致切回时 chapterId 变成 `id/false` →「章节不存在」
  const params = {
    chapterId: chapter.id,
    bookId: book.value?.id,
    sourceId: book.value?.sourceId,
    isPrev: isPrev ? 'true' : '',
  };
  if (route.name === 'BookRead') {
    if (chapter.id === chapterId) {
      void loadChapter(chapter);
      return;
    }
    router.replace({ params, query: route.query });
    return;
  }
  // 勿 replace 到 BookRead 再跳回：会触发 loadData 清空内存中的章节列表，
  // 书架副本又不带 chapters，易误报「章节不存在」并 back 到列表
  syncBookReadTabPath(params);
  void loadChapter(chapter);
}

function prevChapter(toLast: boolean = false) {
  void turnChapter(-1, toLast);
}

function nextChapter() {
  void turnChapter(1, false);
}

async function turnChapter(delta: -1 | 1, toLast: boolean) {
  if (!chapterList.value.length) {
    if (isRefreshingChapters.value)
      return;
    const ticket = chapterGeneration;
    isRefreshingChapters.value = true;
    try {
      await ensureChaptersInBackground();
    }
    finally {
      isRefreshingChapters.value = false;
    }
    if (ticket !== chapterGeneration)
      return;
    if (!chapterList.value.length) {
      showToast('章节列表加载失败，请稍后重试');
      return;
    }
  }

  const index = getChapterIndex(chapterList.value, readingChapter.value);
  if (index < 0) {
    showToast('无法定位当前章节');
    return;
  }

  const targetIndex = index + delta;
  if (targetIndex < 0) {
    showToast('没有上一章了');
    return;
  }
  if (targetIndex >= chapterList.value.length) {
    showToast('没有下一章了');
    return;
  }

  const target = chapterList.value[targetIndex];
  if (hasGapBefore(delta > 0 ? target.id : chapterList.value[index].id)) {
    if (ttsStore.isReading)
      ttsStore.stop();
    displayStore.showChapters = true;
    return;
  }
  if (delta > 0 || !toLast) {
    target.readingPage = undefined;
    target.readingParagraph = undefined;
    target.readingOffset = undefined;
  }
  navigateToChapter(target, delta < 0 && toLast);
}

const bookReady = computed(() => !!book.value);

async function prepareBook() {
  chapterFailed.value = false;
  errorMessage.value = '';
  loadingMessage.value = '正在打开书籍';
  cancelChapterLoad();
  const ticket = chapterGeneration;
  try {
    await loadData(ticket);
    return ticket === chapterGeneration && bookReady.value;
  }
  catch {
    return false;
  }
  finally {
    if (ticket === chapterGeneration) {
      loadingMessage.value = '';
      chapterFailed.value = !bookReady.value;
    }
  }
}

async function refreshChapter() {
  if (bookReady.value || await prepareBook())
    await loadChapter(undefined, true);
}

let lastRefreshChaptersTime = 0;
const REFRESH_INTERVAL = 2 * 1000;

async function refreshChapters() {
  if (!book.value || isRefreshingChapters.value)
    return;
  if (!bookSource.value) {
    await offerSwitchSource('当前来源不可用，是否换源获取完整目录？', '当前来源不可用，请先启用书源');
    return;
  }

  const now = Date.now();
  if (now - lastRefreshChaptersTime < REFRESH_INTERVAL) {
    return;
  }

  isRefreshingChapters.value = true;
  const ticket = chapterGeneration;
  try {
    const oldCount = book.value.chapters?.length || 0;
    const ret = await store.bookDetail(bookSource.value, book.value, {
      silent: true,
    });
    if (ticket !== chapterGeneration)
      return;
    if (ret?.chapters?.length) {
      const newCount = ret.chapters.length;
      Object.assign(book.value, ret);

      chapterList.value = book.value.chapters || [];
      if (!oldCount) {
        showToast('已获取完整目录');
        if (readingChapter.value)
          void loadAdjacentChapters(readingChapter.value);
      }
      else if (newCount > oldCount) {
        showToast(`已更新 ${newCount - oldCount} 个新章节`);
        nextChapter();
      }
      else {
        showToast('已是最新内容');
      }
      lastRefreshChaptersTime = Date.now();
    }
    else {
      showToast('目录更新失败，请稍后重试');
    }
  }
  catch {
    if (ticket === chapterGeneration)
      showToast('目录更新失败，请稍后重试');
  }
  finally {
    isRefreshingChapters.value = false;
  }
}

/**
 * 按章节加载内容，不做路由跳转，供无限滚动模式使用
 */
async function loadChapterContent(chapter: BookChapter): Promise<string> {
  // 相邻章节属于后台预读，失败时在边界显示重试，避免弹窗打断当前阅读。
  return bookReadWithRetry(chapter);
}
function toChapter(chapter: BookChapter) {
  if (chapter.id === readingChapter.value?.id && !chapterFailed.value && chapter.id === chapterId)
    return;
  if (chapter.id !== readingChapter.value?.id) {
    chapter.readingPage = undefined;
    chapter.readingParagraph = undefined;
    chapter.readingOffset = undefined;
  }
  navigateToChapter(chapter);
}

function onDownload() {
  if (book.value && !bookSource.value) {
    void offerSwitchSource('当前来源不可用，是否换源后下载？', '当前来源不可用，请先启用书源');
    return;
  }
  if (book.value && bookSource.value) {
    if (!book.value.chapters?.length) {
      showToast('章节列表加载中，请稍后');
      return;
    }
    showChapterDownload.value = true;
  }
}

watch(
  [() => chapterId, () => bookId, () => sourceId, readerVisit],
  async ([, newBookId, newSourceId], old, onCleanup) => {
    let stale = false;
    onCleanup(() => {
      stale = true;
    });
    // 同书仅切章时不要 loadData：会清空内存 chapters，书架副本又不带目录
    const sameBook
      = !!old
        && newBookId === old[1]
        && newSourceId === old[2]
        && readerVisit.value === old[3]
        && !!book.value
        && book.value.id === newBookId;
    if ((!sameBook || !bookReady.value) && !(await prepareBook()))
      return;
    if (!stale)
      await loadChapter();
  },
  { immediate: true },
);

watch(
  book,
  (b) => {
    bookStore.readingBook = b;
    allSourceResults.value = [];
  },
  { immediate: true },
);
watch(readingChapter, c => (bookStore.readingChapter = c), {
  immediate: true,
});

onActivated(() => {
  // KeepAlive 可能复用同一本书，重新检查来源和目录。
  const preview = previewItem('book', sourceId, bookId);
  if (book.value && !ttsStore.isReading && ((preview && toRaw(book.value) !== toRaw(preview)) || bookSource.value !== store.getBookSource(sourceId)))
    readerVisit.value++;
  if (displayStore.isAndroid && displayStore.bookKeepScreenOn) {
    keepScreenOn(true);
  }
});
onDeactivated(() => {
  if (displayStore.isAndroid && displayStore.bookKeepScreenOn) {
    keepScreenOn(false);
  }
});
</script>

<template>
  <component
    :is="bookStore.readMode === 'slide' ? BookReadSwiper : BookReadScroller"
    :key="JSON.stringify([sourceId, bookId, readerVisit, restoredPosition])"
    v-bind="bookStore.readMode === 'scroll'
      ? { hasGapBefore, loadChapterContent }
      : { isPrev: isPrevBool, prevChapterContent, nextChapterContent, fullScreenClickToNext: bookStore.fullScreenClickToNext, prevChapter }"
    :save-progress="saveProgress"
    :book="book"
    :book-source="bookSource"
    :chapter-list="chapterList"
    :chapter="readingChapter"
    :chapter-content="readingChapterContent"
    :in-shelf="bookInShelf"
    :add-to-shelf="addToShelf"
    :show-view-setting="() => (displayStore.showViewSettingDialog = true)"
    :show-setting="() => (displayStore.showSettingDialog = true)"
    :show-switch-source="openCurrentSwitchSource"
    :to-chapter="toChapter"
    :next-chapter="nextChapter"
    :refresh-chapter="refreshChapter"
    :refresh-chapters="refreshChapters"
    :on-download="onDownload"
  >
    <ChapterDownloadSheet
      v-if="book && bookSource"
      v-model:show="showChapterDownload"
      category="Book"
      :item="book"
      :source-id="bookSource.item.id"
      :current="readingChapter?.id"
    />
    <ReaderFeedback
      :pending="loadingMessage || (isRefreshingChapters ? '正在更新目录' : '')" :failed="chapterFailed && !showSwitchSourceDialog" :has-content="!!readingChapterContent"
      :error-message="errorMessage" :can-switch="!!book" :can-browse="!!chapterList.length"
      @retry="refreshChapter" @switch="openCurrentSwitchSource" @directory="displayStore.showChapters = true"
    />
    <SourceReplacement
      kind="book" :item="book" :chapter="readingChapter" :source="bookSource?.item.name"
      :ready="!!readingChapterContent?.trim() && !chapterFailed && !loadingMessage && !showSwitchSourceDialog"
    />
    <ReaderSwitchSource
      v-model:show="showSwitchSourceDialog" kind="book"
      :item="book"
      :search-result="allSourceResults"
      :searching="isSearching"
      :search-progress="searchProgress"
      :current-chapter="switchChapter"
      :search="searchAllSources"
      :select="switchSource"
    />
    <van-action-sheet
      v-model:show="showSelectShelf"
      class="media-sheet"
      :actions="selectShelfActions"
      cancel-text="取消"
      title="选择书架"
      teleport="body"
    />
    <van-action-sheet
      v-model:show="showReadModeSheet"
      class="media-sheet"
      :actions="readModeActions"
      cancel-text="取消"
      title="选择翻页模式"
      teleport="body"
      @select="onSelectReadMode"
    />

    <van-dialog
      v-model:show="displayStore.showSettingDialog"
      title="阅读设置"
      close-on-click-overlay
      confirm-button-text="完成"
      class="media-form-dialog"
    >
      <div class="flex flex-col gap-2 p-2 text-sm">
        <van-cell
          title="翻页模式"
          :value="bookStore.readMode === 'slide' ? '侧滑翻页' : '上下滚动'"
          is-link
          @click="showReadModeSheet = true"
        />
        <van-cell
          v-if="bookStore.readMode === 'slide'"
          title="全屏点击向下翻页"
          center
        >
          <template #right-icon>
            <van-switch v-model="bookStore.fullScreenClickToNext" aria-label="全屏点击向下翻页" />
          </template>
        </van-cell>
        <van-cell v-if="displayStore.isAndroid" title="保持屏幕常亮" center>
          <template #right-icon>
            <van-switch v-model="displayStore.bookKeepScreenOn" aria-label="保持屏幕常亮" @change="keepScreenOn" />
          </template>
        </van-cell>
      </div>
    </van-dialog>
    <van-dialog
      v-model:show="displayStore.showViewSettingDialog"
      title="界面设置"
      width="min(calc(100% - 32px), 480px)"
      close-on-click-overlay
      confirm-button-text="完成"
      class="media-form-dialog"
    >
      <div class="flex flex-col px-4 py-2 text-sm">
        <div class="pb-1 text-[var(--van-text-color-2)]">
          主题
        </div>
        <BookThemePicker />
        <div class="pb-1 text-[var(--van-text-color-2)]">
          字体
        </div>
        <div class="reader-choice-grid">
          <template v-for="font in webFonts" :key="font.family">
            <div
              class="relative flex cursor-pointer items-center justify-center rounded-lg border-2 text-center text-sm text-[--van-text-color]"
              :class="[
                font.family === bookStore.fontFamily
                  ? 'border-[var(--van-primary-color)]'
                  : 'border-[var(--van-border-color)]',
              ]"
              :style="{ fontFamily: font.family }"
              @click="selectFont(font)"
            >
              {{ font.label }}
              <MembershipCornerBadge v-if="showMembershipBadge(font.feature)" />
            </div>
          </template>
        </div>
        <div class="pb-1 text-[var(--van-text-color-2)]">
          字体和样式
        </div>
        <van-cell-group>
          <van-cell title="字体大小" center>
            <template #value>
              <van-stepper v-model="bookStore.fontSize" min="10" max="40" />
            </template>
          </van-cell>
          <van-cell title="字体粗细" center>
            <template #value>
              <van-stepper
                v-model="bookStore.fontWeight"
                min="400"
                max="600"
                step="200"
              />
            </template>
          </van-cell>
          <van-cell title="行间距" center>
            <template #value>
              <van-stepper
                v-model="bookStore.lineHeight"
                step="0.1"
                :decimal-length="1"
                min="0.5"
                max="3"
              />
            </template>
          </van-cell>
          <van-cell title="段间距" center>
            <template #value>
              <van-stepper v-model="bookStore.readPGap" min="0" max="30" />
            </template>
          </van-cell>
          <van-cell title="左右边距" center>
            <template #value>
              <van-stepper v-model="bookStore.paddingX" min="0" max="60" />
            </template>
          </van-cell>
          <van-cell title="下划线" center>
            <template #value>
              <van-switch v-model="bookStore.underline" />
            </template>
          </van-cell>
        </van-cell-group>
      </div>
    </van-dialog>
  </component>
</template>

<style>
::highlight(wuji-speaking-word) {
  background-color: #ffb444;
  color: #291809;
}
</style>

<style scoped lang="less">
:deep(.van-dialog__header) {
  padding-top: 8px;
}
</style>
