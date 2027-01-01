import { isHistorySyncType, SyncTypes } from '@wuji-tauri/sync';

export interface MediaId { id: string; sourceId: string }
export function mediaKey(item: MediaId) {
  return JSON.stringify([item.sourceId, item.id]);
}
export function sameMedia(a: MediaId, b?: MediaId) {
  return a.id === b?.id && a.sourceId === b.sourceId;
}

// 旧收藏继续使用原来的同步键。新条目在传输边界编码，源插件始终收到原始 ID。
// 整包上传时服务器从 payload 中读取 ID，必须与增量操作的 entityId 一致。
const keys: Partial<Record<SyncTypes, string>> = {
  [SyncTypes.BookHistory]: 'book',
  [SyncTypes.ComicHistory]: 'comic',
  [SyncTypes.VideoHistory]: 'video',
  [SyncTypes.SongHistory]: 'song',
  [SyncTypes.BookShelf]: 'book',
  [SyncTypes.ComicShelf]: 'comic',
  [SyncTypes.VideoShelf]: 'video',
  [SyncTypes.PhotoShelf]: 'photo',
  [SyncTypes.SongShelf]: 'playlist',
};
export function syncKey(entry: unknown, item: MediaId) {
  return (entry as { _sourceScoped?: boolean })?._sourceScoped ? mediaKey(item) : item.id;
}
export function mapShelfEntry(type: SyncTypes, entry: any, encode: boolean) {
  const key = keys[type];
  if (!key || !entry || (encode && !entry._sourceScoped))
    return entry;
  const item = key === 'photo' ? entry : entry[key];
  if (!item?.id)
    return entry;
  let id = item.id;
  if (encode) {
    if (entry._sourceScoped === 'wire')
      return entry;
    id = mediaKey(item);
  }
  else {
    // 旧服务端整包拆分时丢失了书、漫画和影视的 wire 标记。
    const legacy = entry._sourceScoped == null && !isHistorySyncType(type)
      && (key === 'book' || key === 'comic' || key === 'video')
      && item.sourceId && typeof item.id === 'string' && item.id.startsWith('[');
    if (entry._sourceScoped !== 'wire' && !legacy)
      return entry;
    try {
      const pair = JSON.parse(item.id);
      if (!Array.isArray(pair) || pair.length !== 2 || pair[0] !== item.sourceId || typeof pair[1] !== 'string')
        return entry;
      if (legacy && (!pair[1] || JSON.stringify(pair) !== item.id))
        return entry;
      id = pair[1];
    }
    catch {
      return entry;
    }
  }
  const result = key === 'photo' ? { ...entry, id } : { ...entry, [key]: { ...item, id } };
  result._sourceScoped = encode ? 'wire' : true;
  return result;
}

export function mapShelfData(type: SyncTypes, data: any, encode: boolean) {
  const key = keys[type];
  if (!key || !data)
    return data;
  const map = (entry: any) => mapShelfEntry(type, entry, encode);
  if (type === SyncTypes.SongShelf && Array.isArray(data.songPlaylistShelf))
    return { ...data, songPlaylistShelf: data.songPlaylistShelf.map(map) };
  if (!Array.isArray(data))
    return data;
  if (isHistorySyncType(type))
    return data.map(map);
  const listKey = `${key}s`;
  return data.map(group => Array.isArray(group?.[listKey])
    ? { ...group, [listKey]: group[listKey].map(map) }
    : group);
}
