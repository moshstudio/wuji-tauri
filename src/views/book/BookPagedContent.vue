<script lang="ts" setup>
import type { BookChapter, BookItem } from '@wuji-tauri/source-extension';
import type { Swiper as SwiperType } from 'swiper/types';
import type { BookSource } from '@/types';
import type { LineData, ReaderResult } from '@/utils/reader/types';
import { storeToRefs } from 'pinia';
import { Swiper, SwiperSlide } from 'swiper/vue';
import { showToast } from 'vant';
import { computed, nextTick, onDeactivated, ref, shallowRef, watch } from 'vue';
import MBookTTSButton from '@/components/button/MBookTTSButton.vue';
import ReaderDirectory from '@/components/reader/ReaderDirectory.vue';
import ReaderHeader from '@/components/reader/ReaderHeader.vue';
import ReaderToolbar from '@/components/reader/ReaderToolbar.vue';
import { useBookReaderMenu } from '@/hooks/useBookReaderMenu';
import { useSpeakingWord } from '@/hooks/useBookTTS';
import { router } from '@/router';
import {
  useBookStore,
  useDisplayStore,
  useTTSStore,
} from '@/store';
import { useBackStore } from '@/store/backStore';
import { getChapterIndex } from '@/utils/bookSourceAccess';
import 'swiper/css';

const props = withDefaults(
  defineProps<{
    book?: BookItem;
    bookSource?: BookSource;
    chapterList?: BookChapter[];
    readingChapter?: BookChapter;
    readingContent?: ReaderResult;
    prevChapterContent?: ReaderResult;
    nextChapterContent?: ReaderResult;
    fullScreenClickToNext: boolean;
    inShelf: boolean;
    addToShelf: () => void;
    showViewSetting: () => void;
    showSetting: () => void;
    showSwitchSource: () => void;
    toChapter: (chapter: BookChapter) => void;
    prevChapter: (toLast?: boolean) => void;
    nextChapter: () => void;
    refreshChapter: () => void;
    refreshChapters: () => void;
    playTts: () => void;
    onDownload?: () => void;
  }>(),
  {},
);
const readingPageIndex = defineModel<number>('readingPageIndex', {
  required: true,
});
const backStore = useBackStore();
const displayStore = useDisplayStore();
const bookStore = useBookStore();
const ttsStore = useTTSStore();
const { showChapters: isShowChapterList }
  = storeToRefs(displayStore);

const element = ref<HTMLElement>();
const swiperElement = shallowRef<SwiperType>();
/** 显示菜单 */
const showMenu = ref(false);

/** 最大章节数 */
const chapterCount = computed(() => props.chapterList?.length || 0);
/** 章节位置（0开始）；目录未就绪或对不上时为 -1，不能当成第一章/最后一章 */
const readingChapterIndex = computed(() =>
  getChapterIndex(props.chapterList, props.readingChapter),
);
const catalogReady = computed(
  () => chapterCount.value > 0 && readingChapterIndex.value >= 0,
);

function chapterPreview(title?: string): LineData[] {
  if (!title)
    return [];
  return [{
    isTitle: true,
    center: false,
    pFirst: false,
    pLast: true,
    pIndex: 0,
    lineIndex: 0,
    textIndex: 0,
    text: title,
  }];
}

const prevPageContent = computed(() => {
  if (readingPageIndex.value > 0)
    return props.readingContent?.[readingPageIndex.value - 1] ?? [];
  return props.prevChapterContent?.at(-1)
    ?? chapterPreview(props.chapterList?.[readingChapterIndex.value - 1]?.title);
});
const currPageContent = computed(() => props.readingContent?.[readingPageIndex.value] ?? []);
const nextPageContent = computed(() => {
  if (!props.readingContent?.length)
    return [];
  return props.readingContent[readingPageIndex.value + 1]
    ?? props.nextChapterContent?.[0]
    ?? chapterPreview(props.chapterList?.[readingChapterIndex.value + 1]?.title);
});

/** 是否为第一页 */
const isFirstPage = computed(
  () =>
    catalogReady.value
    && readingChapterIndex.value === 0
    && readingPageIndex.value === 0,
);
/** 是否为最后一页 */
const isLastPage = computed(
  () =>
    catalogReady.value
    && readingChapterIndex.value === chapterCount.value - 1
    && readingPageIndex.value === (props.readingContent?.length || 0) - 1,
);

interface Page {
  content: LineData[];
  title?: string;
  pageNo: number | '';
  totalPage: number | '';
  isEndSlide?: boolean;
}

const pages = computed<Page[]>(() => [
  readingPageIndex.value <= 0
    ? {
        content: prevPageContent.value,
        title: props.chapterList?.[readingChapterIndex.value - 1]?.title,
        pageNo: props.prevChapterContent?.length || '',
        totalPage: props.prevChapterContent?.length || '',
      }
    : {
        content: prevPageContent.value,
        title: props.readingChapter?.title,
        pageNo: readingPageIndex.value,
        totalPage: props.readingContent?.length || '',
      },
  {
    content: currPageContent.value,
    title: props.readingChapter?.title,
    pageNo: readingPageIndex.value + 1,
    totalPage: props.readingContent?.length || '',
  },
  readingPageIndex.value < (props.readingContent?.length || 0) - 1
    ? {
        content: nextPageContent.value,
        title: props.readingChapter?.title,
        pageNo: readingPageIndex.value + 2,
        totalPage: props.readingContent?.length || '',
      }
    : (isLastPage.value
        ? {
            content: [],
            title: '已读完',
            pageNo: -1,
            totalPage: -1,
            isEndSlide: true,
          }
        : {
            content: nextPageContent.value,
            title: props.chapterList?.[readingChapterIndex.value + 1]?.title,
            pageNo: 1,
            totalPage: props.nextChapterContent?.length || '',
          }),
]);

const speakingLine = computed(() => {
  const paragraph = ttsStore.speakingParagraph;
  if (!paragraph || paragraph.chapterId !== props.readingChapter?.id)
    return;
  const offset = ttsStore.speakingCharIndex;
  return currPageContent.value.find(line =>
    line.pIndex === paragraph.index && line.textIndex <= offset && offset < line.textIndex + line.text.length);
});

useSpeakingWord(() => element.value?.querySelector('p.speaking'), () => speakingLine.value?.textIndex ?? 0);

let turnQueue = 0;
const sliderToPageValue = computed({
  get() {
    return readingPageIndex.value + 1;
  },
  set(v) {
    if (v > 0) {
      turnQueue = 0;
      setPage(v - 1);
    }
  },
});

// Swiper 只保留相邻三页。动画期间合并快速输入，回到中间页并更新正文后再继续。
function turn(direction: 1 | -1, queued = false) {
  const swiper = swiperElement.value;
  if (!swiper || swiper.destroyed || !props.readingContent?.length)
    return;
  if (swiper.animating) {
    turnQueue = Math.max(-4, Math.min(4, turnQueue + direction));
    return;
  }
  const target = swiper.activeIndex + direction;
  if (target >= 0 && target <= 2)
    swiper.slideTo(target, queued ? 90 : 160);
}

function pagePrev() {
  turn(-1);
}

function pageNext() {
  turn(1);
}

function setPage(index: number) {
  if (index === readingPageIndex.value || !props.readingContent?.[index])
    return;
  readingPageIndex.value = index;
  if (ttsStore.isReading)
    props.playTts();
}

function resetTurns() {
  turnQueue = 0;
  swiperElement.value?.slideTo(1, 0, false);
}
onDeactivated(resetTurns);

defineExpose({
  element,
  pagePrev,
  pageNext,
  toggleMenu: () => {
    showMenu.value = !showMenu.value;
  },
});

function onClickPage(
  _swiper: SwiperType,
  e: PointerEvent | MouseEvent | TouchEvent,
) {
  if ((e.target as HTMLElement)?.closest('.van-button'))
    return;
  if (showMenu.value) {
    showMenu.value = false;
    return;
  }
  if (!element.value)
    return;
  const rect = element.value.getBoundingClientRect();
  const width = rect.width;
  const height = rect.height;
  const point = 'touches' in e ? e.touches[0] ?? e.changedTouches[0] : e;
  if (!point)
    return;
  const x = point.clientX - rect.left;
  const y = point.clientY - rect.top;

  // 定义区域阈值（例如20%的边缘区域）
  const threshold = 0.315;
  const xThreshold = width * threshold;
  const yThreshold = height * threshold;

  let zone: 'center' | 'left' | 'right' | 'top' | 'bottom' = 'center';

  // 判断点击区域
  if (x < xThreshold) {
    zone = 'left';
  }
  else if (x > width - xThreshold) {
    zone = 'right';
  }
  else if (y < yThreshold) {
    zone = 'top';
  }
  else if (y > height - yThreshold) {
    zone = 'bottom';
  }
  switch (zone) {
    case 'left':
    case 'top':
      if (props.fullScreenClickToNext) {
        pageNext();
      }
      else {
        pagePrev();
      }
      break;
    case 'right':
    case 'bottom':
      pageNext();
      break;
    case 'center':
      showMenu.value = true;
      break;
  }
}

function handlePageChange(swiper: SwiperType) {
  const direction = swiper.activeIndex - 1;
  if (!props.readingContent?.length) {
    resetTurns();
    return;
  }
  if (direction !== 0) {
    const index = readingPageIndex.value + direction;
    if (index < 0 || index >= props.readingContent.length) {
      turnQueue = 0;
      if (direction > 0 && isLastPage.value)
        return;
      swiper.slideTo(1, 0, false);
      if (direction > 0)
        props.nextChapter();
      else if (isFirstPage.value)
        showToast('已经是第一页了');
      else
        props.prevChapter(true);
      return;
    }
    setPage(index);
    swiper.slideTo(1, 0, false);
  }

  if (!turnQueue)
    return;
  nextTick(() => {
    if (!turnQueue || swiper.destroyed)
      return;
    // 先让浏览器应用中间页的零时长位移。同帧直接重设相同目标会丢失 transitionend。
    swiper.getTranslate();
    const next = turnQueue > 0 ? 1 : -1;
    turnQueue -= next;
    turn(next, true);
  });
}

function showChapterList() {
  isShowChapterList.value = true;
}

const computedStyle = computed(() => {
  const baseStyle = {
    paddingLeft: `${bookStore.paddingX}px`,
    paddingRight: `${bookStore.paddingX}px`,
    color: bookStore.currTheme.color || '#333',
    backgroundColor: bookStore.currTheme.bgColor || '#fff',
    backgroundImage:
      bookStore.currTheme.bgGradient || bookStore.currTheme.bgImage || '',
    backgroundRepeat: bookStore.currTheme.bgRepeat || 'repeat',
    backgroundSize: bookStore.currTheme.bgSize || 'auto',
    backgroundPosition: bookStore.currTheme.bgPosition || '0 0',
    backgroundAttachment: bookStore.currTheme.bgAttachment,
    backgroundBlendMode: bookStore.currTheme.bgBlendMode,
    textShadow: bookStore.currTheme.textShadow,
    boxShadow: bookStore.currTheme.boxShadow,
    border: bookStore.currTheme.border,
    textDecoration: bookStore.underline ? 'underline solid 0.5px' : 'none',
  };

  // 安全地合并 customStyle
  if (bookStore.currTheme.customStyle) {
    return { ...baseStyle, ...bookStore.currTheme.customStyle };
  }

  return baseStyle;
});

useBookReaderMenu(showMenu);

watch([() => props.readingChapter?.id, () => props.readingContent], resetTurns);
</script>

<template>
  <div
    id="read-content"
    ref="element"
    class="fixed box-border flex h-screen w-screen min-w-0 flex-shrink-0 select-none flex-col overflow-hidden"
    :class="[showMenu ? '' : 'hide_menu']"
  >
    <!-- 顶部菜单 -->
    <transition
      enter-active-class="transition-all duration-100 ease-out"
      enter-from-class="opacity-0 transform -translate-y-full"
      enter-to-class="opacity-100 transform translate-y-0"
      leave-active-class="transition-all duration-100 ease-in"
      leave-from-class="opacity-100 transform translate-y-0"
      leave-to-class="opacity-0 transform -translate-y-full"
    >
      <div
        v-show="showMenu"
        class="top_menu absolute left-0 top-0 z-[5] flex w-full flex-col gap-2 bg-[var(--van-background)] p-2 shadow transition" :class="{ 'pr-[58px]': !displayStore.isAppView }"
      >
        <ReaderHeader
          :title="book?.title" :chapter="readingChapter?.title" :source="bookSource?.item.name || (book ? '本机缓存' : '')" :in-shelf="inShelf"
          @back="backStore.back()" @download="onDownload?.()" @refresh="refreshChapter()" @switch-source="showSwitchSource()"
          @add="addToShelf()" @shelf="router.push({ name: 'BookShelf' })"
        />
      </div>
    </transition>

    <!-- 阅读内容页 -->
    <Swiper
      class="h-full w-full flex-grow"
      :grab-cursor="true"
      :speed="160"
      :slides-per-view="1"
      :initial-slide="1"
      @swiper="(swiper) => (swiperElement = swiper)"
      @slide-change-transition-end="handlePageChange"
      @click="onClickPage"
    >
      <SwiperSlide
        v-for="({ content, title, pageNo, totalPage, isEndSlide }, slideIndex) in pages"
        :key="`slide_${slideIndex}`"
      >
        <div v-if="isEndSlide" class="flex h-full w-full flex-col items-center justify-center gap-6" :style="computedStyle">
          <div class="text-sm opacity-40">
            已经是最后一页了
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
        <div
          v-else
          class="flex h-full w-full flex-col overflow-hidden underline-offset-[6px]"
          :style="computedStyle"
        >
          <!-- 顶部状态占位 -->
          <div
            class="status_bar w-full"
            :style="{ height: `${bookStore.paddingTop}px` }"
          />
          <!-- 小说段落 -->
          <div
            class="flex min-h-0 w-full flex-grow flex-col items-center"
            :class="pageNo === totalPage ? 'justify-start' : 'justify-around'"
          >
            <p
              v-for="(line, pIndex) of content"
              :key="`p_${slideIndex}_${pIndex}`"
              class="w-full shrink-0 overflow-hidden"
              :class="{ speaking: slideIndex === 1 && line === speakingLine }"
              :style="{
                'font-size': `${bookStore.fontSize * (line.isTitle ? 1.3 : 1)}px`,
                'font-weight': line.isTitle
                  ? Math.min(bookStore.fontWeight + 200, 900)
                  : bookStore.fontWeight,
                'font-family': bookStore.fontFamily,
                'line-height': line.isTitle
                  ? bookStore.lineHeight * 1.3
                  : bookStore.lineHeight,
                'text-indent': line.pFirst
                  ? `${(line.isTitle ? 1.3 : 1) * 2}em`
                  : '0px',
                'text-align': 'justify',
                'text-align-last': line.center ? 'justify' : 'auto',
                'padding-top':
                  pIndex > 0 && line.pFirst
                    ? `${bookStore.readPGap}px`
                    : '0px',
                'padding-bottom':
                  line.isTitle && line.pLast
                    ? `${bookStore.readPGap * 1.3}px`
                    : '0px',
                'whiteSpace': 'nowrap',
              }"
            >
              {{ line.text }}
            </p>
          </div>

          <!-- 顶底部状态占位 -->
          <div
            class="bottom_bar flex flex-shrink-0 items-center justify-between text-xs"
            :style="{ height: `${bookStore.paddingBottom}px` }"
          >
            <p class="truncate">
              {{ title }}
            </p>
            <div class="flex shrink-0 gap-2 tabular-nums">
              <span v-if="pageNo && totalPage">{{ pageNo }}/{{ totalPage }}</span>
              <span v-if="catalogReady">{{ (readingChapterIndex / chapterCount * 100).toFixed(1) }}%</span>
            </div>
          </div>
        </div>
      </SwiperSlide>
    </Swiper>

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
        class="bottom-menu up-shadow absolute bottom-0 left-0 z-[6] flex w-full flex-col bg-[var(--van-background-2)] p-2 text-[var(--van-text-color)] transition"
        :class="displayStore.isAppView ? 'pb-[50px]' : 'pr-[58px]'"
      >
        <ReaderToolbar
          :index="sliderToPageValue" :total="readingContent?.length || 0" unit="页"
          @previous="prevChapter()" @next="nextChapter()" @seek="value => sliderToPageValue = value"
          @directory="showChapterList" @appearance="showViewSetting" @settings="showSetting"
        >
          <MBookTTSButton :reading-paged-content="readingContent || [[]]" :on-play="playTts" />
        </ReaderToolbar>
      </div>
    </transition>

    <ReaderDirectory
      v-model:show="isShowChapterList" :position="displayStore.isAppView ? 'left' : 'right'"
      :book="book" :chapters="chapterList?.length ? chapterList : book?.chapters" :current="readingChapter?.id"
      @select="item => { toChapter(item); showMenu = false }"
    />
  </div>
</template>

<style scoped>
.speaking {
  background-color: rgba(255, 165, 0, 0.3);
}
</style>
