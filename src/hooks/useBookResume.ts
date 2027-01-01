import type { BookItem } from '@wuji-tauri/source-extension';
import type { OfflineBook } from '@/utils/offlineBooks';
import { useRouter } from 'vue-router';
import { useBookChapterStore, useBookShelfStore, useSettingStore } from '@/store';
import { extractChapterNumber } from '@/utils/bookSourceAccess';
import { latestReadingRecord } from '@/utils/chapterDirectory';
import { offlineBooks, resumeChapter } from '@/utils/offlineBooks';

export function useBookResume() {
  const router = useRouter();
  const shelf = useBookShelfStore();
  const cache = useBookChapterStore();
  const settings = useSettingStore();

  async function cachedBook(sourceId: string, id: string, chapterId?: string) {
    const records = await cache.listCachedChapters().catch(() => []);
    const books = offlineBooks(records.filter(entry => entry.source_id === sourceId && entry.book_id === id), extractChapterNumber);
    return books.find(book => book.chapters.some(ch => ch.id === chapterId)) ?? books[0];
  }

  function readingRecord(item: BookItem) {
    return latestReadingRecord(item, [
      ...shelf.bookShelf.flatMap(group => group.books),
      ...(settings.showViewHistory ? shelf.bookHistory : []),
    ]);
  }

  function progress(item: BookItem, cached?: OfflineBook) {
    const last = readingRecord(item)?.lastReadChapter;
    if (!cached)
      return last;
    const legacy = settings.showViewHistory && settings.recordHistory ? cache.legacyPosition(cached.cacheId) : undefined;
    return resumeChapter(cached, last, legacy);
  }

  async function resumeCached(item: BookItem, cached?: OfflineBook, chapterId?: string) {
    const local = cached ?? await cachedBook(item.sourceId, item.id);
    if (!local)
      return false;
    await shelf.waitForReady();
    const id = chapterId || progress(item, local)?.id;
    if (!id)
      return false;
    await router.push({
      name: 'BookRead',
      params: { sourceId: item.sourceId, bookId: item.id, chapterId: id },
    });
    return true;
  }

  return { cachedBook, progress, readingRecord, resumeCached };
}
