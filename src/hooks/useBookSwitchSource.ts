import type { BookChapter, BookItem } from '@wuji-tauri/source-extension';
import { showToast } from 'vant';
import { useBookSourceSearch } from '@/hooks/useReaderSourceSearch';
import { pendingSourceSwitch, startSourceSwitch } from '@/hooks/useShelfSourceSwitch';
import { router } from '@/router';
import { resolveSwitchChapter } from '@/utils/bookSourceAccess';

export function useBookSwitchSource() {
  const search = useBookSourceSearch();

  function getMatchedChapter(
    newBookItem: BookItem,
    options?: {
      chapterId?: string;
      readingChapter?: BookChapter;
      originalChapters?: BookChapter[];
    },
  ) {
    if (!newBookItem.chapters?.length)
      return undefined;
    const chapterId = options?.chapterId || '';
    const currentChapter
      = options?.readingChapter
        || options?.originalChapters?.find(c => c.id === chapterId);
    return resolveSwitchChapter(
      newBookItem.chapters,
      currentChapter,
      chapterId,
      options?.originalChapters,
    )?.chapter;
  }

  async function switchSource(
    newBookItem: BookItem,
    options?: {
      chapterId?: string;
      readingChapter?: BookChapter;
      originalChapters?: BookChapter[];
    },
  ) {
    if (!newBookItem.chapters?.length) {
      showToast('章节为空');
      return false;
    }

    const chapterId = options?.chapterId || '';
    const currentChapter
      = options?.readingChapter
        || options?.originalChapters?.find(c => c.id === chapterId);

    const resolved = resolveSwitchChapter(
      newBookItem.chapters,
      currentChapter,
      chapterId,
      options?.originalChapters,
    );

    if (!resolved) {
      showToast('章节为空');
      return false;
    }

    const { chapter, exact } = resolved;

    if (currentChapter && exact) {
      chapter.readingPage = currentChapter.readingPage;
      chapter.readingParagraph = currentChapter.readingParagraph;
      chapter.readingOffset = currentChapter.readingOffset;
    }

    search.showSwitchSourceDialog.value = false;

    startSourceSwitch(search.target.value, { kind: 'book', item: newBookItem }, !!currentChapter && !exact);
    if (!exact && currentChapter && !pendingSourceSwitch('book', newBookItem)) {
      showToast(`未精确匹配，已打开：${chapter.title}`);
    }

    await router.push({
      name: 'BookRead',
      params: {
        chapterId: chapter.id,
        bookId: newBookItem.id,
        sourceId: newBookItem.sourceId,
        // 勿写 'false'：会被 chapterId(.*) 吞成 id/false
        isPrev: '',
      },
    });
    return true;
  }

  return { ...search, switchTargetBook: search.target, switchSource, getMatchedChapter };
}
