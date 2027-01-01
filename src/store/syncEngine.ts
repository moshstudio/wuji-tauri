import type { CloudSyncPhase, CloudSyncReason } from '@wuji-tauri/sync';
import type { useServerStore } from './serverStore';
import {
  backoffMs,
  canUseCloudSync,
  debounceDelayMs,
  FOREGROUND_POLL_MS,
  isStructureOp,
  mapPhaseToStatus,
  missingLocalOps,
  PATCH_MAX_BYTES,
  patchBatches,
  readSyncPages,
  resolvePatchReceipt,
  resolvePullTypes,
  shouldSkipDirtyCycle,
  statusDetailForPhase,
  SYNC_TYPE_LABELS,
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

const progressTypes = {
  book: [SyncTypes.BookShelf, SyncTypes.BookHistory],
  comic: [SyncTypes.ComicShelf, SyncTypes.ComicHistory],
  video: [SyncTypes.VideoShelf, SyncTypes.VideoHistory],
};

export function createSyncEngine(serverStore: Server, { getTypeData, applyEntityChanges, applyPatchConflicts }: Data) {
  let structureTimer: ReturnType<typeof setTimeout> | null = null;
  let progressTimer: ReturnType<typeof setTimeout> | null = null;
  let backoffTimer: ReturnType<typeof setTimeout> | null = null;
  let inflight: Promise<boolean> | undefined;
  let flushRequested = false;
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
  // 超限条目保留在待传队列，修改后会生成新的操作 ID。其余进度照常调度。
  const oversized = new Set<string>();
  const enabledPending = () => peekPendingOps().filter(op =>
    settings().isTypeEnabled(op.type) && !oversized.has(op.clientMutationId || ''));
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
    return [...new Set(enabledPending().map(op => op.type))];
  }

  // 长队列避开服务端每秒 15 次、每分钟 300 次的频率限制。短批次不额外等待。
  function paceTransfer() {
    let count = 0;
    let last = 0;
    return () => {
      const now = Date.now();
      const delay = ++count > 5 ? Math.max(0, Math.min(225, 225 - (now - last))) : 0;
      last = now + delay;
      return delay;
    };
  }

  async function pushPending(): Promise<boolean> {
    const syncSettings = settings();
    const ops = snapshotPendingOps().filter(op =>
      syncSettings.isTypeEnabled(op.type) && !oversized.has(op.clientMutationId || ''),
    );
    if (!ops.length)
      return true;

    const gen = sessionGen;
    try {
      // 上传快照也必须先写盘，避免退出后只留下已确认的队列。
      await flushAccountData([...new Set(ops.map(op => op.type))]);
      const pace = paceTransfer();
      for (const batch of patchBatches(ops)) {
        const delay = pace();
        if (delay)
          await new Promise(resolve => setTimeout(resolve, delay));
        if (gen !== sessionGen || !gatesOpen() || batch.ops.some(op => !syncSettings.isTypeEnabled(op.type)))
          return false;
        if (batch.bytes > PATCH_MAX_BYTES) {
          const id = batch.ops[0].clientMutationId;
          if (!id)
            return false;
          oversized.add(id);
          continue;
        }
        const result = await serverStore.syncPatchSilent(batch.ops);
        if (gen !== sessionGen || !result?.ok)
          return false;
        const receipt = resolvePatchReceipt(batch.ops, result);
        if (!receipt)
          return false;
        // 逐批落盘和确认。下一批失败时只重发尚未确认的操作。
        await runApplyingRemote(() => applyPatchConflicts(receipt.conflicts, receipt.ids, () => gen === sessionGen));
        if (gen !== sessionGen)
          return false;
        ackMutationIds([...receipt.ids]);
      }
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
    const pace = paceTransfer();
    const response = await readSyncPages(types, async (after) => {
      const delay = pace();
      if (delay)
        await new Promise(resolve => setTimeout(resolve, delay));
      if (gen !== sessionGen || !gatesOpen() || types.some(type => !syncSettings.isTypeEnabled(type)))
        return false;
      return serverStore.syncChangesSilent(requests, after);
    });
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
   * 已完成首次拉取的纯进度批次可直接提交，由服务端回执处理冲突。
   * 首次同步、结构变更和失败重试仍然先拉取再合并。
   */
  function syncCycle(
    reason: CloudSyncReason = 'manual',
    requested?: SyncTypes[],
  ): Promise<boolean> {
    if (phase.value === 'PausedManual')
      return Promise.resolve(false);
    if (!requested && (reason === 'lifecycle' || reason === 'manual'))
      pullAllPending = true;
    if (backoffTimer) {
      if (reason !== 'manual')
        return Promise.resolve(false);
      clearTimeout(backoffTimer);
      backoffTimer = null;
    }
    if (inflight) {
      dirtyWhileInflight = true;
      return Promise.resolve(false);
    }
    if (pullAllPending) {
      requested = undefined;
      if (reason !== 'manual')
        reason = 'lifecycle';
    }
    pullAllPending = false;
    flushRequested = false;
    dirtyWhileInflight = false;
    inflight = runCycle(reason, requested, sessionGen);
    return inflight;
  }

  async function runCycle(reason: CloudSyncReason, requested: SyncTypes[] | undefined, gen: number) {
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

      const pending = pendingTypesOf();
      const progressOnly = reason === 'dirty' && !requested
        && pending.every(t => syncSettings.isInitialSyncDone(t) && syncSettings.getCursor(t) !== undefined)
        && enabledPending().every(op => !isStructureOp(op.op, op.type));
      const pullTypes = progressOnly
        ? []
        : requested
          ? enabled.filter(t => requested.includes(t) || pending.includes(t))
          : resolvePullTypes(reason, enabled, pending);
      clearPushTimers();

      if (pullTypes.length) {
        setPhase('Pulling', reason);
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
        setPhase('Merging', reason);
      }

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
      if (oversized.size) {
        const pending = peekPendingOps();
        const live = new Set(pending.map(op => op.clientMutationId));
        for (const id of oversized) {
          if (!live.has(id))
            oversized.delete(id);
        }
        const large = pending.find(op => syncSettings.isTypeEnabled(op.type) && oversized.has(op.clientMutationId || ''));
        if (large) {
          setPhase('Backoff');
          statusDetail.value = `${SYNC_TYPE_LABELS[large.type]}有单条数据超过 12 MB，已保留在本机，请缩小后再同步`;
          syncSettings.markSyncError(statusDetail.value);
          return false;
        }
      }
      setPhase('Idle');
      statusDetail.value = pullTypes.length ? '已同步' : '进度已上传';
      syncSettings.markSyncSuccess(pullTypes.length === enabled.length);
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
        inflight = undefined;
        if (pullAllPending && canSchedule())
          void syncCycle('lifecycle');
        else if (flushRequested && hasPendingOps() && canSchedule())
          void syncCycle('dirty');
        else if ((dirtyWhileInflight || hasPendingOps()) && canSchedule())
          scheduleFlush();
      }
    }
  }

  async function flushNow(): Promise<boolean> {
    if (inflight)
      flushRequested = true;
    return syncCycle('dirty');
  }

  // 切回前台时的拉取可能早于另一台设备提交进度。串行补查对应的收藏和历史，
  // 同时保留其他待上传类型的先拉后推顺序。
  async function refreshProgress(kind: keyof typeof progressTypes) {
    const gen = sessionGen;
    const types = progressTypes[kind];
    if (!canSchedule() || (typeof navigator !== 'undefined' && navigator.onLine === false))
      return false;
    if (!types.some(t => settings().isTypeEnabled(t)))
      return false;
    for (let running = inflight; running; running = inflight) {
      await running;
      if (gen !== sessionGen)
        return false;
    }
    if (gen !== sessionGen || !canSchedule())
      return false;
    return syncCycle('lifecycle', types);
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

    const hasStructure = enabledPending().some(op => isStructureOp(op.op, op.type));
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
        void flushNow();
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
    }, FOREGROUND_POLL_MS);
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
    oversized.clear();
    pullAllPending = false;
    inflight = undefined;
    flushRequested = false;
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
    refreshProgress,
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
