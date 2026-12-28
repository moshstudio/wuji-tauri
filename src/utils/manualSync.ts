import type { SyncDownloadRecord } from '@wuji-tauri/sync';
import {
  mergePhotoShelfData,
  mergeShelfData,
  mergeSongShelfData,
  mergeSubscribeSourceData,
  SYNC_TYPE_LABELS,
  SyncTypes,
} from '@wuji-tauri/sync';
import { mapShelfData } from './shelfIdentity';

export const manualTypes = [
  SyncTypes.SubscribeSource,
  SyncTypes.PhotoShelf,
  SyncTypes.SongShelf,
  SyncTypes.BookShelf,
  SyncTypes.ComicShelf,
  SyncTypes.VideoShelf,
];
export const uploadLimit = 10 * 1024 * 1024;

export function manualPlan(selected: SyncTypes[], incremental = true) {
  const types = manualTypes.filter(t => selected.includes(t));
  if (!types.length)
    throw new Error('请至少选择一项数据');
  return { types, incremental };
}

export function prepareUpload(types: SyncTypes[], read: (type: SyncTypes) => unknown) {
  const encoder = new TextEncoder();
  let bytes = 0;
  const records = types.map((type) => {
    const data = JSON.stringify(read(type));
    bytes += encoder.encode(data).length;
    return { type, data };
  });
  if (bytes >= uploadLimit)
    throw new Error('所选数据需小于 10 MB，请减少同步类型');
  return records;
}

const shelfKeys = {
  [SyncTypes.BookShelf]: 'books',
  [SyncTypes.ComicShelf]: 'comics',
  [SyncTypes.VideoShelf]: 'videos',
} as const;

function validData(type: SyncTypes, value: any): boolean {
  if (type === SyncTypes.SongShelf) {
    return Array.isArray(value?.songCreateShelf) && Array.isArray(value?.songPlaylistShelf)
      && !!value.songLikeShelf?.playlist;
  }
  if (!Array.isArray(value))
    return false;
  if (type === SyncTypes.SubscribeSource)
    return value.every(item => item?.detail?.id && Array.isArray(item.detail.urls));
  if (type === SyncTypes.PhotoShelf)
    return value.every(item => item?.id && Array.isArray(item.photos));
  if (!(type in shelfKeys))
    return false;
  const key = shelfKeys[type as keyof typeof shelfKeys];
  return value.every(item => item?.id && Array.isArray(item[key])
    && item[key].every((entry: any) => entry?.[key.slice(0, -1)]?.id));
}

function mergeData(type: SyncTypes, local: any, remote: any) {
  switch (type) {
    case SyncTypes.SubscribeSource: return mergeSubscribeSourceData(local, remote);
    case SyncTypes.PhotoShelf: return mergePhotoShelfData(local, remote);
    case SyncTypes.SongShelf: return mergeSongShelfData(local, remote);
    case SyncTypes.BookShelf:
    case SyncTypes.ComicShelf:
    case SyncTypes.VideoShelf: return mergeShelfData(local, remote, shelfKeys[type]);
    default: throw new Error('暂不支持该同步类型');
  }
}

// 所有记录通过校验和合并后，调用方才能开始替换本地数据。
export function prepareDownload(
  records: SyncDownloadRecord[],
  plan: ReturnType<typeof manualPlan>,
  read: (type: SyncTypes) => unknown,
) {
  const changes = new Map<SyncTypes, any>();
  for (const record of records) {
    const type = record.type as SyncTypes;
    if (!plan.types.includes(type))
      continue;
    const remote = mapShelfData(type, JSON.parse(record.data), false);
    if (changes.has(type) || !validData(type, remote))
      throw new Error(`${SYNC_TYPE_LABELS[type]}数据异常，已取消操作`);
    changes.set(type, plan.incremental ? mergeData(type, read(type), remote) : remote);
  }
  return changes;
}
