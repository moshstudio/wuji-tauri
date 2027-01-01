import type { CloudSyncOp } from '@wuji-tauri/sync';
import {
  claimLegacySync,
  createPendingQueue,
  getOrCreateDeviceId,
} from '@wuji-tauri/sync';
import { nanoid } from 'nanoid';
import { shallowRef } from 'vue';
import { mapShelfEntry } from '@/utils/shelfIdentity';

const browserStorage = {
  getItem(key: string) {
    try {
      if (typeof localStorage === 'undefined')
        return null;
      return localStorage.getItem(key);
    }
    catch {
      return null;
    }
  },
  setItem(key: string, value: string) {
    try {
      if (typeof localStorage === 'undefined')
        return;
      localStorage.setItem(key, value);
    }
    catch {
      /* quota */
    }
  },
  removeItem(key: string) {
    try {
      if (typeof localStorage === 'undefined')
        return;
      localStorage.removeItem(key);
    }
    catch {
      /* ignore */
    }
  },
};

export const pendingSummary = shallowRef({ total: 0, removals: 0, saved: true });

let dirtyNotifier: (() => void) | null = null;

const queue = createPendingQueue({
  storage: {
    getItem: browserStorage.getItem,
    setItem: (key, value) => localStorage.setItem(key, value),
    removeItem: key => localStorage.removeItem(key),
  },
  onQueueChange: (ops, saved) => {
    pendingSummary.value = { total: ops.length, removals: ops.filter(op => op.op.startsWith('remove')).length, saved };
  },
  randomId: () => nanoid(),
  getDeviceId: () => getOrCreateDeviceId(browserStorage, nanoid),
  onDirty: () => dirtyNotifier?.(),
});

export function claimLegacySession(userId?: string) {
  claimLegacySync(browserStorage, userId);
}

// 离线、权限待加载或暂停同步时仍记录本地操作，调度器负责控制网络权限。
export function bindCloudSyncSession(userId?: string) {
  queue.bindUser(userId);
}

export function setCloudSyncDirtyNotifier(fn: (() => void) | null) {
  dirtyNotifier = fn;
}

export const batchEnqueue = queue.batchEnqueue;
export const discardReplacedOps = queue.discardReplacedOps;

export function enqueueOp(op: CloudSyncOp) {
  return queue.enqueueOp(op.payload ? { ...op, payload: mapShelfEntry(op.type, op.payload, true) } : op);
}
export function hasPendingOps() {
  return queue.hasPendingOps();
}
export function peekPendingOps() {
  return queue.peekPendingOps();
}
export function snapshotPendingOps() {
  return queue.snapshotPendingOps();
}
export function pendingHasStructure() {
  return queue.pendingHasStructure();
}
export function ackMutationIds(ids: Array<string | undefined | null>) {
  return queue.ackMutationIds(ids);
}
export function restorePendingOps(ops: CloudSyncOp[]) {
  return queue.restorePendingOps(ops);
}
export function clearPendingOps() {
  return queue.clearPendingOps();
}
export function hydratePendingOpsFromStorage() {
  return queue.hydratePendingOpsFromStorage();
}
export function isApplyingRemote() {
  return queue.isApplyingRemote();
}
export function runApplyingRemote<T>(fn: () => Promise<T> | T) {
  return queue.runApplyingRemote(fn);
}
export function takePendingOps() {
  return queue.takePendingOps();
}
export function hasDirty() {
  return queue.hasDirty();
}
export function clearAllDirty() {
  return queue.clearAllDirty();
}
