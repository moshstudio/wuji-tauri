import type {
  BookChapter,
  BookItem,
  BookShelf,
} from '@wuji-tauri/source-extension';
import type { BookHistory } from '@/types/book';

import { defaultShelfMeta } from '@wuji-tauri/sync';
import _ from 'lodash';
import { nanoid } from 'nanoid';
import { defineStore } from 'pinia';

import { showToast } from 'vant';
import { SyncTypes } from '@/types/sync';
import { syncHistoryDiff } from '@/utils/historySync';
import { mediaKey, sameMedia, syncKey } from '@/utils/shelfIdentity';
import { useAccountData } from './accountData';
import { useBookChapterStore } from './bookChaptersStore';
import { enqueueOp } from './cloudSyncOps';
import { useSettingStore } from './settingStore';
import { createKVStore } from './utils';

function stripBookForSync(book: BookItem) {
  return _.cloneDeep({ ...book, chapters: undefined });
}

export const useBookShelfStore = defineStore('bookShelfStore', () => {
  const kvStorage = createKVStore('bookShelfStore');
  const storage = kvStorage.storage;

  const historyKVStorage = createKVStore('bookHistoryStore');
  const historyStorage = historyKVStorage.storage;

  // 监听到 book 和 lastReadChapter 的字段即可。目录整表替换，翻页进度由
  // updateBookReadInfo 写入 lastReadChapter，无需为每一章创建监听。
  const bookShelf = useAccountData<BookShelf[]>(
    SyncTypes.BookShelf,
    'bookShelf',
    [{ ...defaultShelfMeta('books'), books: [] }],
    storage,
    1000,
    5,
  );

  // 阅读历史
  const bookHistory = useAccountData<Array<BookHistory>>(
    SyncTypes.BookHistory,
    'bookHistory',
    [],
    historyStorage,
    1000,
    3,
  );

  const createBookShelf = (name: string) => {
    if (bookShelf.value.some(item => item.name === name)) {
      // 书架已存在
    }
    else {
      const id = nanoid();
      const createTime = Date.now();
      bookShelf.value.push({
        id,
        name,
        books: [],
        createTime,
      });
      enqueueOp({
        type: SyncTypes.BookShelf,
        op: 'upsertShelf',
        entityId: id,
        payload: { id, name, createTime },
        clientUpdatedAt: createTime,
      });
    }
  };

  const isBookInHistory = (book: BookItem | string): boolean =>
    bookHistory.value.some(item => typeof book === 'string'
      ? item.book.id === book
      : sameMedia(item.book, book));

  const isBookInShelf = (book: BookItem, shelfId?: string) =>
    bookShelf.value.some(shelf => (!shelfId || shelf.id === shelfId)
      && shelf.books.some(entry => sameMedia(entry.book, book)));

  const removeBookShelf = (shelfId: string) => {
    if (bookShelf.value.length === 1) {
      showToast('至少需要保留一个书架');
      return false;
    }
    const find = bookShelf.value.find(item => item.id === shelfId);
    bookShelf.value = bookShelf.value.filter(item => item.id !== shelfId);
    if (find) {
      const bookChapterStore = useBookChapterStore();
      find.books.forEach((book) => {
        if (!isBookInShelf(book.book)) {
          // 确保不在其他书架中也存在
          bookChapterStore.removeBookCache(book.book);
        }
      });
    }
    enqueueOp({
      type: SyncTypes.BookShelf,
      op: 'removeShelf',
      entityId: shelfId,
      clientUpdatedAt: Date.now(),
    });
  };

  const updateBookHistoryInfo = (bookItem: BookItem, chapter?: BookChapter) => {
    if (!useSettingStore().recordHistory)
      return;
    const previous = bookHistory.value.slice();
    const clonedChapter = chapter ? _.cloneDeep(chapter) : undefined;
    const book = bookHistory.value.find(item => sameMedia(item.book, bookItem));
    if (book) {
      book.lastReadTime = Date.now();
      if (!clonedChapter) {
        book.lastReadChapter = undefined;
      }
      else {
        book.lastReadChapter = clonedChapter;
      }
      bookHistory.value = [...bookHistory.value].sort(
        (a, b) => b.lastReadTime - a.lastReadTime,
      );
    }
    else {
      bookHistory.value = [
        {
          book: bookItem,
          _sourceScoped: true,
          lastReadChapter: chapter,
          lastReadTime: Date.now(),
        },
        ...bookHistory.value,
      ]
        .sort((a, b) => b.lastReadTime - a.lastReadTime)
        .slice(0, 50);
    }
    syncHistoryDiff(
      SyncTypes.BookHistory,
      previous,
      bookHistory.value,
      bookItem,
    );
  };

  const updateBookReadInfo = (bookItem: BookItem, chapter: BookChapter) => {
    if (!bookShelf.value)
      return;
    const clonedChapter = _.cloneDeep(chapter);
    const now = Date.now();
    for (const shelf of bookShelf.value) {
      for (const book of shelf.books) {
        if (sameMedia(book.book, bookItem)) {
          book.lastReadChapter = clonedChapter;
          book.lastReadTime = now;
          enqueueOp({
            type: SyncTypes.BookShelf,
            op: 'updateProgress',
            entityId: syncKey(book, bookItem),
            parentId: shelf.id,
            payload: {
              _sourceScoped: book._sourceScoped,
              book: stripBookForSync(book.book),
              lastReadChapter: clonedChapter,
              lastReadTime: now,
              createTime: book.createTime,
            },
            clientUpdatedAt: now,
          });
        }
      }
    }
    updateBookHistoryInfo(bookItem, clonedChapter);
  };

  const clearBookHistory = (id?: string, sourceId?: string) => {
    const previous = bookHistory.value.slice();
    bookHistory.value = id ? previous.filter(item => item.book.id !== id || (sourceId != null && item.book.sourceId !== sourceId)) : [];
    syncHistoryDiff(SyncTypes.BookHistory, previous, bookHistory.value);
  };

  const addToBookShelf = (book: BookItem, shelfId?: string) => {
    const targetId = shelfId || bookShelf.value[0]?.id;
    if (!targetId)
      return;
    const shelf = bookShelf.value.find(item => item.id === targetId);
    if (shelf) {
      if (!shelf.books.find(b => sameMedia(b.book, book))) {
        const createTime = Date.now();
        shelf.books.push({
          book,
          _sourceScoped: true,
          createTime,
        });
        enqueueOp({
          type: SyncTypes.BookShelf,
          op: 'upsertItem',
          entityId: mediaKey(book),
          parentId: targetId,
          payload: {
            book: stripBookForSync(book),
            _sourceScoped: true,
            createTime,
          },
          clientUpdatedAt: createTime,
        });
      }
    }
  };

  const deleteBookFromShelf = (bookItem: BookItem, shelfId: string) => {
    const shelf = bookShelf.value.find(item => item.id === shelfId);
    if (!shelf)
      return;
    const [removed] = _.remove(shelf.books, item => sameMedia(item.book, bookItem));
    if (!removed)
      return;
    enqueueOp({
      type: SyncTypes.BookShelf,
      op: 'removeItem',
      entityId: syncKey(removed, bookItem),
      parentId: shelfId,
      clientUpdatedAt: Date.now(),
    });
  };

  const syncData = () => {
    return _.cloneDeep(bookShelf.value.map(shelf => ({
      ...shelf,
      books: shelf.books.map(entry => ({
        ...entry,
        book: { ...entry.book, chapters: undefined },
      })),
    })));
  };

  const loadSyncData = async (data: BookShelf[]) => {
    bookShelf.value = data;
  };

  const loadHistorySync = (data: Array<BookHistory>) => {
    bookHistory.value = Array.isArray(data) ? data : [];
  };

  const clear = async () => {
    bookShelf.value = [{ ...defaultShelfMeta('books'), books: [] }];
    clearBookHistory();
  };

  /** 等待书架与阅读历史 KV hydrate 完成，避免冷启动时 getBookItem 拿不到书 */
  const waitForReady = async (timeoutMs = 8000): Promise<boolean> => {
    if (storage.loaded && historyStorage.loaded) {
      return true;
    }
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (storage.loaded && historyStorage.loaded) {
        return true;
      }
      await new Promise(r => setTimeout(r, 50));
    }
    return storage.loaded && historyStorage.loaded;
  };

  return {
    storage,
    bookShelf,
    bookHistory,
    createBookShelf,
    removeBookShelf,
    isBookInShelf,
    isBookInHistory,
    addToBookShelf,
    removeBookFromShelf: deleteBookFromShelf,
    updateBookReadInfo,
    updateBookHistoryInfo,
    clearBookHistory,
    deleteBookFromShelf,
    syncData,
    loadSyncData,
    loadHistorySync,
    clear,
    waitForReady,
  };
});
