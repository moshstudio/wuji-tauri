import type { CloudSyncOp, SyncEntityChange } from './types';
import { historyEntityId, historyMediaKey, isHistorySyncType, slimHistoryPayload } from './historyMerge';
import { SyncTypes } from './types';

const lists = {
  [SyncTypes.BookShelf]: 'books',
  [SyncTypes.ComicShelf]: 'comics',
  [SyncTypes.VideoShelf]: 'videos',
  [SyncTypes.PhotoShelf]: 'photos',
} as const;

// 仅在首次完整拉取时执行。参数均使用传输格式，避免重复编码来源 ID。
export function missingLocalOps(type: SyncTypes, data: any, changes: SyncEntityChange[], pending: CloudSyncOp[]) {
  const key = (id: string, parent?: string) => JSON.stringify([parent || '', id]);
  const known = new Set(changes.map(c => key(c.entityId, c.parentId)));
  const deleted = new Set(changes.filter(c => c.deleted && c.kind === 'shelf').map(c => c.entityId));
  for (const op of pending) {
    if (op.type !== type)
      continue;
    known.add(key(op.entityId, op.parentId));
    if (op.op === 'removeShelf')
      deleted.add(op.entityId);
  }
  const result: CloudSyncOp[] = [];
  function add(op: CloudSyncOp['op'], id: string, payload: any, time: number, parentId?: string) {
    if (!id || known.has(key(id, parentId)))
      return;
    known.add(key(id, parentId));
    result.push({ type, op, entityId: id, parentId, payload, clientUpdatedAt: Number(time) || 1 });
  }
  if (isHistorySyncType(type)) {
    for (const item of data) {
      const id = historyEntityId(type, item);
      if (id && item[historyMediaKey(type)])
        add('upsertItem', id, { ...slimHistoryPayload(type, item), _sourceScoped: item._sourceScoped }, item.lastReadTime);
    }
  }
  else if (type === SyncTypes.SubscribeSource) {
    for (const source of data)
      add('upsertSubscribe', source.detail?.id, { ...source, _sync: { intent: 'content' } }, source.contentUpdatedAt || source.createTime);
  }
  else if (type === SyncTypes.SongShelf) {
    for (const entry of data.songCreateShelf || [])
      add('upsertSongPlaylist', entry.playlist?.id, { ...entry, _bucket: 'create' }, entry._modifiedAt || entry.createTime);
    for (const entry of data.songPlaylistShelf || [])
      add('upsertSongPlaylist', entry.playlist?.id, { ...entry, _bucket: 'playlist' }, entry._modifiedAt || entry.createTime);
    const like = data.songLikeShelf;
    if (like?.playlist?.list?.list?.length && !changes.some(c => c.kind === 'songLike')
      && !pending.some(op => op.op === 'upsertSongLike')) {
      add('upsertSongLike', 'like', { ...like, playlist: { ...like.playlist, id: 'like' } }, like._modifiedAt || like.createTime);
    }
  }
  else {
    const list = lists[type];
    for (const shelf of data) {
      if (!shelf.id || deleted.has(shelf.id))
        continue;
      const { [list]: items, ...meta } = shelf;
      if (items.length || !shelf.id.startsWith('wuji-default-'))
        add('upsertShelf', shelf.id, meta, shelf._modifiedAt || shelf.createTime);
      for (const entry of items) {
        const media = list === 'photos' ? entry : entry[list.slice(0, -1)];
        add('upsertItem', media?.id, entry, entry.lastReadTime || entry.createTime, shelf.id);
      }
    }
  }
  return result;
}
