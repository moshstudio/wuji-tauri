import type { BookChapter } from '@wuji-tauri/source-extension';
import type { MediaId } from './shelfIdentity';
import { sameMedia } from './shelfIdentity';

type ReadingRecord = ({ book: MediaId } | { comic: MediaId }) & {
  lastReadChapter?: BookChapter;
  lastReadTime?: number;
};

export function latestReading(work: MediaId, records: ReadingRecord[]) {
  return latestReadingRecord(work, records)?.lastReadChapter;
}

export function latestReadingRecord(work: MediaId, records: ReadingRecord[]) {
  let latest: ReadingRecord | undefined;
  for (const entry of records) {
    if (!entry.lastReadChapter || !sameMedia('book' in entry ? entry.book : entry.comic, work))
      continue;
    if (!latest || (entry.lastReadTime ?? 0) > (latest.lastReadTime ?? 0))
      latest = entry;
  }
  return latest;
}

export const chapterPageSize = 200;

export function chapterPages(chapters: BookChapter[], query: string, descending: boolean) {
  const keyword = query.trim().toLowerCase();
  const matches = keyword ? chapters.filter(c => c.title?.toLowerCase().includes(keyword)) : chapters;
  const ordered = descending ? [...matches].reverse() : matches;
  const pages = [];
  for (let start = 0; start < ordered.length; start += chapterPageSize) {
    const end = Math.min(start + chapterPageSize, ordered.length);
    const first = descending ? ordered.length - start : start + 1;
    const last = descending ? ordered.length - end + 1 : end;
    pages.push({
      label: first === last ? String(first) : `${first}–${last}`,
      items: ordered.slice(start, end),
    });
  }
  return { pages, count: ordered.length };
}
