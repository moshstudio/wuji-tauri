<script setup lang="ts">
import type {
  BookChapter,
  BookItem,
  BookChapterList as ChapterList,
} from '@wuji-tauri/source-extension';
import type { BookSource } from '@/types';
import type { LineData, ReaderResult } from '@/utils/reader/types';
import { onMountedOrActivated } from '@vant/use';

import { useEventListener, useResizeObserver } from '@vueuse/core';
import _ from 'lodash';
import { storeToRefs } from 'pinia';

import { get_system_font_scale } from 'tauri-plugin-commands-api';
import { showToast } from 'vant';
import {
  computed,
  onDeactivated,
  onUnmounted,
  ref,
  watch,
} from 'vue';

import { useBookTTS } from '@/hooks/useBookTTS';
import { useBookStore, useDisplayStore, useTTSStore } from '@/store';
import { getChapterIndex } from '@/utils/bookSourceAccess';
import Reader from '@/utils/reader/reader-layout';
import { indexParagraphPages, readerPageForPosition, readerShortcut } from '@/utils/readerContent';
import BookPagedContent from './BookPagedContent.vue';

const props = withDefaults(
  defineProps<{
    book?: BookItem;
    bookSource?: BookSource;
    saveProgress: (item: BookItem, chapter: BookChapter, page: number, first: LineData) => void;
    chapterList?: ChapterList;
    isPrev?: boolean;
    chapter?: BookChapter;
    chapterContent?: string;
    prevChapterContent?: string;
    nextChapterContent?: string;
    fullScreenClickToNext: boolean;
    inShelf: boolean;
    addToShelf: () => void;
    showViewSetting: () => void;
    showSetting: () => void;
    showSwitchSource: () => void;
    toChapter: (chapter: BookChapter) => void;
    prevChapter: (toLast?: boolean) => void;
    nextChapter: () => void;
    refreshChapter: () => Promise<void>;
    refreshChapters: () => Promise<void>;
    onDownload: () => void;
  }>(),
  {
    isPrev: false,
  },
);

const displayStore = useDisplayStore();
const bookStore = useBookStore();
const ttsStore = useTTSStore();
const { showTabBar } = storeToRefs(displayStore);

const instance = ref<InstanceType<typeof BookPagedContent>>();

const size = ref({
  width: document.body.clientWidth,
  height: document.body.clientHeight,
});
const fontScale = ref(1);

// Web 字体加载完成后重新测量，避免把后备字体的断行用于真实字体。
const layout = computed(() => ({
  width: size.value.width - bookStore.paddingX * 2, // 容器宽度
  height:
      size.value.height - bookStore.paddingTop - bookStore.paddingBottom - 18, // 容器高度 // 18是底部栏的高度
  fontFamily: bookStore.fontFamily,
  fontWeight: bookStore.fontWeight,
  fontSize: bookStore.fontSize * fontScale.value, // 段落字体大小
  lineHeight: bookStore.lineHeight, // 段落文字行高
  pGap: bookStore.readPGap, // 段落间距
  pIndent: 2,
  titleSize: bookStore.fontSize * 1.3 * fontScale.value, // 标题字体大小
  titleHeight: bookStore.lineHeight * 1.3, // 标题文字行高
  titleWeight: Math.min(bookStore.fontWeight + 200, 900),
  titleGap: bookStore.readPGap * 1.3, // 标题距离段落的间距
}));
if (document.fonts) {
  useEventListener(document.fonts, 'loadingdone', (event: FontFaceSetLoadEvent) => {
    if (event.fontfaces.some(font => font.family.replace(/["']/g, '') === bookStore.fontFamily))
      size.value = { ...size.value };
  });
}

function getPagedContent(content: string, title?: string) {
  return Reader(content, { ...layout.value, title });
}

const chapterIndex = computed(() =>
  getChapterIndex(props.chapterList, props.chapter),
);
const chapterPagedContent = computed<ReaderResult>(() => {
  if (!props.chapterContent)
    return [];
  return getPagedContent(props.chapterContent, props.chapter?.title);
});

const paragraphPages = computed(() => indexParagraphPages(chapterPagedContent.value));
const displayedPage = ref(0);
const chapterPagedIndex = computed({
  get: () => displayedPage.value,
  set(page: number) {
    const first = chapterPagedContent.value[page]?.[0];
    if (!first || !props.book || !props.chapter)
      return;
    displayedPage.value = page;
    props.saveProgress(props.book, props.chapter, page, first);
  },
});

// 只有真正翻页才更新阅读锚点，反复调字号时不能逐次退到重排后的页首。
let displayedChapterId: string | undefined;
watch(
  [() => props.chapter?.id, chapterPagedContent],
  ([id, pages]) => {
    const chapter = props.chapter;
    if (!id || !chapter || !pages.length)
      return;
    const changed = displayedChapterId !== undefined && displayedChapterId !== id;
    displayedChapterId = id;
    if (changed && props.isPrev) {
      chapterPagedIndex.value = pages.length - 1;
    }
    else if (changed) {
      displayedPage.value = 0;
    }
    else {
      const page = readerPageForPosition(pages, chapter);
      if (chapter.readingParagraph === undefined && page > 0)
        chapterPagedIndex.value = page;
      else
        displayedPage.value = page;
    }
  },
  { immediate: true },
);

const prevChapterPagedContent = computed<ReaderResult>(() => {
  if (!props.prevChapterContent)
    return [];
  return getPagedContent(
    props.prevChapterContent,
    chapterIndex.value > 0
      ? props.chapterList?.[chapterIndex.value - 1]?.title
      : undefined,
  );
});

const nextChapterPagedContent = computed<ReaderResult>(() => {
  if (!props.nextChapterContent)
    return [];
  return getPagedContent(
    props.nextChapterContent,
    chapterIndex.value >= 0
      ? props.chapterList?.[chapterIndex.value + 1]?.title
      : undefined,
  );
});

function prevChapter(toLast = false) {
  props.prevChapter(toLast);
}
function nextChapter() {
  const list = props.chapterList;
  const idx = chapterIndex.value;
  // 目录未就绪或对不上时交给父级补目录，避免误判已经读完
  if (!list?.length || idx < 0) {
    props.nextChapter();
    return;
  }
  if (idx === list.length - 1) {
    showToast('没有下一章了');
    if (ttsStore.isReading)
      ttsStore.stop();
    return;
  }
  props.nextChapter();
}

function measureReader() {
  const element = instance.value?.element;
  if (!element || showTabBar.value)
    return;
  const { clientWidth: width, clientHeight: height } = element;
  if (width && height && (width !== size.value.width || height !== size.value.height))
    size.value = { width, height };
}

const measureAfterResize = _.debounce(measureReader, 120);
useResizeObserver(() => instance.value?.element, measureAfterResize);
watch(showTabBar, measureReader, { flush: 'post' });

const playParagraph = useBookTTS({
  chapterId: () => props.chapter?.id,
  title: () => props.chapter?.title,
  chapterContent: () => props.chapterContent,
  textAt: index => paragraphPages.value.get(index)?.lines.map(line => line.text).join(''),
  nextChapter,
  prevChapter,
});

function playTTS() {
  const first = chapterPagedContent.value[chapterPagedIndex.value]?.[0];
  if (first)
    playParagraph(first.pIndex, first.textIndex);
}

// 语音推进、字体重排和阅读模式切换都从同一段内位置定位，不触发重新合成。
watch(
  [() => ttsStore.speakingParagraph, () => ttsStore.speakingCharIndex, chapterPagedContent],
  ([speaking, offset, pages]) => {
    if (!speaking || speaking.chapterId !== props.chapter?.id || offset < 0 || !pages.length)
      return;
    const page = readerPageForPosition(pages, { readingParagraph: speaking.index, readingOffset: offset });
    if (page !== chapterPagedIndex.value)
      chapterPagedIndex.value = page;
  },
  { immediate: true },
);

onMountedOrActivated(async () => {
  measureReader();
  const scale = Number(await get_system_font_scale().catch(() => 1));
  fontScale.value = Number.isFinite(scale) && scale > 0 ? scale : 1;
});

function handleKeyDown(e: KeyboardEvent) {
  if (!readerShortcut(e))
    return;
  if (['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', ' '].includes(e.key))
    e.preventDefault();
  switch (e.key) {
    case 'PageUp':
    case 'ArrowLeft':
      instance.value?.pagePrev();
      break;
    case 'PageDown':
    case 'ArrowRight':
      instance.value?.pageNext();
      break;
    case ' ':
    case 'Spacebar':
      // 空格
      if (!e.repeat)
        instance.value?.toggleMenu();
      break;
  }
}

onMountedOrActivated(() => document.addEventListener('keydown', handleKeyDown));
onDeactivated(() => document.removeEventListener('keydown', handleKeyDown));
onUnmounted(() => {
  measureAfterResize.cancel();
  document.removeEventListener('keydown', handleKeyDown);
});
</script>

<template>
  <div class="relative min-h-0 min-w-0 h-full w-full overflow-hidden">
    <BookPagedContent
      ref="instance"
      v-model:reading-page-index="chapterPagedIndex"
      :book="book"
      :book-source="bookSource"
      :chapter-list="chapterList"
      :reading-chapter="chapter"
      :reading-content="chapterPagedContent"
      :prev-chapter-content="chapterPagedIndex === 0 ? prevChapterPagedContent : undefined"
      :next-chapter-content="chapterPagedIndex === chapterPagedContent.length - 1 ? nextChapterPagedContent : undefined"
      :full-screen-click-to-next="fullScreenClickToNext"
      :in-shelf="inShelf"
      :add-to-shelf="addToShelf"
      :show-view-setting="showViewSetting"
      :show-setting="showSetting"
      :show-switch-source="showSwitchSource"
      :to-chapter="toChapter"
      :prev-chapter="prevChapter"
      :next-chapter="nextChapter"
      :refresh-chapter="refreshChapter"
      :refresh-chapters="refreshChapters"
      :play-tts="playTTS"
      :on-download="onDownload"
    />
    <slot />
  </div>
</template>
