import type { HistorySyncType, SyncTypes } from '@wuji-tauri/sync';
import type { MediaId } from './shelfIdentity';
import {
  historyEntityId,
  historyMediaKey,
  isHistorySyncType,
  slimHistoryPayload,
} from '@wuji-tauri/sync';
import { batchEnqueue, enqueueOp } from '@/store/cloudSyncOps';
import { sameMedia, syncKey } from './shelfIdentity';

function historyKey(type: HistorySyncType, item: any) {
  return historyEntityId(type, item) ? syncKey(item, item[historyMediaKey(type)]) : undefined;
}

export function enqueueHistoryUpsert(type: HistorySyncType, item: any) {
  const entityId = historyKey(type, item);
  if (!entityId)
    return;
  enqueueOp({
    type,
    op: 'upsertItem',
    entityId,
    payload: { ...slimHistoryPayload(type, item), _sourceScoped: item._sourceScoped },
    clientUpdatedAt: Number(item?.lastReadTime || 0),
  });
}

export function enqueueHistoryRemoves(
  type: HistorySyncType,
  items: any[],
) {
  const now = Date.now();
  batchEnqueue(() => {
    for (const item of items) {
      const entityId = historyKey(type, item);
      if (!entityId)
        continue;
      enqueueOp({
        type,
        op: 'removeItem',
        entityId,
        clientUpdatedAt: Math.max(now, Number(item?.lastReadTime || 0)),
      });
    }
  });
}

/** 本地历史变更后，上传被点开的那条，并软删被裁掉的条目 */
export function syncHistoryDiff(
  type: HistorySyncType,
  previous: any[],
  next: any[],
  touchedItem?: MediaId,
) {
  const nextIds = new Set(
    next.map(item => historyKey(type, item)).filter((id): id is string => !!id),
  );
  enqueueHistoryRemoves(
    type,
    previous.filter((item) => {
      const id = historyKey(type, item);
      return !!id && !nextIds.has(id);
    }),
  );
  if (!touchedItem)
    return;
  const touched = next.find(item => sameMedia(touchedItem, item[historyMediaKey(type)]));
  if (touched)
    enqueueHistoryUpsert(type, touched);
}

export function enqueueRemovedHistoryIds(type: SyncTypes, ids: string[]) {
  if (!isHistorySyncType(type) || !ids.length)
    return;
  const now = Date.now();
  batchEnqueue(() => {
    for (const entityId of ids) {
      if (!entityId)
        continue;
      enqueueOp({
        type,
        op: 'removeItem',
        entityId,
        clientUpdatedAt: now,
      });
    }
  });
}
