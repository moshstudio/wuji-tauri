import type { SyncDownloadRecord } from '@wuji-tauri/sync';
import {
  applyHistoryChanges,
  historyMediaKey,
  isHistorySyncType,
  mergePhotoShelfData,
  mergeShelfData,
  mergeSongShelfData,
  mergeSubscribeSourceData,
  slimHistoryPayload,
  SYNC_TYPE_LABELS,
  SyncTypes,
  validSongRecord,
} from '@wuji-tauri/sync';
import { mapShelfData } from './shelfIdentity';

export const syncGroups = [
  { title: '收藏与订阅', types: [
    SyncTypes.SubscribeSource,
    SyncTypes.PhotoShelf,
    SyncTypes.SongShelf,
    SyncTypes.BookShelf,
    SyncTypes.ComicShelf,
    SyncTypes.VideoShelf,
  ] },
  { title: '阅读、观看与播放历史', types: [
    SyncTypes.BookHistory,
    SyncTypes.ComicHistory,
    SyncTypes.VideoHistory,
    SyncTypes.SongHistory,
  ] },
  { title: '跨设备接着听', types: [
    SyncTypes.SongProgress,
    SyncTypes.SongQueue,
  ] },
];
export const manualTypes = syncGroups.flatMap(group => group.types);

export const syncDescriptions: Record<SyncTypes, string> = {
  [SyncTypes.SubscribeSource]: '订阅包、脚本、地址与启停状态',
  [SyncTypes.PhotoShelf]: '图片收藏夹和收藏条目',
  [SyncTypes.SongShelf]: '自建歌单、收藏歌单和喜欢的歌曲',
  [SyncTypes.BookShelf]: '收藏的小说及章节、页码和段落位置',
  [SyncTypes.ComicShelf]: '收藏的漫画及章节、图片位置',
  [SyncTypes.VideoShelf]: '收藏的影视及线路、集数和播放秒数',
  [SyncTypes.BookHistory]: '最近 50 本小说及阅读位置',
  [SyncTypes.ComicHistory]: '最近 10 部漫画及图片位置',
  [SyncTypes.VideoHistory]: '最近 10 部影视及播放位置',
  [SyncTypes.SongHistory]: '最近播放的 50 首歌曲',
  [SyncTypes.SongProgress]: '上次播放的歌曲和秒数，点首页「接着听」恢复',
  [SyncTypes.SongQueue]: '当前队列及顺序，配合播放进度从原曲目继续',
};

// 历史需主动勾选，避免升级后原来的全选操作意外传输或清空历史。
export const defaultManualTypes = manualTypes.filter(type => !isHistorySyncType(type));
export const uploadLimit = 10 * 1024 * 1024;

export function manualPlan(selected: SyncTypes[], incremental = true) {
  const types = manualTypes.filter(t => selected.includes(t));
  if (!types.length)
    throw new Error('请至少选择一项数据');
  return { types, incremental };
}

export function manualUploadData(type: SyncTypes, data: any) {
  if (!isHistorySyncType(type))
    return data;
  return data.map((item: any) => ({
    ...slimHistoryPayload(type, item),
    _sourceScoped: item._sourceScoped,
  }));
}

export function prepareUpload(types: SyncTypes[], read: (type: SyncTypes) => unknown) {
  const encoder = new TextEncoder();
  let bytes = 0;
  const records = types.map((type) => {
    const data = JSON.stringify(manualUploadData(type, read(type)));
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
    const playlists = (items: any) => Array.isArray(items) && items.every(item => item?.playlist?.id);
    return playlists(value?.songCreateShelf) && playlists(value?.songPlaylistShelf)
      && !!value.songLikeShelf?.playlist;
  }
  if (!Array.isArray(value))
    return false;
  if (type === SyncTypes.SongHistory || type === SyncTypes.SongProgress || type === SyncTypes.SongQueue)
    return (type === SyncTypes.SongHistory || value.length <= 1) && value.every(row => validSongRecord(type, row));
  if (isHistorySyncType(type))
    return value.every(item => item?.[historyMediaKey(type)]?.id && Number.isFinite(item.lastReadTime));
  if (type === SyncTypes.SubscribeSource)
    return value.every(item => item?.detail?.id && Array.isArray(item.detail.urls));
  if (type === SyncTypes.PhotoShelf)
    return value.every(item => item?.id && Array.isArray(item.photos) && item.photos.every((photo: any) => photo?.id));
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
    const raw = JSON.parse(record.data);
    if (type === SyncTypes.SongShelf && raw && raw.songLikeShelf === null) {
      const current = plan.incremental ? read(type) as { songLikeShelf?: unknown } : undefined;
      raw.songLikeShelf = current?.songLikeShelf || {
        type: 'like',
        createTime: 1,
        playlist: { id: 'like', name: '我喜欢的音乐', sourceId: '', list: { list: [], page: 1, totalPage: 1 } },
      };
    }
    const remote = mapShelfData(type, raw, false);
    if (changes.has(type) || !validData(type, remote))
      throw new Error(`${SYNC_TYPE_LABELS[type]}数据异常，已取消操作`);
    if (isHistorySyncType(type)) {
      const local = plan.incremental ? mapShelfData(type, read(type), true) : [];
      const incoming = mapShelfData(type, remote, true).map((item: any) => ({
        kind: 'item',
        entityId: item[historyMediaKey(type)].id,
        clientUpdatedAt: item.lastReadTime,
        deleted: false,
        payload: item,
      }));
      const merged = applyHistoryChanges(type, local, incoming);
      changes.set(type, mapShelfData(type, merged.list, false));
      continue;
    }
    changes.set(type, plan.incremental ? mergeData(type, read(type), remote) : remote);
  }
  return changes;
}
