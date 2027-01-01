import type { SyncTypes } from '@wuji-tauri/sync';
import {
  ALL_SYNC_TYPES,
  defaultCloudSyncTypes,
  migrateLegacySyncKeys,
  readJson,
  syncSessionKeys,
  writeJson,
} from '@wuji-tauri/sync';
import { defineStore } from 'pinia';
import { ref, watch } from 'vue';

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

// 修复旧版并发漏拉后，每个账号需要重新核对一次完整的条目列表。
const cursorSchema = 2;
interface PersistedSettings {
  cursorSchema?: number;
  enableCloudSync?: boolean;
  cloudSyncTypes?: Record<SyncTypes, boolean>;
  initialSyncDone?: Partial<Record<SyncTypes, boolean>>;
  lastSyncAt?: number | null;
  lastCheckedAt?: number | null;
  lastSyncError?: string | null;
}

export const useCloudSyncSettings = defineStore('cloudSyncSettings', () => {
  let boundUserId: string | undefined;
  const enableCloudSync = ref(true);
  const cloudSyncTypes = ref(defaultCloudSyncTypes());
  const initialSyncDone = ref<Partial<Record<SyncTypes, boolean>>>({});
  const cloudSyncCursors = ref<Partial<Record<SyncTypes, string>>>({});
  const lastSyncAt = ref<number | null>(null);
  const lastCheckedAt = ref<number | null>(null);
  const lastSyncError = ref<string | null>(null);

  const persist = () => {
    if (!boundUserId)
      return;
    const keys = syncSessionKeys(boundUserId);
    writeJson(browserStorage, keys.cursors, cloudSyncCursors.value);
    writeJson(browserStorage, keys.settings, {
      cursorSchema,
      enableCloudSync: enableCloudSync.value,
      cloudSyncTypes: cloudSyncTypes.value,
      initialSyncDone: initialSyncDone.value,
      lastSyncAt: lastSyncAt.value,
      lastCheckedAt: lastCheckedAt.value,
      lastSyncError: lastSyncError.value,
    } satisfies PersistedSettings);
  };

  const resetInMemory = () => {
    enableCloudSync.value = true;
    cloudSyncTypes.value = defaultCloudSyncTypes();
    initialSyncDone.value = {};
    cloudSyncCursors.value = {};
    lastSyncAt.value = null;
    lastCheckedAt.value = null;
    lastSyncError.value = null;
  };

  const loadUser = (userId: string) => {
    migrateLegacySyncKeys(browserStorage, userId);
    const keys = syncSessionKeys(userId);
    const settings = readJson<PersistedSettings>(browserStorage, keys.settings, {});
    enableCloudSync.value = settings.enableCloudSync !== false;
    cloudSyncTypes.value = {
      ...defaultCloudSyncTypes(),
      ...(settings.cloudSyncTypes || {}),
    };
    initialSyncDone.value = { ...(settings.initialSyncDone || {}) };
    lastSyncAt.value = settings.lastSyncAt ?? null;
    lastCheckedAt.value = settings.lastCheckedAt ?? null;
    lastSyncError.value = settings.lastSyncError ?? null;
    cloudSyncCursors.value = settings.cursorSchema === cursorSchema ? readJson(browserStorage, keys.cursors, {}) : {};
  };

  const bindUser = (userId?: string) => {
    if (userId === boundUserId)
      return;
    persist();
    boundUserId = userId;
    if (!userId) {
      resetInMemory();
      return;
    }
    loadUser(userId);
  };

  watch(
    [enableCloudSync, cloudSyncTypes, initialSyncDone, cloudSyncCursors, lastSyncAt, lastCheckedAt, lastSyncError],
    () => persist(),
    { deep: true },
  );

  const isInitialSyncDone = (type: SyncTypes) => !!initialSyncDone.value[type];

  const markInitialSyncDone = (type: SyncTypes) => {
    initialSyncDone.value = {
      ...initialSyncDone.value,
      [type]: true,
    };
  };

  const isTypeEnabled = (type: SyncTypes) => {
    if (!enableCloudSync.value)
      return false;
    const map = cloudSyncTypes.value;
    if (!map || map[type] === undefined)
      return true;
    return !!map[type];
  };

  const enabledTypes = (): SyncTypes[] =>
    ALL_SYNC_TYPES.filter(t => isTypeEnabled(t));

  const setTypeEnabled = (type: SyncTypes, enabled: boolean) => {
    cloudSyncTypes.value = {
      ...defaultCloudSyncTypes(),
      ...cloudSyncTypes.value,
      [type]: enabled,
    };
  };

  const setAllTypes = (enabled: boolean) => {
    cloudSyncTypes.value = Object.fromEntries(
      ALL_SYNC_TYPES.map(t => [t, enabled]),
    ) as Record<SyncTypes, boolean>;
  };

  const getCursor = (type: SyncTypes) => {
    const raw = cloudSyncCursors.value[type];
    if (!raw)
      return undefined;
    if (/^\d+$/.test(raw))
      return raw;
    return undefined;
  };

  const setCursor = (type: SyncTypes, versionCursor: string) => {
    if (!/^\d+$/.test(versionCursor))
      return;
    cloudSyncCursors.value = {
      ...cloudSyncCursors.value,
      [type]: versionCursor,
    };
  };

  const markSyncSuccess = (checkedAll = false) => {
    lastSyncAt.value = Date.now();
    if (checkedAll)
      lastCheckedAt.value = lastSyncAt.value;
    lastSyncError.value = null;
  };

  const markSyncError = (message: string) => {
    lastSyncError.value = message;
  };

  const invalidateCursors = (types?: SyncTypes[]) => {
    const targets = types?.length ? types : ALL_SYNC_TYPES;
    const next = { ...cloudSyncCursors.value };
    for (const type of targets)
      delete next[type];
    cloudSyncCursors.value = next;
  };

  return {
    enableCloudSync,
    cloudSyncTypes,
    initialSyncDone,
    cloudSyncCursors,
    lastSyncAt,
    lastCheckedAt,
    lastSyncError,
    bindUser,
    isTypeEnabled,
    isInitialSyncDone,
    markInitialSyncDone,
    enabledTypes,
    setTypeEnabled,
    setAllTypes,
    getCursor,
    setCursor,
    invalidateCursors,
    markSyncSuccess,
    markSyncError,
  };
});
