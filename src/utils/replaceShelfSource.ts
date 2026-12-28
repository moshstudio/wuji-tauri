import type { BookChapter, BookItem, BookItemInShelf, BookShelf, ComicItem, ComicItemInShelf, ComicShelf } from '@wuji-tauri/source-extension';
import type { CloudSyncOp } from '@wuji-tauri/sync';
import type { MediaId } from './shelfIdentity';
import { SyncTypes } from '@wuji-tauri/sync';
import { mediaKey, sameMedia, syncKey } from './shelfIdentity';

type Replacement
  = | { kind: 'book'; shelves: BookShelf[]; item: BookItem }
    | { kind: 'comic'; shelves: ComicShelf[]; item: ComicItem };

export function replaceShelfSource(change: Replacement, original: MediaId, chapter: BookChapter, now = Date.now()) {
  const { kind, item } = change;
  const ops: CloudSyncOp[] = [];
  if (sameMedia(original, item) || !item.chapters?.some(ch => ch.id === chapter.id))
    return ops;
  const found = change.kind === 'book'
    ? change.shelves.some(group => group.books.some(entry => sameMedia(entry.book, original)))
    : change.shelves.some(group => group.comics.some(entry => sameMedia(entry.comic, original)));
  if (!found)
    return ops;

  const type = kind === 'book' ? SyncTypes.BookShelf : SyncTypes.ComicShelf;
  const entityId = mediaKey(item);
  function replace<T extends BookItemInShelf | ComicItemInShelf>(
    parentId: string,
    entries: T[],
    get: (entry: T) => MediaId,
    update: (entry: T) => T,
  ) {
    const old = entries.find(entry => sameMedia(get(entry), original));
    const existing = entries.find(entry => sameMedia(get(entry), item));
    const base = old ?? existing;
    if (!base)
      return;

    // 在原位置替换，合并同组重复项。旧版收藏可能仍使用不含来源的同步键。
    const removed = new Set<string>();
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i];
      const work = get(entry);
      if (!sameMedia(work, original) && !sameMedia(work, item))
        continue;
      const key = syncKey(entry, work);
      if (key !== entityId)
        removed.add(key);
      if (entry !== base)
        entries.splice(i, 1);
    }
    for (const key of removed)
      ops.push({ type, op: 'removeItem', entityId: key, parentId, clientUpdatedAt: now });
    const next = {
      ...update(base),
      _sourceScoped: true,
      lastReadChapter: { ...chapter },
      lastReadTime: now,
    };
    entries[entries.indexOf(base)] = next;
    ops.push({
      type,
      op: 'upsertItem',
      parentId,
      entityId,
      clientUpdatedAt: now,
      payload: { ...next, [kind]: { ...item, chapters: undefined } },
    });
  }
  if (change.kind === 'book') {
    for (const group of change.shelves)
      replace(group.id, group.books, entry => entry.book, entry => ({ ...entry, book: change.item }));
  }
  else {
    for (const group of change.shelves)
      replace(group.id, group.comics, entry => entry.comic, entry => ({ ...entry, comic: change.item }));
  }
  return ops;
}
