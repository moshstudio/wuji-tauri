import type { CloudSyncPhase, CloudSyncReason } from '@wuji-tauri/sync';
import type { useServerStore } from './serverStore';
import {
  backoffMs,
  canUseCloudSync,
  debounceDelayMs,
  isStructureOp,
  mapPhaseToStatus,
  missingLocalOps,
  resolvePatchReceipt,
  resolvePullTypes,
  shouldSkipDirtyCycle,
  statusDetailForPhase,
  SyncTypes,
} from '@wuji-tauri/sync';
import { computed, ref } from 'vue';
import { accountReady, flushAccountData } from './accountData';
import {
  ackMutationIds,
  batchEnqueue,
  enqueueOp,
  peekPendingOps,
  runApplyingRemote,
  setCloudSyncDirtyNotifier,
  snapshotPendingOps,
} from './cloudSyncOps';
import { useCloudSyncSettings } from './cloudSyncSettings';

export type { CloudSyncPhase, CloudSyncReason };
export type CloudSyncStatus = 'idle' | 'syncing' | 'error';

type Server = Pick<ReturnType<typeof useServerStore>, 'userInfo' | 'hasFeature' | 'syncPatchSilent' | 'syncChangesSilent'>;
type Data = Pick<typeof import('@/utils/cloudSyncApply'), 'getTypeData' | 'applyEntityChanges' | 'applyPatchConflicts'>;

export function createSyncEngine(serverStore: Server, { getTypeData, applyEntityChanges, applyPatchConflicts }: Data) {
  let structureTimer: ReturnType<typeof setTimeout> | null = null;
  let progressTimer: ReturnType<typeof setTimeout> | null = null;
  let backoffTimer: ReturnType<typeof setTimeout> | null = null;
  let inflight = false;
  let dirtyWhileInflight = false;
  let backoffIndex = 0;
  let lifecycleBound = false;
  let sessionGen = 0;

  const phase = ref<CloudSyncPhase>('Disabled');
  const statusDetail = ref('');

  const settings = () => useCloudSyncSettings();
  let pullAllPending = false;

  async function waitForLocalStores(timeoutMs = 8000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (!accountReady.value && Date.now() < deadline)
      await new Promise(resolve => setTimeout(resolve, 50));
    return accountReady.value;
  }

  const permissionOpen = () => {
    return canUseCloudSync({
      loggedIn: !!serverStore.userInfo?.email,
      hasCloudSyncFeature: serverStore.hasFeature('cloud_sync'),
    });
  };

  const gatesOpen = () => {
    const syncSettings = settings();
    if (!accountReady.value || phase.value === 'PausedManual')
      return false;
    if (!permissionOpen())
      return false;
    if (!syncSettings.enableCloudSync)
      return false;
    return syncSettings.enabledTypes().length > 0;
  };

  const canSchedule = () => !backoffTimer && gatesOpen();
  const enabledPending = () => peekPendingOps().filter(op => settings().isTypeEnabled(op.type));
  const hasPendingOps = () => enabledPending().length > 0;

  const setPhase = (next: CloudSyncPhase, reason?: CloudSyncReason) => {
    phase.value = next;
    const detail = statusDetailForPhase(next, reason);
    if (detail)
      statusDetail.value = detail;
  };

  const clearPushTimers = () => {
    if (structureTimer) {
      clearTimeout(structureTimer);
      structureTimer = null;
    }
    if (progressTimer) {
      clearTimeout(progressTimer);
      progressTimer = null;
    }
  };

  function pendingTypesOf(): SyncTypes[] {
    const syncSettings = settings();
    return [...new Set(
      peekPendingOps()
        .filter(op => syncSettings.isTypeEnabled(op.type))
        .map(op => op.type),
    )];
  }

  async function pushPending(): Promise<boolean> {
    const syncSettings = settings();
    const ops = snapshotPendingOps().filter(op =>
      syncSettings.isTypeEnabled(op.type),
    );
    if (!ops.length)
      return true;

    const gen = sessionGen;
    try {
      // 上传快照也必须先写盘，避免退出后只留下已确认的队列。
      await flushAccountData([...new Set(ops.map(op => op.type))]);
      if (gen !== sessionGen || !gatesOpen() || ops.some(op => !syncSettings.isTypeEnabled(op.type)))
        return false;
      const result = await serverStore.syncPatchSilent(ops);
      if (gen !== sessionGen)
        return false;
      if (!result?.ok)
        return false;

      const receipt = resolvePatchReceipt(ops, result);
      if (!receipt)
        return false;
      // 冲突是服务端已裁决的操作。先落盘，再确认对应快照，保留请求期间的新修改。
      await runApplyingRemote(() => applyPatchConflicts(receipt.conflicts, receipt.ids, () => gen === sessionGen));
      if (gen !== sessionGen)
        return false;
      ackMutationIds([...receipt.ids]);
      return true;
    }
    catch (error) {
      console.warn('cloud sync push failed', error);
      return false;
    }
  }

  async function pullIncremental(types: SyncTypes[]): Promise<boolean> {
    if (!types.length)
      return true;
    const syncSettings = settings();
    const requests = types.map(type => ({
      type,
      since: syncSettings.isInitialSyncDone(type) ? syncSettings.getCursor(type) : undefined,
    }));

    const gen = sessionGen;
    const response = await serverStore.syncChangesSilent(requests);
    if (gen !== sessionGen)
      return false;
    if (!gatesOpen() || response === false)
      return false;

    const pending = peekPendingOps();
    batchEnqueue(() => {
      for (const group of response.results) {
        const type = group.type as SyncTypes;
        if (syncSettings.isInitialSyncDone(type))
          continue;
        for (const op of missingLocalOps(type, getTypeData(type), group.changes, pending))
          enqueueOp(op);
      }
    });
    await runApplyingRemote(() => applyEntityChanges(response.results, () => gen === sessionGen));
    if (gen !== sessionGen)
      return false;

    for (const group of response.results || []) {
      const type = group.type as SyncTypes;
      if (!Object.values(SyncTypes).includes(type))
        continue;
      if (group.cursor)
        syncSettings.setCursor(type, group.cursor);
    }
    return true;
  }

  /**
   * lifecycle/manual: pull(enabled) → merge → push
   * dirty/retry: 无 pending 则 no-op；否则 pull(pendingTypes) → merge → push
   */
  async function syncCycle(
    reason: CloudSyncReason = 'manual',
  ): Promise<boolean> {
    if (phase.value === 'PausedManual')
      return false;
    if (reason === 'lifecycle' || reason === 'manual')
      pullAllPending = true;
    if (backoffTimer) {
      if (reason !== 'manual')
        return false;
      clearTimeout(backoffTimer);
      backoffTimer = null;
    }
    if (inflight) {
      dirtyWhileInflight = true;
      return false;
    }
    if (pullAllPending && reason !== 'manual')
      reason = 'lifecycle';
    pullAllPending = false;
    const gen = sessionGen;
    inflight = true;
    dirtyWhileInflight = false;
    try {
      const storesLoaded = await waitForLocalStores();
      if (gen !== sessionGen)
        return false;
      if (!gatesOpen()) {
        setPhase('Disabled', reason);
        if (reason === 'manual')
          statusDetail.value = '同步已关闭或未登录';
        return false;
      }

      if (!storesLoaded)
        throw new Error('本地数据加载超时');
      const syncSettings = settings();
      const enabled = syncSettings.enabledTypes();
      if (!enabled.length) {
        setPhase('Idle');
        statusDetail.value = '未选择同步类型';
        return true;
      }

      if (shouldSkipDirtyCycle(reason, hasPendingOps())) {
        setPhase('Idle');
        return true;
      }

      const pullTypes = resolvePullTypes(reason, enabled, pendingTypesOf());

      setPhase('Pulling', reason);
      clearPushTimers();

      if (pullTypes.length) {
        const okPull = await pullIncremental(pullTypes);
        if (gen !== sessionGen)
          return false;
        if (!okPull) {
          scheduleBackoff(reason === 'lifecycle' || reason === 'manual' ? 'lifecycle' : 'retry');
          setPhase('Backoff');
          statusDetail.value = '增量同步失败，将自动重试';
          syncSettings.markSyncError(statusDetail.value);
          return false;
        }
      }

      setPhase('Merging', reason);

      if (hasPendingOps()) {
        setPhase('Pushing', reason);
        const okPush = await pushPending();
        if (gen !== sessionGen)
          return false;
        if (!okPush) {
          scheduleBackoff('retry');
          statusDetail.value = '上传同步失败，将自动重试';
          syncSettings.markSyncError(statusDetail.value);
          return false;
        }
      }

      for (const type of pullTypes) {
        if (!syncSettings.isInitialSyncDone(type))
          syncSettings.markInitialSyncDone(type);
      }
      backoffIndex = 0;
      setPhase('Idle');
      statusDetail.value = '已同步';
      syncSettings.markSyncSuccess();
      return true;
    }
    catch (error) {
      console.warn('cloud sync cycle failed', error);
      if (gen !== sessionGen)
        return false;
      scheduleBackoff(reason === 'lifecycle' || reason === 'manual' ? 'lifecycle' : 'retry');
      setPhase('Backoff');
      statusDetail.value = '同步失败，将自动重试';
      settings().markSyncError(statusDetail.value);
      return false;
    }
    finally {
      if (gen === sessionGen) {
        inflight = false;
        if (pullAllPending && canSchedule())
          void syncCycle('lifecycle');
        else if ((dirtyWhileInflight || hasPendingOps()) && canSchedule())
          scheduleFlush();
      }
    }
  }

  async function flushNow(): Promise<boolean> {
    return syncCycle('dirty');
  }

  function scheduleFlush() {
    if (!hasPendingOps())
      return;
    if (!canSchedule())
      return;
    if (inflight) {
      dirtyWhileInflight = true;
      return;
    }

    const hasStructure = enabledPending().some(op => isStructureOp(op.op));
    const delay = debounceDelayMs(hasStructure);

    if (hasStructure) {
      setPhase('DebounceStruct');
      if (structureTimer)
        clearTimeout(structureTimer);
      structureTimer = setTimeout(() => {
        structureTimer = null;
        void syncCycle('dirty');
      }, delay);
    }
    else {
      if (phase.value === 'Idle')
        setPhase('DebounceProgress');
      if (progressTimer)
        return;
      progressTimer = setTimeout(() => {
        progressTimer = null;
        void syncCycle('dirty');
      }, delay);
    }
  }

  function scheduleBackoff(next: CloudSyncReason = 'retry') {
    clearPushTimers();
    if (backoffTimer)
      clearTimeout(backoffTimer);
    const ms = backoffMs(backoffIndex);
    backoffIndex += 1;
    setPhase('Backoff');
    backoffTimer = setTimeout(() => {
      backoffTimer = null;
      if (pullAllPending || next === 'lifecycle' || hasPendingOps())
        void syncCycle(next);
      else
        setPhase(gatesOpen() ? 'Idle' : 'Disabled');
    }, ms);
  }

  const pauseForManualSync = () => {
    if (inflight || phase.value === 'PausedManual')
      return false;
    phase.value = 'PausedManual';
    clearPushTimers();
    if (backoffTimer) {
      clearTimeout(backoffTimer);
      backoffTimer = null;
    }
    return true;
  };

  const resumeAfterManualSync = (types?: SyncTypes[]) => {
    if (types?.length)
      settings().invalidateCursors(types);
    if (phase.value === 'PausedManual')
      phase.value = 'Idle';
    if (!gatesOpen())
      phase.value = 'Disabled';
    // 手动下载或恢复后保留刚写入的本地结果。只有上传会改变服务端游标。
    if (types?.length && gatesOpen())
      void syncCycle('lifecycle');
    else if (hasPendingOps())
      scheduleFlush();
  };

  const bindLifecycle = () => {
    if (lifecycleBound || typeof window === 'undefined')
      return;
    lifecycleBound = true;

    const flushIfPending = () => {
      if (hasPendingOps() && gatesOpen())
        void syncCycle('dirty');
    };

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushIfPending();
      }
      else if (document.visibilityState === 'visible') {
        if (gatesOpen())
          void syncCycle('lifecycle');
      }
    });
    window.addEventListener('online', () => {
      if (gatesOpen())
        void syncCycle('manual');
    });
    window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine && canSchedule() && !inflight)
        void syncCycle('lifecycle');
    }, 90000);
    window.addEventListener('pagehide', flushIfPending);
    window.addEventListener('beforeunload', flushIfPending);
  };

  const checkAndFlush = () => {
    if (!gatesOpen()) {
      if (phase.value !== 'PausedManual')
        setPhase('Disabled');
      return;
    }
    void syncCycle('lifecycle');
  };

  const onSessionChanged = () => {
    sessionGen += 1;
    pullAllPending = false;
    inflight = false;
    dirtyWhileInflight = false;
    backoffIndex = 0;
    clearPushTimers();
    if (backoffTimer) {
      clearTimeout(backoffTimer);
      backoffTimer = null;
    }
    if (phase.value !== 'PausedManual')
      setPhase(gatesOpen() ? 'Idle' : 'Disabled');
  };

  const syncNow = async () => syncCycle('manual');

  setCloudSyncDirtyNotifier(() => {
    try {
      scheduleFlush();
    }
    catch {
      /* pinia 未就绪 */
    }
  });

  const status = computed(() => mapPhaseToStatus(phase.value));
  const lastSyncAt = computed(() => settings().lastSyncAt);
  const lastSyncError = computed(() => settings().lastSyncError);
  const canUseSync = computed(() => permissionOpen());

  return {
    phase,
    status,
    statusDetail,
    lastSyncAt,
    lastSyncError,
    canUseSync,
    notifyDirty: scheduleFlush,
    flushNow,
    scheduleFlush,
    syncCycle,
    syncNow,
    waitForLocalStores,
    pauseForManualSync,
    resumeAfterManualSync,
    bindLifecycle,
    checkAndFlush,
    onSessionChanged,
  };
}
