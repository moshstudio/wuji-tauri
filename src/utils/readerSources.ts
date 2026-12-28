import type { BookItem, ComicChapter, ComicItem } from '@wuji-tauri/source-extension';

export type ReaderItem = BookItem | ComicItem;
export type ReaderKind = 'book' | 'comic';

export function readerSearchTitle(title: string, kind: ReaderKind = 'book') {
  // 只移除明确的连载状态，保留季数、版本和副标题。
  if (kind === 'comic') {
    title = title.trim().replace(/[【[(（]\s*(?:连载中?|已?完结|已?完本|更新至\s*(?:第\s*)?\d+\s*[话話章回])\s*[】\])）]$/u, '');
  }
  return title.replace(/[\u200B\uFEFF]/g, '').trim().replace(/^《([^《》]+)》$/, '$1').trim();
}

function key(text: string) {
  return text.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

// 有些源把书名或字数填进作者栏。只清理换源用的元数据，不改原书和书架。
export function readerAuthor(item: ReaderItem, kind: ReaderKind = 'book') {
  if (typeof item.author !== 'string')
    return '';
  const name = item.author.trim()
    .replace(/^作者\s*[:：]\s*/, '')
    .replace(/\s+\d+(?:\.\d+)?\s*[万亿]?字$/, '')
    .trim();
  const author = key(readerSearchTitle(name, kind));
  if (!author || author === key(readerSearchTitle(item.title, kind)) || /^(?:未知(?:作者)?|佚名|暂无(?:作者)?|不详|匿名|unknown|null|undefined|-+)$/.test(author))
    return '';
  return name;
}

export function comicCandidates<T extends ReaderItem>(groups: { list: T[] } | { list: T[] }[], target: ReaderItem) {
  const title = key(readerSearchTitle(target.title, 'comic'));
  const author = key(readerAuthor(target, 'comic'));
  const preferred: T[] = [];
  const others: T[] = [];
  const seen = new Set<string>();
  if (!title)
    return [];
  for (const group of Array.isArray(groups) ? groups : [groups]) {
    for (const candidate of group?.list ?? []) {
      if (!candidate?.title || seen.has(candidate.id) || key(readerSearchTitle(candidate.title, 'comic')) !== title)
        continue;
      seen.add(candidate.id);
      // 漫画源可能分别填原作、画师或汉化组，作者只影响尝试顺序。
      if (author && key(readerAuthor(candidate, 'comic')) === author)
        preferred.push(candidate);
      else
        others.push(candidate);
    }
  }
  return [...preferred, ...others];
}

export async function loadComicCatalog(
  candidates: ComicItem[],
  detail: (item: ComicItem) => Promise<ComicItem | null>,
  current: () => boolean,
) {
  for (const candidate of candidates) {
    if (!current())
      return;
    try {
      const result = await detail(candidate);
      if (result?.chapters?.length)
        return result;
    }
    catch {
      // 部分源的同名结果指向失效条目，继续检查下一条。
    }
  }
}

export function findReaderItem<T extends ReaderItem>(
  groups: { list: T[] } | { list: T[] }[],
  target: ReaderItem,
  kind: ReaderKind,
) {
  if (kind === 'comic')
    return comicCandidates(groups, target)[0];
  const title = key(readerSearchTitle(target.title));
  if (!title)
    return;
  const author = key(readerAuthor(target));
  let fallback: T | undefined;
  for (const group of Array.isArray(groups) ? groups : [groups]) {
    for (const candidate of group?.list ?? []) {
      if (!candidate?.title || key(readerSearchTitle(candidate.title)) !== title)
        continue;
      const candidateAuthor = key(readerAuthor(candidate));
      if (candidateAuthor && (!author || author === candidateAuthor))
        return candidate;
      if (!candidateAuthor)
        fallback ??= candidate;
    }
  }
  return fallback;
}

const comicSpecial = /番外|特别篇|前篇|后篇|[话章回集][(【[]?[上中下][)】\]]?$|[(【[][上中下][)】\]]/;

function comicEpisode(title: string) {
  if (comicSpecial.test(title))
    return;
  const match = title.match(/^(?:第|#|ch\.?)?(\d+(?:\.\d+)?)(?:[话章回集]|$)/);
  if (match)
    return Number(match[1]);
}

export function matchComicChapter(chapters: ComicChapter[], current: ComicChapter, original?: ComicChapter[]) {
  // ID 仅在各自来源内部有效。先按标题，再按唯一话数定位，兼容倒序目录。
  const normalize = (chapter: ComicChapter) => key(chapter.title || '').replace(/話/g, '话');
  const title = normalize(current);
  const titles = chapters.map(normalize);
  const index = title ? titles.indexOf(title) : -1;
  if (index >= 0)
    return titles.lastIndexOf(title) === index ? { chapter: chapters[index], exact: true } : undefined;
  const number = comicEpisode(title);
  if (number != null) {
    const numbers = titles.map(comicEpisode);
    const hit = numbers.indexOf(number);
    if (hit >= 0)
      return numbers.lastIndexOf(number) === hit ? { chapter: chapters[hit], exact: true } : undefined;
  }
  const position = original?.findIndex(c => c.id === current.id) ?? -1;
  if (position < 0 || !chapters[position])
    return;
  const next = titles[position];
  if (comicSpecial.test(title) || comicSpecial.test(next) || (title && comicEpisode(next) != null))
    return;
  return { chapter: chapters[position], exact: false };
}

// 阅读器优先读取收藏或历史。只刷新同一来源的目标目录，并保留其他话的页码。
export function refreshComicCatalog(saved: ComicItem | undefined, fresh: ComicItem) {
  if (!saved || saved === fresh || saved.id !== fresh.id || saved.sourceId !== fresh.sourceId || !fresh.chapters?.length)
    return;
  const pages = new Map(saved.chapters?.map(chapter => [chapter.id, chapter.readingPage]));
  saved.chapters = fresh.chapters.map((chapter) => {
    const page = pages.get(chapter.id);
    return page != null && chapter.readingPage == null ? { ...chapter, readingPage: page } : chapter;
  });
}
