import type {
  BookChapter,
  BookItem,
  BookChapterList as ChapterList,
} from '@wuji-tauri/source-extension';
import { useEventListener } from '@vueuse/core';
import _ from 'lodash';
import { showToast } from 'vant';
import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  watch,
} from 'vue';
import { useBookTTS, useSpeakingWord } from '@/hooks/useBookTTS';
import { router } from '@/router';
import { useBookStore, useTTSStore } from '@/store';
import { findMatchedChapter } from '@/utils/bookSourceAccess';
import { buildParagraphs, chapterSelector, firstVisibleParagraph, readerShortcut } from '@/utils/readerContent';

export interface LoadedChapter {
  chapter: BookChapter;
  content: string;
  paragraphs: string[];
}

export interface UseBookReadScrollOptions {
  book: () => BookItem | undefined;
  chapterList: () => ChapterList | undefined;
  chapter: () => BookChapter | undefined;
  chapterContent: () => string | undefined;
  saveProgress: (item: BookItem, chapter: BookChapter) => void;
  hasGapBefore: (id: string) => boolean;
  loadChapterContent: (chapter: BookChapter) => Promise<string>;
  nextChapter: () => void;
  toChapter: (chapter: BookChapter) => void;
}

function characterRect(text: Text, offset: number) {
  const range = document.createRange();
  const start = Math.min(offset, text.length - 1);
  range.setStart(text, start);
  range.setEnd(text, start + 1);
  return range.getBoundingClientRect();
}

// 常规段落按段首恢复。超长段落可能横跨多屏，需要找到可见的第一行。
function visibleOffset(paragraph: HTMLElement, viewport: DOMRect) {
  const text = paragraph.firstChild;
  if (!(text instanceof Text) || !text.length || paragraph.offsetHeight <= viewport.height)
    return undefined;
  return firstVisibleParagraph(text.length, i => characterRect(text, i).bottom, viewport.top + 1);
}

function revealPosition(container: HTMLElement, paragraph: HTMLElement, offset = 0) {
  container.scrollTop = paragraph.offsetTop;
  const text = paragraph.firstChild;
  if (offset > 0 && text instanceof Text && text.length && paragraph.offsetHeight > container.clientHeight) {
    const line = characterRect(text, offset);
    container.scrollTop += line.top - container.getBoundingClientRect().top;
  }
}

export function useBookReadScroll(options: UseBookReadScrollOptions) {
  const bookStore = useBookStore();
  const ttsStore = useTTSStore();

  const loadedChapters = ref<LoadedChapter[]>([]);
  const activeChapterId = ref<string>();
  const isLoadingNext = ref(false);
  const isLoadingPrev = ref(false);
  const nextFailed = ref(false);
  const prevFailed = ref(false);
  const noMoreNext = ref(false);
  const noMorePrev = ref(false);
  const MAX_LOADED_CHAPTERS = 7;

  const showMenu = ref(false);
  const scrollContainer = ref<HTMLElement | null>(null);
  useSpeakingWord(() => scrollContainer.value?.querySelector('p.speaking'));
  const isRecovering = ref(false);
  let lastInternalChapterId = '';
  let restoreTimer: ReturnType<typeof setTimeout> | undefined;
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;

  // ── 章节索引辅助 ──
  const chapterIndexes = computed(() => new Map(options.chapterList()?.map((ch, i) => [ch.id, i])));
  function getChapterIndex(chapter: BookChapter): number {
    const list = options.chapterList();
    if (!list?.length)
      return -1;
    const byId = chapterIndexes.value.get(chapter.id) ?? -1;
    if (byId >= 0)
      return byId;
    const matched = findMatchedChapter(list, chapter, String(chapter.id));
    if (!matched)
      return -1;
    return chapterIndexes.value.get(matched.id) ?? -1;
  }

  function getNextChapterMeta(chapter: BookChapter): BookChapter | undefined {
    const list = options.chapterList();
    const idx = getChapterIndex(chapter);
    if (idx < 0 || !list)
      return undefined;
    const next = list[idx + 1];
    return next && !options.hasGapBefore(next.id) ? next : undefined;
  }

  function getPrevChapterMeta(chapter: BookChapter): BookChapter | undefined {
    const list = options.chapterList();
    const idx = getChapterIndex(chapter);
    if (idx <= 0 || !list || options.hasGapBefore(chapter.id))
      return undefined;
    return list[idx - 1];
  }

  const prevGap = computed(() => {
    const first = loadedChapters.value[0]?.chapter;
    return !!first && options.hasGapBefore(first.id);
  });
  const nextGap = computed(() => {
    const last = loadedChapters.value.at(-1)?.chapter;
    const next = last && options.chapterList()?.[getChapterIndex(last) + 1];
    return !!next && options.hasGapBefore(next.id);
  });

  /** 目录未就绪或当前章对不上时，不能把边界锁死 */
  function refreshBoundaryFlags() {
    const list = options.chapterList();
    const loaded = loadedChapters.value;
    if (!list?.length || !loaded.length) {
      noMorePrev.value = false;
      noMoreNext.value = false;
      return;
    }
    const firstIdx = getChapterIndex(loaded[0].chapter);
    const lastIdx = getChapterIndex(loaded[loaded.length - 1].chapter);
    noMorePrev.value = firstIdx === 0;
    noMoreNext.value = lastIdx >= 0 && lastIdx === list.length - 1;
  }

  // ── TTS 集成 ──
  const ttsActiveChapterId = ref<string>();

  const ttsChapter = computed(() => {
    // 优先使用听书活动章节，如果没设置则跟随当前活动的可见章节
    const id = ttsActiveChapterId.value || activeChapterId.value;
    return loadedChapters.value.find(c => c.chapter.id === id);
  });

  const playParagraph = useBookTTS({
    textAt: index => ttsChapter.value?.paragraphs[index],
    title: () => ttsChapter.value?.chapter.title,
    chapterContent: () => ttsChapter.value?.content,
    chapterId: () => ttsChapter.value?.chapter.id,
    nextChapter: () => {
      void goToTtsNextChapter();
    },
    prevChapter: () => {
      void goToTtsPrevChapter();
    },
  });

  async function goToTtsNextChapter() {
    if (!ttsChapter.value)
      return;
    const nextMeta = getNextChapterMeta(ttsChapter.value.chapter);
    if (!nextMeta) {
      ttsStore.stop();
      options.nextChapter();
      return;
    }

    const alreadyLoaded = loadedChapters.value.some(
      c => c.chapter.id === nextMeta.id,
    );
    if (!alreadyLoaded) {
      const last = loadedChapters.value[loadedChapters.value.length - 1];
      if (last?.chapter.id === ttsChapter.value.chapter.id)
        await loadNextChapter();
    }

    if (loadedChapters.value.some(c => c.chapter.id === nextMeta.id)) {
      ttsActiveChapterId.value = nextMeta.id;
      return;
    }

    // 缓冲区里没有下一章时，先锁定目标章再走路由，避免 ttsActiveChapterId 卡在旧章
    ttsActiveChapterId.value = nextMeta.id;
    options.nextChapter();
  }

  async function goToTtsPrevChapter() {
    if (!ttsChapter.value)
      return;
    const prevMeta = getPrevChapterMeta(ttsChapter.value.chapter);
    if (!prevMeta) {
      showToast('没有上一章了');
      return;
    }

    const alreadyLoaded = loadedChapters.value.some(
      c => c.chapter.id === prevMeta.id,
    );
    if (!alreadyLoaded) {
      const first = loadedChapters.value[0];
      if (first?.chapter.id === ttsChapter.value.chapter.id)
        await loadPrevChapter();
    }

    if (loadedChapters.value.some(c => c.chapter.id === prevMeta.id)) {
      ttsActiveChapterId.value = prevMeta.id;
      return;
    }

    ttsActiveChapterId.value = prevMeta.id;
    options.toChapter(prevMeta);
  }

  function visiblePosition(chapterId: string) {
    const container = scrollContainer.value;
    const paragraphs = container?.querySelector(chapterSelector(chapterId))?.getElementsByTagName('p');
    if (!container || !paragraphs?.length)
      return;
    const viewport = container.getBoundingClientRect();
    if (!viewport.height || !viewport.width)
      return;
    // scrollTop 会取整，忽略上一段不足一像素的尾部。
    const index = firstVisibleParagraph(paragraphs.length, i => paragraphs[i].getBoundingClientRect().bottom, viewport.top + 1);
    const paragraph = paragraphs[index];
    return { index, paragraph, offset: visibleOffset(paragraph, viewport) };
  }

  watch(
    () => [bookStore.fontSize, bookStore.fontFamily, bookStore.lineHeight, bookStore.readPGap, bookStore.paddingX],
    () => {
      const id = activeChapterId.value;
      if (!id || isRecovering.value)
        return;
      const position = visiblePosition(id);
      if (!position)
        return;
      nextTick(() => {
        const container = scrollContainer.value;
        if (activeChapterId.value === id && container?.contains(position.paragraph))
          revealPosition(container, position.paragraph, position.offset);
      });
    },
  );

  function playTTS() {
    if (!activeChapterId.value)
      return;
    ttsActiveChapterId.value = activeChapterId.value;
    const start = visiblePosition(activeChapterId.value);
    playParagraph(start?.index ?? 0, start?.offset);
  }

  // 普通段落只在换段时定位，横跨多屏的段落按当前词的位置滚动。
  watch(
    [() => ttsStore.speakingParagraph, () => ttsStore.speakingCharIndex],
    ([speaking, offset], [previous]) => {
      const container = scrollContainer.value;
      if (!container || !speaking || isRecovering.value || offset < 0)
        return;
      const paragraph = container.querySelector<HTMLElement>(
        `${chapterSelector(speaking.chapterId)} [data-p-index="${speaking.index}"]`,
      );
      if (!paragraph)
        return;
      const text = paragraph.firstChild;
      const viewport = container.getBoundingClientRect();
      if (paragraph.offsetHeight > viewport.height && text instanceof Text && text.length) {
        const line = characterRect(text, offset);
        if (line.top < viewport.top || line.bottom > viewport.top + viewport.height * 0.8)
          container.scrollBy({ top: line.top - viewport.top - viewport.height * 0.3, behavior: 'smooth' });
      }
      else if (speaking !== previous) {
        const rect = paragraph.getBoundingClientRect();
        if (rect.top < viewport.top || rect.bottom > viewport.bottom || speaking.chapterId !== previous?.chapterId)
          paragraph.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    },
    { flush: 'post' },
  );

  // 当听书停止时，清空追踪 ID，以便下次从当前可见位置重新开始
  watch(
    () => ttsStore.isReading,
    (reading) => {
      if (!reading) {
        ttsActiveChapterId.value = undefined;
      }
    },
  );

  const activeChapterTitle = computed(() => {
    const lc = loadedChapters.value.find(
      c => c.chapter.id === activeChapterId.value,
    );
    return lc?.chapter.title || options.chapter()?.title;
  });

  const forceSaveProgress = () => {
    if (isRecovering.value)
      return;
    const currentBook = options.book();
    const id = activeChapterId.value;
    if (!id || !currentBook)
      return;
    const index = chapterIndexes.value.get(id);
    const chapter = index === undefined ? options.chapter() : options.chapterList()?.[index];
    const position = visiblePosition(id);
    if (!position || chapter?.id !== id)
      return;
    // 普通段落整段可见时保留翻页模式的段内位置，避免切回来时退到上一页。
    if (position.index === chapter.readingParagraph && (position.offset === undefined || position.offset === (chapter.readingOffset ?? 0)))
      return;
    chapter.readingParagraph = position.index;
    chapter.readingPage = undefined;
    chapter.readingOffset = position.offset;
    options.saveProgress(currentBook, chapter);
  };

  const debouncedSaveProgress = _.debounce(forceSaveProgress, 500);

  // ── 章节切换与路由同步 ──
  const syncRouteToActiveChapter = (chapterId: string) => {
    if (router.currentRoute.value.name === 'BookRead' && chapterId && chapterId !== lastInternalChapterId) {
      lastInternalChapterId = chapterId;
      router.replace({
        query: router.currentRoute.value.query,
        params: {
          ...router.currentRoute.value.params,
          chapterId,
        },
      });
      forceSaveProgress();
    }
  };

  const updateActiveChapter = () => {
    const container = scrollContainer.value;
    if (!container)
      return;
    const containerRect = container.getBoundingClientRect();
    const wrappers = container.querySelectorAll('.chapter-wrapper');
    const targetY = containerRect.top + containerRect.height * 0.3;

    // 听书状态下的特殊逻辑：优先跟随听书进度
    if (ttsStore.isReading && ttsActiveChapterId.value) {
      const ttsId = ttsActiveChapterId.value;
      const ttsEl = container.querySelector(
        chapterSelector(ttsId),
      ) as HTMLElement;
      if (ttsEl) {
        const rect = ttsEl.getBoundingClientRect();
        // 只要听书章节在视口内可见，就将其设为活动章节，防止与滚动同步逻辑产生冲突（打架）
        if (
          rect.bottom > containerRect.top
          && rect.top < containerRect.bottom
        ) {
          if (ttsId !== activeChapterId.value) {
            activeChapterId.value = ttsId;
            syncRouteToActiveChapter(ttsId);
          }
          return;
        }
      }
    }

    for (let i = 0; i < wrappers.length; i++) {
      const el = wrappers[i] as HTMLElement;
      const rect = el.getBoundingClientRect();
      if (rect.top <= targetY && rect.bottom >= targetY) {
        const chId = el.dataset.chapterId;
        if (chId && chId !== activeChapterId.value) {
          activeChapterId.value = chId;
          syncRouteToActiveChapter(chId);
        }
        break;
      }
    }
  };

  // ── 加载逻辑 ──
  async function loadNextChapter() {
    if (isLoadingNext.value || noMoreNext.value)
      return;
    const buffer = loadedChapters.value;
    const last = buffer[buffer.length - 1];
    if (!last)
      return;
    const nextCh = getNextChapterMeta(last.chapter);
    if (!nextCh) {
      const idx = getChapterIndex(last.chapter);
      if (idx >= 0)
        noMoreNext.value = true;
      return;
    }

    nextFailed.value = false;
    isLoadingNext.value = true;
    try {
      const content = await options.loadChapterContent(nextCh).catch(() => '');
      if (loadedChapters.value[loadedChapters.value.length - 1] !== last)
        return;
      if (!content) {
        nextFailed.value = true;
        return;
      }
      loadedChapters.value.push({
        chapter: nextCh,
        content,
        paragraphs: buildParagraphs(nextCh.title, content),
      });
      if (!getNextChapterMeta(nextCh))
        noMoreNext.value = true;

      await nextTick();
      if (loadedChapters.value !== buffer)
        return;

      // 智能修剪：听书中优先保住朗读章节，避免正在读的章被卸掉
      const keepId = ttsActiveChapterId.value || activeChapterId.value;
      if (loadedChapters.value.length > MAX_LOADED_CHAPTERS) {
        const activeIdx = loadedChapters.value.findIndex(
          c => c.chapter.id === keepId,
        );
        const scrollEl = scrollContainer.value;

        if (activeIdx < MAX_LOADED_CHAPTERS / 2) {
          // 活跃章节在前半段，从尾部修剪
          while (loadedChapters.value.length > MAX_LOADED_CHAPTERS) {
            loadedChapters.value.pop();
            noMoreNext.value = false;
          }
        }
        else if (scrollEl) {
          // 从头部修剪，并补偿滚动位置
          const prevScrollHeight = scrollEl.scrollHeight;
          let trimmed = false;
          while (loadedChapters.value.length > MAX_LOADED_CHAPTERS) {
            loadedChapters.value.shift();
            noMorePrev.value = false;
            trimmed = true;
          }
          if (trimmed) {
            await nextTick();
            if (loadedChapters.value !== buffer)
              return;
            const newScrollHeight = scrollEl.scrollHeight;
            scrollEl.scrollTop -= prevScrollHeight - newScrollHeight;
          }
        }
      }
    }
    finally {
      if (loadedChapters.value === buffer)
        isLoadingNext.value = false;
    }
  }

  async function loadPrevChapter() {
    if (isLoadingPrev.value || noMorePrev.value)
      return;
    const buffer = loadedChapters.value;
    const first = buffer[0];
    if (!first)
      return;
    const prevCh = getPrevChapterMeta(first.chapter);
    if (!prevCh) {
      // 对不上目录时先不锁死，等目录补齐后再试
      if (getChapterIndex(first.chapter) === 0)
        noMorePrev.value = true;
      return;
    }

    const scrollEl = scrollContainer.value;
    if (!scrollEl)
      return;

    // 加载、重试和首章提示的高度不同。以原正文为锚点，避免恢复位置时多退一段。
    const anchor = scrollEl.querySelector<HTMLElement>(chapterSelector(first.chapter.id));
    const initialTop = anchor?.offsetTop;
    prevFailed.value = false;
    isLoadingPrev.value = true;
    try {
      const content = await options.loadChapterContent(prevCh).catch(() => '');
      if (loadedChapters.value[0] !== first)
        return;
      if (content) {
        loadedChapters.value.unshift({
          chapter: prevCh,
          content,
          paragraphs: buildParagraphs(prevCh.title, content),
        });
        if (!getPrevChapterMeta(prevCh))
          noMorePrev.value = true;
      }
      else {
        prevFailed.value = true;
      }

      // 补偿 scrollTop，在补偿完成前锁定避免 updateActiveChapter 误判
      isRecovering.value = true;
      isLoadingPrev.value = false;
      await nextTick();
      if (loadedChapters.value !== buffer)
        return;
      if (anchor?.isConnected && initialTop !== undefined && (content || scrollEl.scrollTop > 0))
        scrollEl.scrollTop += anchor.offsetTop - initialTop;

      // 等待浏览器完成布局后释放锁
      clearTimeout(releaseTimer);
      releaseTimer = setTimeout(() => {
        isRecovering.value = false;
      }, 80);

      if (loadedChapters.value.length > MAX_LOADED_CHAPTERS) {
        const keepId = ttsActiveChapterId.value || activeChapterId.value;
        // 确保听书/活跃章节不被修剪
        while (loadedChapters.value.length > MAX_LOADED_CHAPTERS) {
          if (
            loadedChapters.value[loadedChapters.value.length - 1].chapter.id
            !== keepId
          ) {
            loadedChapters.value.pop();
            noMoreNext.value = false;
          }
          else {
            break;
          }
        }
      }
    }
    finally {
      if (loadedChapters.value === buffer)
        isLoadingPrev.value = false;
    }
  }

  // ── 初始化监听 ──
  watch(
    [options.chapter, options.chapterContent],
    ([ch, content]) => {
      if (ch && content !== undefined && content !== null) {
        const loaded = loadedChapters.value.find(entry => entry.chapter.id === ch.id);
        // 滚动同步时保留缓冲区，手动刷新同一章也要展示新正文。
        if (ch.id === lastInternalChapterId && loaded?.content === content)
          return;
        // 父级已经提交目标章节，不能再把旧章节的延迟保存写回书架。
        debouncedSaveProgress.cancel();
        if (!loaded || loaded.content !== content) {
          if (activeChapterId.value === ch.id)
            forceSaveProgress();
          clearTimeout(restoreTimer);
          clearTimeout(releaseTimer);
          isLoadingPrev.value = false;
          isLoadingNext.value = false;
          loadedChapters.value = [
            {
              chapter: ch,
              content,
              paragraphs: buildParagraphs(ch.title, content),
            },
          ];
          activeChapterId.value = ch.id;
          lastInternalChapterId = ch.id;
          noMoreNext.value = false;
          noMorePrev.value = false;
          nextFailed.value = false;
          prevFailed.value = false;
          if (ttsStore.isReading)
            ttsActiveChapterId.value = ch.id;

          refreshBoundaryFlags();

          isRecovering.value = true;
          const buffer = loadedChapters.value;
          nextTick(() => {
            const tryScroll = (attempts = 0) => {
              if (loadedChapters.value !== buffer)
                return;
              if (scrollContainer.value) {
                const playing = ttsStore.speakingParagraph;
                const followVoice = playing?.chapterId === ch.id;
                const extra = followVoice ? playing.index : Number(ch.readingParagraph) || 0;
                const p = scrollContainer.value.querySelector(
                  `${chapterSelector(ch.id)} [data-p-index="${extra}"]`,
                ) as HTMLElement;

                if (p) {
                  if (p.offsetTop === 0 && extra > 0 && attempts < 10) {
                    restoreTimer = setTimeout(() => tryScroll(attempts + 1), 50);
                    return;
                  }
                  revealPosition(scrollContainer.value, p, followVoice ? ttsStore.speakingCharIndex : ch.readingOffset);
                }
                else {
                  scrollContainer.value.scrollTop = 0;
                }
              }
              isRecovering.value = false;
              void loadPrevChapter();
              void loadNextChapter();
            };
            if (loadedChapters.value === buffer && scrollContainer.value)
              restoreTimer = setTimeout(() => tryScroll(0), 150);
          });
        }
        else {
          // 从目录跳转到已预读章节时，必须移动阅读位置。
          activeChapterId.value = ch.id;
          lastInternalChapterId = ch.id;
          nextTick(() => {
            if (activeChapterId.value === ch.id)
              scrollContainer.value?.querySelector(chapterSelector(ch.id))?.scrollIntoView({ block: 'start' });
          });
          if (ttsStore.isReading)
            ttsActiveChapterId.value = ch.id;
        }
      }
    },
    { immediate: true },
  );

  watch(
    options.chapterList,
    (chapters) => {
      if (!chapters?.length)
        return;
      refreshBoundaryFlags();
      void loadPrevChapter();
      void loadNextChapter();
    },
  );

  function onScroll() {
    const el = scrollContainer.value;
    if (!el || isRecovering.value || router.currentRoute.value.name !== 'BookRead')
      return;

    // 先更新活跃章节和保存进度，再决定是否加载更多
    updateActiveChapter();
    debouncedSaveProgress();

    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceToBottom < 500 && !nextFailed.value)
      loadNextChapter();
    if (el.scrollTop < 50 && !prevFailed.value)
      loadPrevChapter();

    // 听书读到缓冲区最后一章时，提前加载下一章，避免跨章断播
    if (
      ttsStore.isReading
      && ttsActiveChapterId.value
      && !nextFailed.value
      && loadedChapters.value[loadedChapters.value.length - 1]?.chapter.id
      === ttsActiveChapterId.value
    ) {
      loadNextChapter();
    }
  }

  useEventListener(document, 'keydown', (event) => {
    const el = scrollContainer.value;
    if (!el?.isConnected || router.currentRoute.value.name !== 'BookRead' || !readerShortcut(event))
      return;
    const page = Math.max(100, el.clientHeight - 90);
    const offsets: Record<string, number> = { ArrowUp: -100, ArrowDown: 100, PageUp: -page, PageDown: page };
    if (typeof offsets[event.key] === 'number') {
      event.preventDefault();
      el.scrollBy({ top: offsets[event.key], behavior: 'smooth' });
    }
    else if (event.key === ' ' && !event.repeat) {
      event.preventDefault();
      showMenu.value = !showMenu.value;
    }
  });
  useEventListener(window, 'pagehide', forceSaveProgress);
  useEventListener(document, 'visibilitychange', () => {
    if (document.hidden)
      forceSaveProgress();
  });

  // ── 生命周期 ──
  let savedScrollTop = 0; // keep-alive 场景下保存滚动位置

  useEventListener(scrollContainer, 'scroll', onScroll, { passive: true });
  onMounted(() => {
    // 如果已经正在听书，尝试从 ttsStore 恢复追踪的章节 ID，以确保模式切换后进度依然锁定
    if (ttsStore.isReading && ttsStore.speakingParagraph?.chapterId) {
      ttsActiveChapterId.value = ttsStore.speakingParagraph.chapterId;
    }
  });

  onBeforeUnmount(() => {
    clearTimeout(restoreTimer);
    clearTimeout(releaseTimer);
    debouncedSaveProgress.cancel();
    forceSaveProgress();
    loadedChapters.value = [];
  });

  onDeactivated(() => {
    // 保存滚动位置，keep-alive 后 WebView 可能会重置 scrollTop
    savedScrollTop = scrollContainer.value?.scrollTop ?? 0;
    debouncedSaveProgress.cancel?.();
    forceSaveProgress();
  });

  onActivated(() => {
    // 恢复滚动位置
    if (scrollContainer.value && savedScrollTop > 0) {
      nextTick(() => {
        if (scrollContainer.value) {
          scrollContainer.value.scrollTop = savedScrollTop;
        }
      });
    }
  });

  // ── 样式计算 ──
  const computedStyle = computed(() => {
    const baseStyle = {
      paddingLeft: `${bookStore.paddingX}px`,
      paddingRight: `${bookStore.paddingX}px`,
      paddingTop: `${bookStore.paddingTop}px`,
      paddingBottom: `${bookStore.paddingBottom}px`,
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

    if (bookStore.currTheme.customStyle) {
      return { ...baseStyle, ...bookStore.currTheme.customStyle };
    }
    return baseStyle;
  });

  return {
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
  };
}
