import type { PhotoItem, PhotoShelf } from '@wuji-tauri/source-extension';

import { defaultShelfMeta } from '@wuji-tauri/sync';
import _ from 'lodash';

import { nanoid } from 'nanoid';
import { defineStore } from 'pinia';

import { showToast } from 'vant';

import { SyncTypes } from '@/types/sync';
import { mediaKey, sameMedia, syncKey } from '@/utils/shelfIdentity';
import { useAccountData } from './accountData';
import { enqueueOp } from './cloudSyncOps';
import { createKVStore } from './utils';

export const usePhotoShelfStore = defineStore('photoShelfStore', () => {
  const kvStorage = createKVStore('photoShelfStore');
  const storage = kvStorage.storage;

  const photoShelf = useAccountData<PhotoShelf[]>(
    SyncTypes.PhotoShelf,
    'photoShelf',
    [{ ...defaultShelfMeta('photos'), photos: [] }],
    storage,
    500,
  );

  const photoInShelf = (photo: PhotoItem, shelfId?: string) => photoShelf.value.some(shelf =>
    (!shelfId || shelf.id === shelfId) && shelf.photos.some(item => sameMedia(item, photo)));
  const addPhotoToShelf = (item: PhotoItem, shelfId?: string) => {
    const shelf = shelfId
      ? photoShelf.value.find(item => item.id === shelfId)
      : photoShelf.value[0];
    if (!shelf) {
      showToast('收藏夹不存在');
      return false;
    }

    if (shelf.photos.find(i => sameMedia(i, item))) {
      showToast('已存在');
      return false;
    }
    else {
      const now = Date.now();
      const entry = { ..._.cloneDeep(item), createTime: now, _sourceScoped: true };
      shelf.photos.push(entry);
      showToast(`已添加到 ${shelf.name}`);
      enqueueOp({
        type: SyncTypes.PhotoShelf,
        op: 'upsertItem',
        entityId: mediaKey(item),
        parentId: shelf.id,
        payload: _.cloneDeep(entry),
        clientUpdatedAt: now,
      });
      return true;
    }
  };
  const createShelf = (name: string): boolean => {
    // 创建收藏
    if (photoShelf.value.some(item => item.name === name)) {
      showToast('收藏夹已存在');
      return false;
    }
    const id = nanoid();
    const createTime = Date.now();
    photoShelf.value.push({
      id,
      name,
      photos: [],
      createTime,
    });
    enqueueOp({
      type: SyncTypes.PhotoShelf,
      op: 'upsertShelf',
      entityId: id,
      payload: { id, name, createTime },
      clientUpdatedAt: createTime,
    });
    return true;
  };
  const removePhotoFromShelf = (
    item: PhotoItem | PhotoItem[],
    shelfId?: string,
  ): boolean => {
    const shelf = shelfId
      ? photoShelf.value.find(item => item.id === shelfId)
      : photoShelf.value[0];
    if (!shelf) {
      showToast('收藏夹不存在');
      return false;
    }
    const targets = new Set(_.castArray(item).map(mediaKey));
    const items = _.remove(shelf.photos, photo => targets.has(mediaKey(photo)));
    const now = Date.now();
    for (const photo of items) {
      enqueueOp({
        type: SyncTypes.PhotoShelf,
        op: 'removeItem',
        entityId: syncKey(photo, photo),
        parentId: shelf.id,
        clientUpdatedAt: now,
      });
    }
    return true;
  };
  const removeShelf = (shelfId: string) => {
    if (photoShelf.value.length === 1) {
      showToast('至少需要保留一个收藏夹');
      return false;
    }
    _.remove(photoShelf.value, item => item.id === shelfId);
    enqueueOp({
      type: SyncTypes.PhotoShelf,
      op: 'removeShelf',
      entityId: shelfId,
      clientUpdatedAt: Date.now(),
    });
    return true;
  };

  const syncData = () => {
    return photoShelf.value;
  };
  const loadSyncData = async (data: PhotoShelf[]) => {
    photoShelf.value = data;
  };
  const clear = async () => {
    photoShelf.value = [{ ...defaultShelfMeta('photos'), photos: [] }];
  };

  return {
    storage,
    photoShelf,
    photoInShelf,
    addPhotoToShelf,
    createShelf,
    removePhotoFromShelf,
    removeShelf,
    syncData,
    loadSyncData,
    clear,
  };
});
