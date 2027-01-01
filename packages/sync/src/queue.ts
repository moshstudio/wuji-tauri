import type { SyncStorage } from './session';
import type { CloudSyncOp, SyncPatchConflict, SyncTypes } from './types';
import { entityTsKey, nextLogicalTime, resetEntityTs } from './clock';
import {
  migrateLegacySyncKeys,
  readJson,
  syncSessionKeys,
} from './session';
import { mergeSubscribeSyncPayload } from './subscribeMerge';
import { isStructureOp, syncOpKey } from './types';

// 响应必须覆盖整批请求。丢失或截断的确认由原操作 ID 安全重试。
export function resolvePatchReceipt(
  ops: CloudSyncOp[],
  result: {
    applied?: number;
    skipped?: number;
    appliedMutationIds?: string[];
    conflicts?: SyncPatchConflict[];
  },
) {
  const { applied, skipped, appliedMutationIds, conflicts = [] } = result;
  if (!Array.isArray(conflicts) || skipped !== conflicts.length || applied !== ops.length - skipped)
    return;

  const ids = new Set<string>();
  const byKey = new Map<string, string>();
  for (const op of ops) {
    if (!op.clientMutationId || ids.has(op.clientMutationId))
      return;
    ids.add(op.clientMutationId);
    byKey.set(syncOpKey(op), op.clientMutationId);
  }
  const remaining = new Set(ids);
  for (const c of conflicts) {
    if (!c || (!c.deleted && (!c.payload || typeof c.payload !== 'object')))
      return;
    const id = byKey.get(syncOpKey(c));
    if (!id || (c.mutationId != null && c.mutationId !== id) || !remaining.delete(id))
      return;
  }
  // 兼容只返回计数和冲突信息的旧服务。显式确认必须与其余操作逐一对应。
  if (appliedMutationIds !== undefined) {
    if (!Array.isArray(appliedMutationIds) || appliedMutationIds.length !== remaining.size)
      return;
    for (const id of appliedMutationIds) {
      if (!remaining.delete(id))
        return;
    }
  }
  return { ids, conflicts };
}

export interface PendingQueueDeps {
  storage: SyncStorage;
  now?: () => number;
  randomId: () => string;
  getDeviceId: () => string;
  userId?: () => string | undefined;
  canEnqueue?: () => boolean;
  isTypeEnabled?: (type: SyncTypes) => boolean;
  onDirty?: () => void;
  onQueueChange?: (ops: CloudSyncOp[], saved: boolean) => void;
}

export function createPendingQueue(deps: PendingQueueDeps) {
  const pendingOps = new Map<string, CloudSyncOp>();
  let applyingRemoteDepth = 0;
  let boundUserId: string | undefined;
  let switching = false;

  const now = () => (deps.now ? deps.now() : Date.now());

  function activeUserId(): string | undefined {
    return boundUserId ?? deps.userId?.();
  }

  function persistPendingOps() {
    if (!boundUserId)
      return;
    const key = syncSessionKeys(boundUserId).pending;
    const ops = Array.from(pendingOps.values());
    try {
      if (!ops.length)
        deps.storage.removeItem(key);
      else
        deps.storage.setItem(key, JSON.stringify(ops));
    }
    catch {
      // 隐私模式或配额不足时只保留内存队列。
      deps.onQueueChange?.(ops, false);
      return;
    }
    deps.onQueueChange?.(ops, true);
  }

  function hydratePendingOpsFromStorage(userId = activeUserId()) {
    pendingOps.clear();
    if (!userId) {
      deps.onQueueChange?.([], true);
      return;
    }
    try {
      migrateLegacySyncKeys(deps.storage, userId);
    }
    catch {
      // 无法迁移旧键时仍允许读取已有的账号队列。
    }
    const raw = readJson<CloudSyncOp[]>(
      deps.storage,
      syncSessionKeys(userId).pending,
      [],
    );
    let assignedId = false;
    for (const op of Array.isArray(raw) ? raw : []) {
      if (!op?.type || !op.op || !op.entityId)
        continue;
      if (!op.clientMutationId) {
        op.clientMutationId = deps.randomId();
        assignedId = true;
      }
      pendingOps.set(syncOpKey(op), op);
    }
    if (assignedId)
      persistPendingOps();
    else
      deps.onQueueChange?.(peekPendingOps(), true);
  }

  function bindUser(userId: string | undefined) {
    if (userId === boundUserId)
      return;
    switching = true;
    persistPendingOps();
    resetEntityTs();
    boundUserId = userId;
    hydratePendingOpsFromStorage(userId);
    switching = false;
  }

  function relatedKeysToDrop(op: CloudSyncOp): string[] {
    const keys: string[] = [];
    if (op.op === 'removeItem') {
      keys.push(
        syncOpKey({ ...op, op: 'upsertItem' }),
        syncOpKey({ ...op, op: 'updateProgress' }),
      );
    }
    if (op.op === 'removeShelf') {
      for (const [key, pending] of pendingOps) {
        if (
          pending.type === op.type
          && (pending.entityId === op.entityId
            || pending.parentId === op.entityId)
        ) {
          keys.push(key);
        }
      }
    }
    if (op.op === 'removeSubscribe')
      keys.push(syncOpKey({ ...op, op: 'upsertSubscribe' }));
    if (op.op === 'removeSongPlaylist')
      keys.push(syncOpKey({ ...op, op: 'upsertSongPlaylist' }));
    return keys;
  }

  // 只合并同一同步调用栈内的批量操作，单条变更仍然立即持久化。
  let batchDepth = 0;
  let pendingWrite = false;

  function notifyChange() {
    if (batchDepth) {
      pendingWrite = true;
      return;
    }
    pendingWrite = false;
    persistPendingOps();
    deps.onDirty?.();
  }

  function batchEnqueue(fn: () => void) {
    batchDepth++;
    try {
      fn();
    }
    finally {
      batchDepth--;
      if (!batchDepth && pendingWrite)
        notifyChange();
    }
  }

  function enqueueOp(op: CloudSyncOp) {
    if (switching)
      return;
    if (deps.canEnqueue && !deps.canEnqueue())
      return;
    if (!activeUserId())
      return;
    if (deps.isTypeEnabled && !deps.isTypeEnabled(op.type))
      return;

    const key = syncOpKey(op);
    for (const drop of relatedKeysToDrop(op))
      pendingOps.delete(drop);

    const tsKey = entityTsKey(op.type, op.entityId, op.parentId);
    const clientUpdatedAt = nextLogicalTime(tsKey, op.clientUpdatedAt || now());
    const withMutation: CloudSyncOp = {
      ...op,
      clientUpdatedAt,
      clientMutationId: op.clientMutationId || deps.randomId(),
      deviceId: op.deviceId || deps.getDeviceId(),
    };

    if (op.op === 'updateProgress') {
      const upsertKey = syncOpKey({ ...op, op: 'upsertItem' });
      const existingUpsert = pendingOps.get(upsertKey);
      if (existingUpsert) {
        existingUpsert.payload = {
          ...(existingUpsert.payload || {}),
          ...(op.payload || {}),
        };
        existingUpsert.clientUpdatedAt = withMutation.clientUpdatedAt;
        existingUpsert.clientMutationId = withMutation.clientMutationId;
        existingUpsert.deviceId = withMutation.deviceId;
        notifyChange();
        return;
      }
    }

    const existing = pendingOps.get(key);
    if (existing) {
      const payload
        = op.op === 'upsertSubscribe'
          ? mergeSubscribeSyncPayload(existing.payload, withMutation.payload)
          : {
              ...(existing.payload || {}),
              ...(withMutation.payload || {}),
            };
      pendingOps.set(key, {
        ...existing,
        ...withMutation,
        payload,
        clientMutationId: withMutation.clientMutationId,
      });
    }
    else {
      pendingOps.set(key, withMutation);
    }
    notifyChange();
  }

  function hasPendingOps(): boolean {
    return pendingOps.size > 0;
  }

  function peekPendingOps(): CloudSyncOp[] {
    return Array.from(pendingOps.values());
  }

  function snapshotPendingOps(): CloudSyncOp[] {
    return Array.from(pendingOps.values()).map(op => ({ ...op }));
  }

  function pendingHasStructure(): boolean {
    for (const op of pendingOps.values()) {
      if (isStructureOp(op.op, op.type))
        return true;
    }
    return false;
  }

  function ackMutationIds(ids: Array<string | undefined | null>) {
    const set = new Set(ids.filter((id): id is string => !!id));
    if (!set.size)
      return;
    for (const [key, op] of pendingOps) {
      if (op.clientMutationId && set.has(op.clientMutationId))
        pendingOps.delete(key);
    }
    persistPendingOps();
  }

  // 覆盖下载只能放弃确认时的操作。先验证持久化结果，再移除内存中的旧操作。
  function discardReplacedOps(snapshot: CloudSyncOp[], types: ReadonlySet<SyncTypes>) {
    const ids = new Set(snapshot.filter(op => types.has(op.type)).map(op => op.clientMutationId));
    if (!boundUserId || !ids.size)
      return;
    const remaining = peekPendingOps().filter(op => !types.has(op.type) || !ids.has(op.clientMutationId));
    const key = syncSessionKeys(boundUserId).pending;
    const raw = remaining.length ? JSON.stringify(remaining) : null;
    if (raw === null)
      deps.storage.removeItem(key);
    else
      deps.storage.setItem(key, raw);
    if (deps.storage.getItem(key) !== raw)
      throw new Error('无法保存待同步修改，已取消覆盖');
    deps.onQueueChange?.(remaining, true);
    for (const [key, op] of pendingOps) {
      if (types.has(op.type) && ids.has(op.clientMutationId))
        pendingOps.delete(key);
    }
  }

  function restorePendingOps(ops: CloudSyncOp[]) {
    for (const op of ops) {
      const key = syncOpKey(op);
      const current = pendingOps.get(key);
      if (current && current.clientUpdatedAt > op.clientUpdatedAt)
        continue;
      pendingOps.set(key, op);
    }
    persistPendingOps();
  }

  function clearPendingOps() {
    pendingOps.clear();
    persistPendingOps();
  }

  function isApplyingRemote(): boolean {
    return applyingRemoteDepth > 0;
  }

  async function runApplyingRemote<T>(fn: () => Promise<T> | T): Promise<T> {
    applyingRemoteDepth += 1;
    try {
      return await fn();
    }
    finally {
      applyingRemoteDepth -= 1;
    }
  }

  function takePendingOps(): CloudSyncOp[] {
    const ops = Array.from(pendingOps.values());
    pendingOps.clear();
    persistPendingOps();
    return ops;
  }

  return {
    bindUser,
    batchEnqueue,
    enqueueOp,
    hasPendingOps,
    peekPendingOps,
    snapshotPendingOps,
    pendingHasStructure,
    ackMutationIds,
    discardReplacedOps,
    restorePendingOps,
    clearPendingOps,
    hydratePendingOpsFromStorage,
    isApplyingRemote,
    runApplyingRemote,
    takePendingOps,
    hasDirty: hasPendingOps,
    clearAllDirty: clearPendingOps,
    getBoundUserId: () => boundUserId,
    isSwitching: () => switching,
  };
}

export type PendingQueue = ReturnType<typeof createPendingQueue>;
