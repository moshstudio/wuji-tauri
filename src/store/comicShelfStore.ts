import type {
  ComicChapter,
  ComicItem,
  ComicShelf,
} from '@wuji-tauri/source-extension';
import type { ComicHistory } from '@/types/comic';

import { defaultShelfMeta } from '@wuji-tauri/sync';

import _ from 'lodash';
import { nanoid } from 'nanoid';
import { defineStore } from 'pinia';

import { showToast } from 'vant';

import { SyncTypes } from '@/types/sync';
import { syncHistoryDiff } from '@/utils/historySync';
import { mediaKey, sameMedia, syncKey } from '@/utils/shelfIdentity';
import { useAccountData } from './accountData';
import { enqueueOp } from './cloudSyncOps';
import { useSettingStore } from './settingStore';
import { createKVStore } from './utils';

function stripComicForSync(comic: ComicItem) {
  return _.cloneDeep({ ...comic, chapters: undefined });
}

export const useComicShelfStore = defineStore('comicShelfStore', () => {
  const kvStorage = createKVStore('comicShelfStore');
  const storage = kvStorage.storage;

  const historyKVStorage = createKVStore('comicHistoryStore');
  const historyStorage = historyKVStorage.storage;

  // 监听到 comic 和 lastReadChapter 的字段，保留目录替换和阅读进度，跳过逐章遍历。
  const comicShelf = useAccountData<ComicShelf[]>(
    SyncTypes.ComicShelf,
    'comicShelf',
    [{ ...defaultShelfMeta('comics'), comics: [] }],
    storage,
    500,
    5,
  );

  // 历史记录少了书架和 comics 数组两层。
  const comicHistory = useAccountData<Array<ComicHistory>>(
    SyncTypes.ComicHistory,
    'comicHistory',
    [],
    historyStorage,
    1000,
    3,
  );

  const createComicShelf = (name: string) => {
    if (comicShelf.value.some(item => item.name === name)) {
      // 书架已存在
    }
    else {
      const id = nanoid();
      const createTime = Date.now();
      comicShelf.value.push({
        id,
        name,
        comics: [],
        createTime,
      });
      enqueueOp({
        type: SyncTypes.ComicShelf,
        op: 'upsertShelf',
        entityId: id,
        payload: { id, name, createTime },
        clientUpdatedAt: createTime,
      });
    }
  };
  const removeComicShelf = (shelfId: string) => {
    if (comicShelf.value.length === 1) {
      showToast('至少需要保留一个收藏夹');
      return false;
    }
    _.remove(comicShelf.value, item => item.id === shelfId);
    enqueueOp({
      type: SyncTypes.ComicShelf,
      op: 'removeShelf',
      entityId: shelfId,
      clientUpdatedAt: Date.now(),
    });
    return true;
  };
  const isComicInShelf = (comic: ComicItem, shelfId?: string) =>
    comicShelf.value.some(shelf => (!shelfId || shelf.id === shelfId)
      && shelf.comics.some(entry => sameMedia(entry.comic, comic)));

  function findSavedComic(sourceId: string, id: string) {
    const work = { sourceId, id };
    return comicShelf.value.flatMap(group => group.comics).find(entry => sameMedia(entry.comic, work))
      ?? comicHistory.value.find(entry => sameMedia(entry.comic, work));
  }

  const isComicInHistory = (comic: ComicItem | string): boolean =>
    comicHistory.value.some(item => typeof comic === 'string'
      ? item.comic.id === comic
      : sameMedia(item.comic, comic));

  const addToComicSelf = (comicItem: ComicItem, shelfId?: string): boolean => {
    if (!comicShelf.value.length) {
      showToast('书架为空，请先创建书架');
      return false;
    }
    const shelf = shelfId
      ? comicShelf.value.find(item => item.id === shelfId)
      : comicShelf.value[0];
    if (!shelf) {
      showToast('书架不存在');
      return false;
    }
    if (shelf.comics.find(item => sameMedia(item.comic, comicItem))) {
      showToast('书架中已存在此书');
      return false;
    }
    const createTime = Date.now();
    shelf.comics.push({
      _sourceScoped: true,
      comic: _.cloneDeep(comicItem),
      createTime,
    });
    showToast(`已添加到 ${shelf.name}`);
    enqueueOp({
      type: SyncTypes.ComicShelf,
      op: 'upsertItem',
      entityId: mediaKey(comicItem),
      parentId: shelf.id,
      payload: {
        _sourceScoped: true,
        comic: stripComicForSync(comicItem),
        createTime,
      },
      clientUpdatedAt: createTime,
    });
    return true;
  };
  const removeComicFromShelf = (comicItem: ComicItem, shelfId?: string) => {
    if (!comicShelf.value.length) {
      showToast('书架为空');
      return;
    }
    if (!shelfId)
      shelfId = comicShelf.value[0].id;
    const shelf = comicShelf.value.find(item => item.id === shelfId);
    if (!shelf) {
      showToast('书架不存在');
      return;
    }
    const [removed] = _.remove(shelf.comics, item => sameMedia(item.comic, comicItem));
    if (!removed)
      return;
    enqueueOp({
      type: SyncTypes.ComicShelf,
      op: 'removeItem',
      entityId: syncKey(removed, comicItem),
      parentId: shelfId,
      clientUpdatedAt: Date.now(),
    });
  };
  const updateComicHistoryInfo = (
    comicItem: ComicItem,
    chapter?: ComicChapter,
  ) => {
    if (!useSettingStore().recordHistory)
      return;
    const previous = comicHistory.value.slice();
    const comic = comicHistory.value.find(
      item => sameMedia(item.comic, comicItem),
    );
    if (comic) {
      comic.lastReadTime = Date.now();
      if (!chapter) {
        comic.lastReadChapter = undefined;
      }
      else if (!comic.comic.chapters?.length || comic.comic.chapters.some(item => item.id === chapter.id)) {
        comic.lastReadChapter = chapter;
      }
      comicHistory.value = [...comicHistory.value].sort(
        (a, b) => b.lastReadTime - a.lastReadTime,
      );
    }
    else {
      comicHistory.value = [
        {
          comic: comicItem,
          _sourceScoped: true,
          lastReadChapter: chapter,
          lastReadTime: Date.now(),
        },
        ...comicHistory.value,
      ]
        .sort((a, b) => b.lastReadTime - a.lastReadTime)
        .slice(0, 10);
    }
    syncHistoryDiff(
      SyncTypes.ComicHistory,
      previous,
      comicHistory.value,
      comicItem,
    );
  };

  const updateComicReadInfo = (comicItem: ComicItem, chapter: ComicChapter) => {
    if (!comicShelf.value)
      return;
    const now = Date.now();
    for (const shelf of comicShelf.value) {
      for (const comic of shelf.comics) {
        if (sameMedia(comic.comic, comicItem)) {
          if (!comic.comic.chapters?.length || comic.comic.chapters.some(item => item.id === chapter.id)) {
            comic.lastReadChapter = chapter;
            comic.lastReadTime = now;
            enqueueOp({
              type: SyncTypes.ComicShelf,
              op: 'updateProgress',
              entityId: syncKey(comic, comicItem),
              parentId: shelf.id,
              payload: {
                _sourceScoped: comic._sourceScoped,
                comic: stripComicForSync(comic.comic),
                lastReadChapter: chapter,
                lastReadTime: now,
                createTime: comic.createTime,
              },
              clientUpdatedAt: now,
            });
          }
        }
      }
    }
    updateComicHistoryInfo(comicItem, chapter);
  };

  const clearComicHistory = (id?: string, sourceId?: string) => {
    const previous = comicHistory.value.slice();
    comicHistory.value = id ? previous.filter(item => item.comic.id !== id || (sourceId != null && item.comic.sourceId !== sourceId)) : [];
    syncHistoryDiff(SyncTypes.ComicHistory, previous, comicHistory.value);
  };

  const deleteComicFromShelf = (comicItem: ComicItem, shelfId: string) => {
    const shelf = comicShelf.value.find(item => item.id === shelfId);
    if (!shelf)
      return;
    const [removed] = _.remove(shelf.comics, item => sameMedia(item.comic, comicItem));
    if (!removed)
      return;
    enqueueOp({
      type: SyncTypes.ComicShelf,
      op: 'removeItem',
      entityId: syncKey(removed, comicItem),
      parentId: shelfId,
      clientUpdatedAt: Date.now(),
    });
  };
  const syncData = () => {
    return _.cloneDeep(comicShelf.value.map(shelf => ({
      ...shelf,
      comics: shelf.comics.map(entry => ({
        ...entry,
        comic: { ...entry.comic, chapters: undefined },
      })),
    })));
  };

  const loadSyncData = async (data: ComicShelf[]) => {
    comicShelf.value = data;
  };

  const loadHistorySync = (data: ComicHistory[]) => {
    comicHistory.value = Array.isArray(data) ? data : [];
  };

  const waitForReady = async (timeoutMs = 8000): Promise<boolean> => {
    if (storage.loaded && historyStorage.loaded)
      return true;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (storage.loaded && historyStorage.loaded)
        return true;
      await new Promise(r => setTimeout(r, 50));
    }
    return storage.loaded && historyStorage.loaded;
  };
  const clear = async () => {
    comicShelf.value = [{ ...defaultShelfMeta('comics'), comics: [] }];
    clearComicHistory();
  };

  return {
    storage,
    comicShelf,
    comicHistory,
    createComicShelf,
    removeComicShelf,
    isComicInShelf,
    findSavedComic,
    isComicInHistory,
    addToComicSelf,
    removeComicFromShelf,
    updateComicReadInfo,
    updateComicHistoryInfo,
    clearComicHistory,
    deleteComicFromShelf,
    syncData,
    loadSyncData,
    loadHistorySync,
    waitForReady,
    clear,
  };
});
