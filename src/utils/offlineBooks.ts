import type { BookChapter, BookItem } from '@wuji-tauri/source-extension';

export interface CachedChapter {
  book_id: string;
  book_name: string;
  source_id: string;
  chapter_id: string;
  chapter_name: string;
  cache_book_id: string;
  cache_chapter_id: string;
  chapter_index?: number;
}

export interface OfflineBook extends BookItem {
  cacheId: string;
  chapters: BookChapter[];
  gaps: Set<string>;
}

export interface LegacyPosition {
  chapter: string;
  readingPage?: number;
  readingParagraph?: number;
  top?: number; // 旧版简易阅读器的像素偏移
}

// 书架和历史使用同一进度。旧版本的本机记录只在没有共用进度时读取一次。
export function resumeChapter(book: OfflineBook, progress?: BookChapter, legacy?: LegacyPosition) {
  if (progress)
    return progress;
  const saved = book.chapters.find(ch => ch.id === legacy?.chapter);
  if (saved && legacy)
    return { ...saved, readingPage: legacy.readingPage, readingParagraph: legacy.readingParagraph };
  return book.chapters[0];
}

export function restoreReadingPosition(chapter: BookChapter, progress?: BookChapter) {
  if (progress?.id !== chapter.id || progress === chapter)
    return;
  chapter.readingPage = progress.readingPage;
  chapter.readingParagraph = progress.readingParagraph;
  chapter.readingOffset = progress.readingOffset;
}

// 文件写入可能交错。先用原书目录顺序，旧缓存缺少目录时按章节序号排列。
export function offlineBooks(entries: CachedChapter[], numberOf: (title: string) => number | undefined) {
  const grouped = new Map<string, CachedChapter[]>();
  for (const entry of entries) {
    const group = grouped.get(entry.cache_book_id) || [];
    group.push(entry);
    grouped.set(entry.cache_book_id, group);
  }
  const result: OfflineBook[] = [];
  for (const [cacheId, group] of grouped) {
    const first = group[0];
    const indexed = group.every(item => item.chapter_index != null);
    const sorted = group.map(item => ({
      id: item.chapter_id,
      title: item.chapter_name,
      order: indexed ? item.chapter_index : numberOf(item.chapter_name),
    }));
    if (sorted.every(item => item.order != null))
      sorted.sort((a, b) => a.order! - b.order!);
    // 旧索引没有可靠序号时也不能推定两份缓存正文连续。
    const gaps = new Set<string>();
    for (let i = 1; i < sorted.length; i++) {
      const previous = sorted[i - 1].order;
      if (previous == null || sorted[i].order !== previous + 1)
        gaps.add(sorted[i].id);
    }
    result.push({
      id: first.book_id,
      sourceId: first.source_id,
      title: first.book_name,
      cacheId,
      gaps,
      chapters: sorted.map(({ id, title }) => ({ id, title })),
    });
  }
  return result;
}
