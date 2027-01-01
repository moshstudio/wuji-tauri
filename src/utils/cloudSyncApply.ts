import type { SyncPatchConflict, SyncTypeChanges } from '@wuji-tauri/sync';
import {
  applyEntityChangesToData,
  applyPatchConflictsToData,
  applyPendingOpsToData,
  hasNewLikes,
  historyEntityId,
  isHistorySyncType,
  SyncTypes,
} from '@wuji-tauri/sync';
import { flushAccountData } from '@/store/accountData';
import { useBookShelfStore } from '@/store/bookShelfStore';
import { enqueueOp, peekPendingOps } from '@/store/cloudSyncOps';
import { useComicShelfStore } from '@/store/comicShelfStore';
import { usePhotoShelfStore } from '@/store/photoShelfStore';
import { useSongActivity } from '@/store/songActivity';
import { useSongShelfStore } from '@/store/songShelfStore';
import { useSubscribeSourceStore } from '@/store/subscribeSourceStore';
import { useVideoShelfStore } from '@/store/videoShelfStore';
import { enqueueRemovedHistoryIds } from '@/utils/historySync';
import { restoreShelfDetails } from './shelf';
import { mapShelfData } from './shelfIdentity';

export { filterOpsByEnabledTypes } from '@wuji-tauri/sync';

export async function persistType(type: SyncTypes, data: any, applyAccessPolicy = false) {
  switch (type) {
    case SyncTypes.BookShelf:
      await useBookShelfStore().loadSyncData(data);
      break;
    case SyncTypes.ComicShelf:
      await useComicShelfStore().loadSyncData(data);
      break;
    case SyncTypes.VideoShelf:
      await useVideoShelfStore().loadSyncData(data);
      break;
    case SyncTypes.PhotoShelf:
      await usePhotoShelfStore().loadSyncData(data);
      break;
    case SyncTypes.SongShelf:
      await useSongShelfStore().loadSyncData(data);
      break;
    case SyncTypes.SubscribeSource:
      await useSubscribeSourceStore().loadSyncData(data, {
        applyAccessPolicy,
      });
      break;
    case SyncTypes.BookHistory:
      useBookShelfStore().loadHistorySync(data);
      break;
    case SyncTypes.ComicHistory:
      useComicShelfStore().loadHistorySync(data);
      break;
    case SyncTypes.SongHistory:
      useSongActivity().history = data;
      break;
    case SyncTypes.SongProgress:
      useSongActivity().progress = data;
      break;
    case SyncTypes.SongQueue:
      useSongActivity().queue = data;
      break;
    case SyncTypes.VideoHistory:
      useVideoShelfStore().loadHistorySync(data);
      break;
    default:
      break;
  }
  await flushAccountData([type]);
}

export function getTypeData(type: SyncTypes, full = false): any {
  const data = readTypeData(type, full);
  return full ? data : mapShelfData(type, data, true);
}

function readTypeData(type: SyncTypes, full: boolean): any {
  switch (type) {
    case SyncTypes.BookShelf:
      return full ? useBookShelfStore().bookShelf : useBookShelfStore().syncData();
    case SyncTypes.ComicShelf:
      return full ? useComicShelfStore().comicShelf : useComicShelfStore().syncData();
    case SyncTypes.VideoShelf:
      return full ? useVideoShelfStore().videoShelf : useVideoShelfStore().syncData();
    case SyncTypes.PhotoShelf:
      return full ? usePhotoShelfStore().photoShelf : usePhotoShelfStore().syncData();
    case SyncTypes.SongShelf:
      return useSongShelfStore().syncData();
    case SyncTypes.SubscribeSource:
      return useSubscribeSourceStore().syncData();
    case SyncTypes.BookHistory:
      return useBookShelfStore().bookHistory;
    case SyncTypes.ComicHistory:
      return useComicShelfStore().comicHistory;
    case SyncTypes.SongHistory:
      return useSongActivity().history;
    case SyncTypes.SongProgress:
      return useSongActivity().progress;
    case SyncTypes.SongQueue:
      return useSongActivity().queue;
    case SyncTypes.VideoHistory:
      return useVideoShelfStore().videoHistory;
    default:
      return null;
  }
}

export function isSyncTypeReady(type: SyncTypes): boolean {
  return getTypeData(type) != null;
}

function liveHistoryIds(type: SyncTypes, data: any): Set<string> {
  if (!isHistorySyncType(type) || !Array.isArray(data))
    return new Set();
  return new Set(
    data
      .map(item => historyEntityId(type, item))
      .filter((id): id is string => !!id),
  );
}

async function persistWithPending(
  type: SyncTypes,
  data: any,
  tombs: any[] = [],
  removedIds: string[] = [],
  settled?: ReadonlySet<string>,
  remoteLike?: Record<string, unknown>,
) {
  const replayed = applyPendingOpsToData(
    type,
    data,
    peekPendingOps().filter(op => !settled?.has(op.clientMutationId || '')),
    tombs,
  );
  if (type === SyncTypes.SubscribeSource)
    useSubscribeSourceStore().setSubscribeTombs(replayed.tombs);
  if (isHistorySyncType(type)) {
    const live = liveHistoryIds(type, replayed.data);
    const dropped = [...removedIds, ...(replayed.removedIds || [])]
      .filter(id => id && !live.has(id));
    enqueueRemovedHistoryIds(type, dropped);
  }
  if (type === SyncTypes.SongShelf && remoteLike) {
    const merged = replayed.data.songLikeShelf;
    const outgoing = peekPendingOps().find(op => op.op === 'upsertSongLike'
      && op.entityId === 'like' && !settled?.has(op.clientMutationId || ''));
    // 服务端只接受整张喜欢歌单，将最新合并结果写入新的操作，旧确认不能清掉它。
    if (hasNewLikes(merged, outgoing?.payload || remoteLike)) {
      enqueueOp({
        type,
        op: 'upsertSongLike',
        entityId: 'like',
        payload: merged,
        clientUpdatedAt: Math.max(Date.now(), Number(merged._likeAt || 0) + 1),
      });
    }
  }
  const local = mapShelfData(type, replayed.data, false);
  if (type === SyncTypes.BookShelf || type === SyncTypes.ComicShelf || type === SyncTypes.VideoShelf)
    restoreShelfDetails(local, getTypeData(type, true));
  await persistType(type, local);
}

/** 应用服务端条目级增量变更 */
export async function applyEntityChanges(results: SyncTypeChanges[], current = () => true) {
  if (!results?.length)
    return;
  for (const group of results) {
    if (!current())
      return;
    const type = group.type as SyncTypes;
    if (!Object.values(SyncTypes).includes(type))
      continue;
    if (!group.changes?.length && !peekPendingOps().some(op => op.type === type))
      continue;

    let data = getTypeData(type);
    if (data == null)
      continue;

    data = JSON.parse(JSON.stringify(data));
    const tombs = type === SyncTypes.SubscribeSource
      ? useSubscribeSourceStore().getSubscribeTombs()
      : [];
    const applied = applyEntityChangesToData(type, data, group.changes, tombs);
    const remoteLike = group.changes.find(c => c.kind === 'songLike' && c.entityId === 'like' && !c.deleted);
    await persistWithPending(type, applied.data, applied.tombs, applied.removedIds, undefined, remoteLike?.payload);
  }
}

/** 冲突表示服务端拒绝了本地 op，应写回服务器版本 */
export async function applyPatchConflicts(
  conflicts: SyncPatchConflict[],
  settled: ReadonlySet<string>,
  current = () => true,
) {
  if (!conflicts?.length)
    return;
  for (const c of conflicts) {
    if (!current())
      return;
    const type = c.type as SyncTypes;
    if (!Object.values(SyncTypes).includes(type))
      continue;
    const data = JSON.parse(JSON.stringify(getTypeData(type) || (type === SyncTypes.SongShelf ? {} : [])));
    const tombs = type === SyncTypes.SubscribeSource
      ? useSubscribeSourceStore().getSubscribeTombs()
      : [];
    const applied = applyPatchConflictsToData(type, data, c, tombs);
    await persistWithPending(type, applied.data, applied.tombs, applied.removedIds, settled, c.op === 'upsertSongLike' ? c.payload : undefined);
  }
}
