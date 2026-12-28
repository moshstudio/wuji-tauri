<script setup lang="ts">
import type { BookChapter, BookItem, BookChapterList as ChapterList } from '@wuji-tauri/source-extension';
import type { BookSource } from '@/types';
import { showToast } from 'vant';
import { computed } from 'vue';
import BookScrollerContent from '@/components/book/BookScrollerContent.vue';
import MBookTTSButton from '@/components/button/MBookTTSButton.vue';
import ReaderDirectory from '@/components/reader/ReaderDirectory.vue';
import ReaderHeader from '@/components/reader/ReaderHeader.vue';
import ReaderToolbar from '@/components/reader/ReaderToolbar.vue';
import { useBookReaderMenu } from '@/hooks/useBookReaderMenu';
import { useBookReadScroll } from '@/hooks/useBookReadScroll';
import { router } from '@/router';
import { useBookStore, useDisplayStore } from '@/store';
import { useBackStore } from '@/store/backStore';

const props = defineProps<{
  book?: BookItem;
  bookSource?: BookSource;
  hasGapBefore: (id: string) => boolean;
  chapterList?: ChapterList;
  chapter?: BookChapter;
  chapterContent?: string;
  inShelf: boolean;
  addToShelf: () => void;
  showViewSetting: () => void;
  showSetting: () => void;
  showSwitchSource: () => void;
  toChapter: (chapter: BookChapter) => void;
  nextChapter: () => void;
  refreshChapter: () => Promise<void>;
  refreshChapters: () => Promise<void>;
  saveProgress: (item: BookItem, chapter: BookChapter) => void;
  loadChapterContent: (chapter: BookChapter) => Promise<string>;
  onDownload?: () => void;
}>();

const displayStore = useDisplayStore();
const bookStore = useBookStore();
const backStore = useBackStore();

const {
  loadedChapters,
  activeChapterId,
  activeChapterTitle,
  isLoadingNext,
  isLoadingPrev,
  nextFailed,
  prevFailed,
  nextGap,
  prevGap,
  loadNextChapter,
  loadPrevChapter,
  noMoreNext,
  noMorePrev,
  showMenu,
  scrollContainer,
  computedStyle,
  playTTS,
} = useBookReadScroll({
  book: () => props.book,
  chapterList: () => props.chapterList,
  chapter: () => props.chapter,
  chapterContent: () => props.chapterContent,
  saveProgress: props.saveProgress,
  hasGapBefore: props.hasGapBefore,
  loadChapterContent: props.loadChapterContent,
  nextChapter: props.nextChapter,
  toChapter: props.toChapter,
});

const sliderToChapterValue = computed({
  get() {
    const id = activeChapterId.value || props.chapter?.id;
    return Math.max(0, props.chapterList?.findIndex(c => c.id === id) ?? -1) + 1;
  },
  set(v) {
    const chapter = props.chapterList?.[v - 1];
    if (chapter)
      props.toChapter(chapter);
  },
});

function jumpToChapter(chapter: BookChapter) {
  props.toChapter(chapter);
}

function showChapterList() {
  showMenu.value = false;
  displayStore.showChapters = true;
}

// ── 菜单主动翻章 ──
function onPrevChapterClick() {
  const currentId = activeChapterId.value || props.chapter?.id;
  if (!currentId || !props.chapterList)
    return;
  const idx = props.chapterList.findIndex(c => c.id === currentId);
  if (idx <= 0) {
    showToast('已经是第一章了');
    return;
  }
  if (props.hasGapBefore(currentId)) {
    showChapterList();
    return;
  }
  jumpToChapter(props.chapterList[idx - 1]);
}

function onNextChapterClick() {
  const currentId = activeChapterId.value || props.chapter?.id;
  if (!currentId || !props.chapterList)
    return;
  const idx = props.chapterList.findIndex(c => c.id === currentId);
  if (idx === -1 || idx >= props.chapterList.length - 1) {
    showToast('已经是最后一章了');
    return;
  }
  if (props.hasGapBefore(props.chapterList[idx + 1].id)) {
    showChapterList();
    return;
  }
  jumpToChapter(props.chapterList[idx + 1]);
}

// ── 点击交互 ──
function onClickContent(e: MouseEvent) {
  if ((e.target as HTMLElement)?.closest('.van-button'))
    return;
  if (showMenu.value) {
    showMenu.value = false;
    return;
  }
  if (!scrollContainer.value)
    return;
  const rect = scrollContainer.value.getBoundingClientRect();
  const y = e.clientY - rect.top;

  const midY = rect.height / 2;
  const threshold = rect.height * 0.2;

  if (Math.abs(y - midY) < threshold) {
    showMenu.value = true;
  }
  else if (y >= midY) {
    scrollContainer.value.scrollBy({ top: rect.height - 100, behavior: 'smooth' });
  }
  else {
    scrollContainer.value.scrollBy({ top: -(rect.height - 100), behavior: 'smooth' });
  }
}

useBookReaderMenu(showMenu);

// ── 底部状态栏 ──
const activeChapterProgress = computed(() => {
  const id = activeChapterId.value;
  if (!id || !props.chapterList)
    return '0.0';
  const idx = props.chapterList.findIndex(c => c.id === id);
  if (idx < 0)
    return '0.0';
  return ((idx / (props.chapterList.length || 1)) * 100).toFixed(1);
});
</script>

<template>
  <div class="relative min-h-0 min-w-0 h-full w-full overflow-hidden">
    <div class="fixed box-border flex h-screen w-screen flex-col overflow-hidden" :class="[showMenu ? '' : 'hide_menu']">
      <!-- 顶部菜单 -->
      <transition
        enter-active-class="transition-all duration-100 ease-out"
        enter-from-class="opacity-0 transform -translate-y-full"
        enter-to-class="opacity-100 transform translate-y-0"
        leave-active-class="transition-all duration-100 ease-in"
        leave-from-class="opacity-100 transform translate-y-0"
        leave-to-class="opacity-0 transform -translate-y-full"
      >
        <div v-show="showMenu" class="top_menu absolute left-0 top-0 z-[5] flex w-full flex-col gap-2 bg-[var(--van-background)] p-2 shadow transition" :class="{ 'pr-[58px]': !displayStore.isAppView }">
          <ReaderHeader
            :title="book?.title" :chapter="activeChapterTitle" :source="bookSource?.item.name || (book ? '本机缓存' : '')" :in-shelf="inShelf"
            @back="backStore.back()" @download="onDownload?.()" @refresh="refreshChapter()" @switch-source="showSwitchSource()"
            @add="addToShelf()" @shelf="router.push({ name: 'BookShelf' })"
          />
        </div>
      </transition>

      <!-- 滚动内容区 —— 多章节无限滚动 -->
      <div
        ref="scrollContainer"
        class="h-full w-full overflow-y-auto relative underline-offset-[6px]"
        :style="[computedStyle, { overflowAnchor: 'none' }]"
        @click="onClickContent"
      >
        <!-- 顶部加载提示 -->
        <div v-if="isLoadingPrev" class="py-4 text-center text-sm opacity-50">
          加载上一章...
        </div>
        <div v-else-if="prevFailed" class="py-4 text-center">
          <van-button plain round size="small" @click.stop="loadPrevChapter">
            上一章加载失败，点击重试
          </van-button>
        </div>
        <button v-if="prevGap" class="w-full py-4 text-center text-sm" @click.stop="showChapterList">
          中间章节未缓存，打开目录
        </button>
        <div v-else-if="noMorePrev && loadedChapters.length > 0" class="py-4 text-center text-sm opacity-40">
          已经是第一章了
        </div>

        <!-- 多章节渲染 -->
        <BookScrollerContent :loaded-chapters="loadedChapters" />

        <!-- 底部加载提示 -->
        <div v-if="isLoadingNext" class="py-4 text-center text-sm opacity-50">
          加载下一章...
        </div>
        <div v-else-if="nextFailed" class="py-4 text-center">
          <van-button plain round size="small" @click.stop="loadNextChapter">
            下一章加载失败，点击重试
          </van-button>
        </div>
        <button v-if="nextGap" class="w-full py-4 text-center text-sm" @click.stop="showChapterList">
          中间章节未缓存，打开目录
        </button>
        <div
          v-else-if="noMoreNext && loadedChapters.length > 0"
          class="flex flex-col items-center justify-center py-16 text-center text-sm"
        >
          <div class="mb-6 opacity-40">
            已经是最后一章了
          </div>
          <van-button
            type="primary"
            plain
            round
            icon="replay"
            size="small"
            @click.stop="props.refreshChapters"
          >
            检查更新
          </van-button>
        </div>

        <!-- 底部留白 -->
        <div :class="displayStore.isAppView ? 'h-[10vh]' : 'h-[20vh]'" />
      </div>

      <!-- 底部状态栏 -->
      <div
        class="fixed bottom-0 left-0 w-full flex items-center justify-between text-xs opacity-60 transition-opacity"
        :class="[showMenu ? 'opacity-0' : 'opacity-60', { 'pr-[58px]': !displayStore.isAppView }]"
        :style="{
          height: `${bookStore.paddingBottom}px`,
          paddingLeft: `${bookStore.paddingX}px`,
          paddingRight: `${bookStore.paddingX}px`,
          color: computedStyle.color,
        }"
      >
        <span class="truncate pr-2">{{ activeChapterTitle }}</span>
        <span>{{ activeChapterProgress }}%</span>
      </div>

      <!-- 底部菜单 -->
      <transition
        enter-active-class="transition-all duration-100 ease-out"
        enter-from-class="opacity-0 transform translate-y-full"
        enter-to-class="opacity-100 transform translate-y-0"
        leave-active-class="transition-all duration-100 ease-in"
        leave-from-class="opacity-100 transform translate-y-0"
        leave-to-class="opacity-0 transform translate-y-full"
      >
        <div
          v-show="showMenu"
          class="bottom-menu absolute bottom-0 left-0 z-[6] flex w-full flex-col bg-[var(--van-background-2)] p-2 text-[var(--van-text-color)] shadow-[0_-2px_10px_rgba(0,0,0,0.05)] transition"
          :class="displayStore.isAppView ? 'pb-[50px]' : 'pb-safe pr-[58px]'"
        >
          <ReaderToolbar
            :index="sliderToChapterValue" :total="chapterList?.length || 0" unit="章"
            @previous="onPrevChapterClick" @next="onNextChapterClick" @seek="value => sliderToChapterValue = value"
            @directory="showChapterList" @appearance="showViewSetting" @settings="showSetting"
          >
            <MBookTTSButton :reading-paged-content="[]" :on-play="playTTS" />
          </ReaderToolbar>
        </div>
      </transition>

      <ReaderDirectory
        v-model:show="displayStore.showChapters" :position="displayStore.isAppView ? 'left' : 'right'"
        :book="book" :chapters="chapterList?.length ? chapterList : book?.chapters" :current="activeChapterId || chapter?.id"
        @select="item => { jumpToChapter(item); showMenu = false }"
      />
    </div>
    <slot />
  </div>
</template>

<style scoped>
.chapter-sentinel {
  height: 1px;
  width: 100%;
  pointer-events: none;
}
</style>
