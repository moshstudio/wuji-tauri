import type { BookItemInShelf, BookShelf, ComicItemInShelf, ComicShelf, PhotoItem, PhotoShelf, SubscribeSource, VideoItemInShelf, VideoShelf } from '@wuji-tauri/source-extension';
import type { CloudSyncOp } from '@wuji-tauri/sync';
import { SyncTypes } from '@wuji-tauri/sync';
import { mediaKey, syncKey } from './shelfIdentity';

export type Shelf = BookShelf | ComicShelf | PhotoShelf | VideoShelf;
export type Entry = BookItemInShelf | ComicItemInShelf | PhotoItem | VideoItemInShelf;
export const shelfTypes = { book: SyncTypes.BookShelf, comic: SyncTypes.ComicShelf, photo: SyncTypes.PhotoShelf, video: SyncTypes.VideoShelf };
export type ShelfKind = keyof typeof shelfTypes;
export type Layout = 'list' | 'grid' | 'large' | 'waterfall';

export interface ShelfSource {
  name: string;
  issue?: 'disabled' | 'missing';
}

// 运行时只保留已启用的源。按收藏类型索引完整订阅，避免同 ID 的其他类型掩盖缺失状态。
export function createShelfSourceLookup(kind: ShelfKind | 'song', subscriptions: SubscribeSource[], loaded: boolean) {
  const byId = new Map<string, ShelfSource>();
  for (const group of subscriptions) {
    for (const item of group.detail?.urls ?? []) {
      if (item.type?.toLowerCase() !== kind)
        continue;
      const disabled = group.disable || item.disable;
      if (disabled && byId.has(item.id))
        continue;
      byId.set(item.id, { name: item.name, issue: disabled ? 'disabled' : undefined });
    }
  }
  const unknown: ShelfSource = { name: '', issue: loaded ? 'missing' : undefined };
  return (id: string) => byId.get(id) ?? unknown;
}

export function entries(shelf: Shelf): Entry[] {
  if ('books' in shelf)
    return shelf.books;
  if ('comics' in shelf)
    return shelf.comics;
  if ('videos' in shelf)
    return shelf.videos;
  return shelf.photos;
}

export function media(entry: Entry) {
  if ('book' in entry)
    return entry.book;
  if ('comic' in entry)
    return entry.comic;
  if ('video' in entry)
    return entry.video;
  return entry;
}

export function collectEntries(shelves: Shelf[]) {
  const unique = new Map<string, Entry>();
  for (const shelf of shelves) {
    for (const entry of entries(shelf)) {
      const key = mediaKey(media(entry));
      const previous = unique.get(key);
      if (!previous || lastTime(entry) > lastTime(previous))
        unique.set(key, entry);
    }
  }
  return [...unique.values()];
}

function lastTime(entry: Entry) {
  return ('lastReadTime' in entry && entry.lastReadTime) || entry.createTime || 0;
}

export function describeEntry(entry: Entry, source: ShelfSource = { name: '' }) {
  const item = media(entry);
  let subtitle = 'author' in item ? item.author || '' : '';
  let progress = '';
  let latest = '';
  let badge = '';
  let remaining: number | undefined;
  let percent = 0;
  let started = false;
  let finished = false;
  let updated = 0;
  if ('book' in entry || 'comic' in entry) {
    const work = 'book' in entry ? entry.book : entry.comic;
    const chapters = work.chapters;
    const last = entry.lastReadChapter;
    const unit = 'book' in entry ? '章' : '话';
    started = !!last;
    progress = last ? `读至 ${last.title}` : '未开始阅读';
    if ('comic' in entry && last?.readingPage != null)
      progress += ` · 第 ${last.readingPage + 1} 张`;
    const index = last ? chapters?.findIndex(c => c.id === last.id) : undefined;
    if (chapters?.length && index !== undefined) {
      if (index >= 0) {
        remaining = chapters.length - index - 1;
        percent = (index + 1) / chapters.length * 100;
        badge = remaining ? `${remaining + unit}未读` : '已追平';
      }
      else {
        badge = '需定位章节';
      }
    }
    latest = chapters?.[chapters.length - 1]?.title || (typeof work.latestChapter === 'string' ? work.latestChapter : work.latestChapter?.title) || '';
    subtitle = [work.author, work.status].filter(Boolean).join(' · ');
    updated = Date.parse(work.latestUpdate || '') || 0;
  }
  else if ('video' in entry) {
    const v = entry.video;
    const episodes = (v.resources?.find(r => r.id === v.lastWatchResourceId) || (!v.lastWatchResourceId ? v.resources?.[0] : undefined))?.episodes;
    const index = episodes?.findIndex(ep => ep.id === v.lastWatchEpisodeId) ?? -1;
    started = !!v.lastWatchEpisodeId;
    const title = episodes?.[index]?.title || entry.lastWatchTitle;
    const time = Math.floor(entry.lastWatchPosition ?? episodes?.[index]?.lastWatchPosition ?? 0);
    const stamp = time > 0 ? ` · ${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}` : '';
    progress = started ? (title ? `看到 ${title}` : '继续观看') + stamp : '未观看';
    if (episodes?.length && index >= 0) {
      remaining = episodes.length - index - 1;
      finished = remaining === 0 && !!entry.lastEpisodeEnded;
      const fraction = entry.lastEpisodeEnded
        ? 1
        : entry.lastWatchDuration ? Math.min(1, time / entry.lastWatchDuration) : 0;
      percent = (index + fraction) / episodes.length * 100;
      if (finished)
        badge = '已看完';
    }
    latest = episodes?.[episodes.length - 1]?.title || v.status || '';
    updated = Date.parse(v.latestUpdate || '') || 0;
    subtitle = [v.releaseDate, Array.isArray(v.tags) ? v.tags.join(' / ') : v.tags].filter(Boolean).join(' · ');
  }
  else if (entry.photoCount || (entry.noDetail && entry.cover)) {
    badge = `${entry.photoCount || (Array.isArray(entry.cover) ? entry.cover.length : 1)} 张`;
  }
  return {
    entry,
    key: mediaKey(item),
    title: item.title || ('cover' in entry ? '未命名图集' : '未命名作品'),
    sourceId: item.sourceId,
    source,
    cover: Array.isArray(item.cover) ? item.cover[0] : item.cover,
    headers: item.coverHeaders,
    progress,
    latest,
    subtitle,
    badge,
    started,
    finished,
    remaining,
    percent,
    updated,
    recent: started && 'lastReadTime' in entry ? entry.lastReadTime || 0 : 0,
    added: entry.createTime || 0,
  };
}
export type ShelfRow = ReturnType<typeof describeEntry>;

export function filterRows(rows: ShelfRow[], query: string, source: string, state: string, sort: string) {
  const q = query.trim().toLowerCase();
  return rows.filter(r =>
    (!source || source === r.sourceId)
    && (!q || [r.title, r.subtitle, r.source.name].some(s => s.toLowerCase().includes(q)))
    && (!state || (state === 'new' && !r.started) || (state === 'more' && !!r.remaining)
      || (state === 'caught' && r.remaining === 0) || (state === 'started' && r.started && !r.finished)
      || (state === 'finished' && r.finished)
      || state === r.source.issue))
    .sort((a, b) => {
      if (sort === 'name')
        return a.title.localeCompare(b.title, 'zh-CN');
      if (sort === 'unread')
        return (b.remaining ?? -1) - (a.remaining ?? -1) || b.recent - a.recent;
      if (sort === 'added')
        return b.added - a.added;
      if (sort === 'updated')
        return b.updated - a.updated || b.recent - a.recent;
      return b.recent - a.recent || b.added - a.added;
    });
}

function slimEntry(entry: Entry) {
  if ('book' in entry)
    return { ...entry, book: { ...entry.book, chapters: undefined } };
  if ('comic' in entry)
    return { ...entry, comic: { ...entry.comic, chapters: undefined } };
  if ('video' in entry)
    return { ...entry, video: { ...entry.video, resources: undefined } };
  return { ...entry };
}

// 仅修改指定的收藏夹。目标已存在时保留两边的副本，避免较新的进度丢失。
export function changeEntries(kind: ShelfKind, from: Shelf, selected: ReadonlySet<string>, target?: Shelf) {
  const type = shelfTypes[kind];
  const ops: CloudSyncOp[] = [];
  const items = entries(from);
  const existing = new Set(target ? entries(target).map(e => mediaKey(media(e))) : []);
  const clientUpdatedAt = Date.now();
  let changed = 0;
  const retained = items.filter((entry) => {
    const item = media(entry);
    const key = mediaKey(item);
    if (!selected.has(key) || existing.has(key))
      return true;
    if (target) {
      const moved = { ...entry, _sourceScoped: true };
      entries(target).push(moved);
      existing.add(key);
      ops.push({ type, op: 'upsertItem', entityId: key, parentId: target.id, payload: slimEntry(moved), clientUpdatedAt });
    }
    ops.push({ type, op: 'removeItem', entityId: syncKey(entry, item), parentId: from.id, clientUpdatedAt });
    changed++;
    return false;
  });
  if (changed)
    items.splice(0, items.length, ...retained);
  return { changed, ops };
}

// 增量同步省略目录与播放线路，保留同一来源、同一作品在本机已有的详情。
export function restoreShelfDetails(incoming: Shelf[], current: Shelf[]) {
  const local = new Map(collectEntries(current).map(entry => [mediaKey(media(entry)), entry]));
  for (const group of incoming) {
    for (const entry of entries(group)) {
      const match = local.get(mediaKey(media(entry)));
      if (!match)
        continue;
      if ('book' in entry && 'book' in match)
        entry.book.chapters ??= match.book.chapters;
      if ('comic' in entry && 'comic' in match)
        entry.comic.chapters ??= match.comic.chapters;
      if ('video' in entry && 'video' in match)
        entry.video.resources ??= match.video.resources;
    }
  }
}
