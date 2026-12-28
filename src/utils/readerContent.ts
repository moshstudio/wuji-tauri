import type { BookChapter } from '@wuji-tauri/source-extension';
import type { LineData, ReaderOptions, ReaderResult } from './reader/types';

// 阅读、翻页和朗读共用段落切分，保留英文单词和数字之间的空格。
export function buildParagraphs(title: string | undefined, content: string, separator = /[\r\n]+/): string[] {
  if (!content)
    return [];
  const paragraphs = content.split(separator).map(line => line.trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (title) {
    const key = title.replace(/\s+/g, '');
    let start = 0;
    while (start < paragraphs.length && paragraphs[start].replace(/\s+/g, '') === key)
      start++;
    paragraphs.splice(0, start, title);
  }
  return paragraphs;
}

export function firstVisibleParagraph(count: number, bottom: (index: number) => number, top: number) {
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (bottom(mid) <= top)
      lo = mid + 1;
    else
      hi = mid;
  }
  return Math.min(lo, count - 1);
}

// 字号或窗口改变后，页码会变。找页首不晚于原位置的最后一页。
export function readerPageForPosition(pages: ReaderResult, position: Pick<BookChapter, 'readingPage' | 'readingParagraph' | 'readingOffset'>) {
  const { readingPage = 0, readingParagraph, readingOffset = 0 } = position;
  if (!pages.length)
    return 0;
  if (readingParagraph === undefined || !Number.isInteger(readingParagraph) || readingParagraph < 0)
    return Number.isInteger(readingPage) ? Math.max(0, Math.min(readingPage, pages.length - 1)) : 0;

  let lo = 0;
  let hi = pages.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const first = pages[mid][0];
    if (first.pIndex < readingParagraph || (first.pIndex === readingParagraph && first.textIndex <= readingOffset))
      lo = mid + 1;
    else
      hi = mid;
  }
  return Math.max(0, lo - 1);
}

export function readerShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing)
    return false;
  if (event.target instanceof Element && event.target.closest('input, textarea, select, button, [contenteditable=true], [role=slider]'))
    return false;
  return !document.querySelector('.van-overlay:not([style*="display: none"])');
}

export function chapterSelector(id: string) {
  return `[data-chapter-id="${CSS.escape(id)}"]`;
}

// 逐行装页，页首段落不加段间距。即使可用高度不足一行，也要能向前推进。
export function paginateLines(lines: LineData[], options: Required<Pick<ReaderOptions, 'height' | 'fontSize' | 'lineHeight' | 'titleSize' | 'titleHeight' | 'titleGap' | 'pGap'>>) {
  const pages: ReaderResult = [];
  let page: LineData[] = [];
  let used = 0;
  for (const [index, line] of lines.entries()) {
    const height = line.isTitle
      ? options.titleSize * options.titleHeight + (lines[index + 1]?.isTitle ? 0 : options.titleGap)
      : options.fontSize * options.lineHeight;
    const gap = line.pFirst ? options.pGap : 0;
    if (page.length && used + gap + height > options.height) {
      pages.push(page);
      page = [];
      used = 0;
    }
    used += height + (page.length ? gap : 0);
    page.push(line);
  }
  if (page.length)
    pages.push(page);
  return pages;
}

interface ParagraphPages {
  lines: LineData[];
  ranges: { pageIndex: number; charStart: number; charEnd: number }[];
}

// 朗读词边界事件只查当前段落，不再反复展平整个章节并拼接字符。
export function indexParagraphPages(pages: ReaderResult) {
  const index = new Map<number, ParagraphPages>();
  pages.forEach((page, pageIndex) => {
    for (const line of page) {
      let entry = index.get(line.pIndex);
      if (!entry) {
        entry = { lines: [], ranges: [] };
        index.set(line.pIndex, entry);
      }
      entry.lines.push(line);
      const previous = entry.ranges[entry.ranges.length - 1];
      if (previous?.pageIndex === pageIndex) {
        previous.charEnd += line.text.length;
      }
      else {
        const charStart = previous?.charEnd ?? 0;
        entry.ranges.push({ pageIndex, charStart, charEnd: charStart + line.text.length });
      }
    }
  });
  return index;
}
