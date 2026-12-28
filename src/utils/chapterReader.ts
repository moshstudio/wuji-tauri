import type { BookChapter, BookItem, BookSource } from '@wuji-tauri/source-extension';
import { createSharedTask } from './sharedTask';

interface ChapterReaderOptions {
  getCached: (book: BookItem, chapter: BookChapter) => Promise<string | undefined>;
  fetchChapter: (source: BookSource, book: BookItem, chapter: BookChapter) => Promise<string | null>;
  save: (book: BookItem, chapter: BookChapter, content: string, force: boolean) => Promise<void>;
  prefetchCount: () => number;
}

export function createChapterReader(options: ChapterReaderOptions) {
  const reads = createSharedTask<string, string | null>();
  let generation = 0;

  function stopChapterPrefetch() {
    generation++;
  }

  async function cacheBookChapters(source: BookSource, book: BookItem, chapter: BookChapter) {
    const ticket = ++generation;
    const chapters = book.chapters;
    if (!chapters?.length)
      return;
    const index = chapters.findIndex(item => item.id === chapter.id);
    if (index < 0)
      return;
    for (let i = index + 1; i < chapters.length && i <= index + options.prefetchCount(); i++) {
      if (ticket !== generation)
        return;
      await bookRead(source, book, chapters[i], { cacheMoreChapters: false });
    }
  }

  async function bookRead(
    source: BookSource,
    book: BookItem,
    chapter: BookChapter,
    { cacheMoreChapters = true, refresh = false }: { cacheMoreChapters?: boolean; refresh?: boolean } = {},
  ): Promise<string | null> {
    const ticket = cacheMoreChapters ? ++generation : generation;
    const key = JSON.stringify([source.item.id, book.sourceId, book.id, chapter.id]);
    const content = await reads.run(key, async (current) => {
      if (!refresh) {
        const cached = await options.getCached(book, chapter);
        if (cached)
          return cached;
      }

      const result = await options.fetchChapter(source, book, chapter);
      if (result && current())
        await options.save(book, chapter, result, refresh);
      return result;
    }, refresh);

    // 前台阅读和预读/下载共享正文请求，只有最新的阅读操作可以发起后续预读。
    if (content && cacheMoreChapters && ticket === generation)
      void cacheBookChapters(source, book, chapter).catch(() => {});
    return content;
  }

  return { bookRead, cacheBookChapters, stopChapterPrefetch };
}
