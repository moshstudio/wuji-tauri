import type {
  MarketSource,
  SubscribeDetail,
  SubscribeItem,
  SubscribeSource,
} from '@/types';
import type { SubscribeSyncFlagItem, SubscribeTomb } from '@/utils/subscribeSyncMerge';
import * as fs from '@tauri-apps/plugin-fs';
import { useStorage } from '@vueuse/core';
import { fetch } from '@wuji-tauri/fetch';
import { MarketSourcePermission } from '@wuji-tauri/source-extension/enums';
import _ from 'lodash';
import pLimit from 'p-limit';
import { defineStore, storeToRefs } from 'pinia';
import {
  showConfirmDialog,
  showFailToast,
  showLoadingToast,
  showNotify,
  showSuccessToast,
  showToast,
} from 'vant';
import { computed, onMounted, ref, watch } from 'vue';
import { router } from '@/router';
import { SourceType } from '@/types';
import { SyncTypes } from '@/types/sync';
import { isMembershipOrderValid } from '@/types/user';
import { invalidateHomeRecommend } from '@/utils/homeRecommend';
import {
  canAccessExclusiveSource,
  isExclusiveMarketSource,
  isProOnlyMarketSource,
  normalizeMarketSourcePermissions,
} from '@/utils/marketSource';
import { formatSubscribeSourcesUpdateNotify, marketFailureReason } from '@/utils/subscribeSourceUpdate';
import {
  applySubscribeDelete,
  dropSubscribeTomb,
  upsertSubscribeTomb,
} from '@/utils/subscribeSyncMerge';
import { showVipDialog } from '@/utils/vip';
import { accountReady, currentAccountGuard, useAccountData, waitForAccount } from './accountData';
import { enqueueOp } from './cloudSyncOps';
import { useDisplayStore } from './displayStore';
import { useExtensionStore } from './extensionStore';
import { useServerStore } from './serverStore';
import { useSourceRuntime } from './sourceRuntime';
import { createKVStore } from './utils';

export const useSubscribeSourceStore = defineStore('subscribeSource', () => {
  const kvStorage = createKVStore('subscribeSourceStore');
  const storage = kvStorage.storage;

  const displayStore = useDisplayStore();
  const serverStore = useServerStore();
  const extensionStore = useExtensionStore();

  const subscribeSources = useAccountData<SubscribeSource[]>(
    SyncTypes.SubscribeSource,
    'subscribeSources',
    [],
    storage,
    1000,
  );

  const { getSource, removeSource, removeFromSource, addToSource, loadSubscribeSources }
    = useSourceRuntime(subscribeSources);

  const subscribeTombs = useAccountData<SubscribeTomb[]>(
    SyncTypes.SubscribeSource,
    'subscribeSyncTombs',
    [],
    storage,
    1000,
  );

  const getSubscribeTombs = (): SubscribeTomb[] => {
    return [...(subscribeTombs.value || [])];
  };

  const setSubscribeTombs = (tombs: SubscribeTomb[]) => {
    subscribeTombs.value = tombs;
  };

  const rememberSubscribeRemoved = (source: SubscribeSource) => {
    subscribeTombs.value = upsertSubscribeTomb(
      getSubscribeTombs(),
      applySubscribeDelete({
        local: source,
        sourceId: source.detail.id,
        incomingTs: Date.now(),
        tomb: getSubscribeTombs().find(t => t.sourceId === source.detail.id),
      }),
    );
  };

  const enqueueSubscribeContent = (source: SubscribeSource, reimport = false) => {
    const contentUpdatedAt = Date.now();
    (source as SubscribeSource & { contentUpdatedAt?: number }).contentUpdatedAt
      = contentUpdatedAt;
    enqueueOp({
      type: SyncTypes.SubscribeSource,
      op: 'upsertSubscribe',
      entityId: source.detail.id,
      payload: {
        ..._.cloneDeep(source),
        _sync: {
          intent: 'content',
          ...(reimport && { reimport: true }),
          contentUpdatedAt,
        },
      },
      clientUpdatedAt: contentUpdatedAt,
    });
  };

  const enqueueSubscribeFlags = (
    source: SubscribeSource,
    flagItems: SubscribeSyncFlagItem[],
  ) => {
    const flagsUpdatedAt = Date.now();
    const timedItems = flagItems.map(item => ({
      ...item,
      updatedAt: item.updatedAt || flagsUpdatedAt,
    }));
    const syncSource = source as SubscribeSource & {
      flagsUpdatedAt?: number;
      packDisableUpdatedAt?: number;
      flagItemTimes?: Record<string, number>;
      contentUpdatedAt?: number;
    };
    syncSource.flagsUpdatedAt = flagsUpdatedAt;
    syncSource.packDisableUpdatedAt = flagsUpdatedAt;
    const times = { ...(syncSource.flagItemTimes || {}) };
    for (const item of timedItems) {
      if (item.id)
        times[item.id] = item.updatedAt!;
    }
    syncSource.flagItemTimes = times;
    enqueueOp({
      type: SyncTypes.SubscribeSource,
      op: 'upsertSubscribe',
      entityId: source.detail.id,
      payload: {
        ..._.cloneDeep(source),
        _sync: {
          intent: 'flags',
          flagItems: timedItems,
          packDisable: source.disable,
          packDisableUpdatedAt: flagsUpdatedAt,
          flagsUpdatedAt,
          contentUpdatedAt: syncSource.contentUpdatedAt,
        },
      },
      clientUpdatedAt: flagsUpdatedAt,
    });
  };

  const addSubscribeSource = async (source: SubscribeSource, explicitImport = true) => {
    const index = subscribeSources.value.findIndex(
      item => item.detail.id === source.detail.id,
    );
    if (index !== -1) {
      subscribeSources.value[index] = source;
    }
    else {
      subscribeSources.value.push(source);
    }
    const reimport = explicitImport && index < 0 && getSubscribeTombs().some(t => t.sourceId === source.detail.id);
    if (reimport)
      setSubscribeTombs(dropSubscribeTomb(getSubscribeTombs(), source.detail.id));
    enqueueSubscribeContent(source, reimport);
  };

  const removeSubscribeSource = async (source: SubscribeSource) => {
    const index = subscribeSources.value.findIndex(
      s => s.detail.id === source.detail.id,
    );
    if (index !== -1) {
      rememberSubscribeRemoved(source);
      subscribeSources.value.splice(index, 1);
      loadSubscribeSources();
      enqueueOp({
        type: SyncTypes.SubscribeSource,
        op: 'removeSubscribe',
        entityId: source.detail.id,
        clientUpdatedAt: Date.now(),
      });
    }
  };

  const removeItemFromSubscribeSource = async (
    itemId: string,
    sourceId: string,
  ) => {
    const source = subscribeSources.value.find(s => s.detail.id === sourceId);
    if (source) {
      _.remove(source.detail.urls, item => item.id === itemId);
      loadSubscribeSources();
      enqueueSubscribeContent(source);
    }
  };

  const getSubscribeSource = (
    sourceId: string,
  ): SubscribeSource | undefined => {
    return subscribeSources.value.find(item => item.detail.id === sourceId);
  };

  const updateSubscribeSourceContent = async (
    source: SubscribeSource,
    sourceContent: {
      id: string;
      name?: string;
      code?: string;
    },
  ) => {
    const subscribeSource = getSubscribeSource(source.detail.id);
    if (subscribeSource) {
      const item = subscribeSource.detail.urls.find(
        item => item.id === sourceContent.id,
      );
      if (item) {
        if (sourceContent.name) {
          item.name = sourceContent.name;
        }
        if (sourceContent.code) {
          item.code = sourceContent.code;
          extensionStore.deleteSourceClass(item.id);
          invalidateHomeRecommend(item.id);
        }
        enqueueSubscribeContent(subscribeSource);
        return item;
      }
    }
  };

  const membershipAccess = ref({ isVip: false, isPro: false });

  const getMembershipAccess = async () => {
    const info = await serverStore.getPersistedUserInfo();
    const now = Date.now();
    const access = {
      isVip: isMembershipOrderValid(info?.vipMembershipPlan, now),
      isPro: isMembershipOrderValid(info?.proMembershipPlan, now),
    };
    membershipAccess.value = access;
    return access;
  };

  const getMembershipAccessSync = () => {
    const info = serverStore.userInfo;
    if (info) {
      const now = Date.now();
      return {
        isVip: isMembershipOrderValid(info.vipMembershipPlan, now),
        isPro: isMembershipOrderValid(info.proMembershipPlan, now),
      };
    }
    return membershipAccess.value;
  };

  const canEnableSubscribeSource = (source: SubscribeSource) => {
    return canAccessExclusiveSource(
      source.permissions,
      getMembershipAccessSync(),
    );
  };

  const promptExclusiveSource = (source: SubscribeSource) => {
    const proOnly = isProOnlyMarketSource(source.permissions);
    void showVipDialog(
      proOnly
        ? '这是 PRO 专属源，开通后可继续使用'
        : '这是会员专属源，开通 VIP 后可继续使用',
      '专属源',
    );
  };

  const assertCanEnableSource = (source: SubscribeSource): boolean => {
    if (canEnableSubscribeSource(source))
      return true;
    promptExclusiveSource(source);
    return false;
  };

  const persistSourcePermissions = (
    source: SubscribeSource,
    permissions: MarketSource['permissions'] | string[] | undefined,
    sync = true,
  ) => {
    const next = normalizeMarketSourcePermissions(permissions);
    if (_.isEqual(source.permissions || [], next))
      return false;
    source.permissions = next;
    if (sync)
      enqueueSubscribeContent(source);
    return true;
  };

  const isSourceFullyDisabled = (source: SubscribeSource) => {
    return (
      !!source.disable
      || (!!source.detail?.urls?.length
        && source.detail.urls.every(url => url.disable))
    );
  };

  const enforceExclusiveSourceAccess = async (notify = true) => {
    // token 过期时先走重新登录，登录结果出来前不要禁源
    if (!accountReady.value || serverStore.sessionExpired)
      return 0;
    const current = currentAccountGuard();
    const access = await getMembershipAccess();
    if (!current())
      return 0;
    const disabledNames: string[] = [];
    for (const source of subscribeSources.value) {
      if (!isExclusiveMarketSource(source.permissions))
        continue;
      if (canAccessExclusiveSource(source.permissions, access))
        continue;
      if (isSourceFullyDisabled(source))
        continue;
      source.detail?.urls.forEach((url) => {
        url.disable = true;
      });
      source.disable = true;
      if (notify) {
        enqueueSubscribeFlags(
          source,
          (source.detail?.urls || []).map(url => ({
            id: url.id,
            disable: true,
          })),
        );
      }
      disabledNames.push(source.detail?.name || '专属源');
    }
    if (disabledNames.length) {
      loadSubscribeSources();
      if (notify) {
        showNotify({
          type: 'warning',
          message: `已禁用 ${disabledNames.length} 个会员专属源，开通 VIP 后可再次启用`,
          duration: 3000,
        });
      }
    }
    return disabledNames.length;
  };

  const findCachedMarketSource = (id: string): MarketSource | undefined => {
    return (
      serverStore.marketSource?.data?.find(item => item._id === id)
      || serverStore.myMarketSources.find(item => item._id === id)
    );
  };

  const hydrateMarketSourcePermissions = async () => {
    const missing = subscribeSources.value.filter(
      source =>
        source.url === 'marketSource'
        && source.permissions == null,
    );
    if (!missing.length)
      return;
    const limit = pLimit(3);
    await Promise.all(
      missing.map(source =>
        limit(async () => {
          const cached = findCachedMarketSource(source.detail.id);
          const marketSource
            = cached
              || (await serverStore.getMarketSourceById(source.detail.id, {
                silent: true,
              }));
          if (marketSource)
            persistSourcePermissions(source, marketSource.permissions, false);
        }),
      ),
    );
  };

  const syncExclusiveSourceAccess = async (notify = true) => {
    await hydrateMarketSourcePermissions();
    return enforceExclusiveSourceAccess(notify);
  };

  const invalidateSourceItems = (items?: { id?: string }[]) => {
    for (const item of items || []) {
      if (item.id)
        invalidateHomeRecommend(item.id);
    }
  };

  const applySourceDisabled = (
    source: SubscribeSource,
    disable: boolean,
    items = source.detail?.urls || [],
  ) => {
    const flags = items.map(item => ({ id: item.id, disable }));
    // 单独恢复一个订阅项时，不能顺带启用停用期间新增的其他项。
    if (source.disable && !disable && items !== source.detail?.urls) {
      for (const other of source.detail?.urls || []) {
        if (!other.disable && !items.includes(other)) {
          other.disable = true;
          flags.push({ id: other.id, disable: true });
        }
      }
    }
    items.forEach((item) => {
      item.disable = disable;
    });
    source.disable = disable && (source.detail?.urls || []).every(item => item.disable);
    if (!disable)
      invalidateSourceItems(items);
    enqueueSubscribeFlags(source, flags);
  };

  const setSourceDisabled = (
    source: SubscribeSource,
    disable: boolean,
  ) => {
    if (!disable && !assertCanEnableSource(source))
      return false;
    applySourceDisabled(source, disable);
    return true;
  };

  const setAllSourcesDisabled = (disable: boolean) => {
    let changed = 0;
    let skippedExclusive = 0;
    for (const source of subscribeSources.value) {
      const urls = source.detail?.urls || [];
      const already = disable
        ? !!source.disable && urls.every(url => url.disable)
        : !source.disable && urls.every(url => !url.disable);
      if (already)
        continue;
      if (!disable && !canEnableSubscribeSource(source)) {
        skippedExclusive++;
        continue;
      }
      applySourceDisabled(source, disable);
      changed++;
    }
    if (changed)
      loadSubscribeSources();
    return { changed, skippedExclusive };
  };

  const setSubscribeItemDisabled = (
    source: SubscribeSource,
    item: SubscribeItem,
    disable: boolean,
  ) => {
    if (!disable && !assertCanEnableSource(source))
      return false;
    applySourceDisabled(source, disable, [item]);
    return true;
  };

  const disableSubscribeItems = (targets: ReadonlySet<SubscribeItem>) => {
    let changed = 0;
    for (const source of subscribeSources.value) {
      if (source.disable)
        continue;
      // 只处理仍属于当前订阅包的原始检测项，避免误禁用同 ID 的替换源。
      const items = (source.detail?.urls || []).filter(item => !item.disable && targets.has(item));
      if (items.length) {
        applySourceDisabled(source, true, items);
        changed += items.length;
      }
    }
    if (changed)
      loadSubscribeSources();
    return changed;
  };

  const enableSubscribeItemById = (sourceId: string, type?: SourceType): boolean => {
    for (const subscribe of subscribeSources.value) {
      const item = subscribe.detail?.urls?.find(u => u.id === sourceId && (!type || u.type?.toLowerCase() === type));
      if (item) {
        if (!setSubscribeItemDisabled(subscribe, item, false))
          return false;
        loadSubscribeSources();
        return true;
      }
    }
    return false;
  };

  const syncData = () => {
    return subscribeSources.value;
  };

  const loadSyncData = async (
    data: SubscribeSource[],
    options?: { applyAccessPolicy?: boolean },
  ) => {
    subscribeSources.value = data;
    if (options?.applyAccessPolicy !== false)
      await syncExclusiveSourceAccess(false);
    loadSubscribeSources();
  };

  const clearSubscribeSources = async () => {
    const now = Date.now();
    const tombs = getSubscribeTombs();
    for (const s of [...subscribeSources.value]) {
      rememberSubscribeRemoved(s);
      enqueueOp({
        type: SyncTypes.SubscribeSource,
        op: 'removeSubscribe',
        entityId: s.detail.id,
        clientUpdatedAt: now,
      });
    }
    const nextTombs = getSubscribeTombs();
    subscribeSources.value.splice(0);
    subscribeTombs.value = nextTombs.length ? nextTombs : tombs;
  };

  const isEmpty = computed(() => subscribeSources.value.length === 0);
  const isLoaded = ref(false);
  /** 首次启动「导入默认订阅源」等引导弹窗进行中，其它 overlay 应延后展示 */
  const startupDialogActive = ref(false);
  const isLoading = ref(false);
  let loadingPromise: Promise<void> | null = null;
  let waitLoadingToast: { close: () => void } | null = null;
  let waitLoadingUsers = 0;

  const _checkTs = useStorage('subscribeSourceUpdateCheckTs', 0);

  const addSubscribeSourceAction = async (
    url: string,
    raise: boolean = false,
  ): Promise<boolean> => {
    const current = currentAccountGuard();
    const t = displayStore.showToast();
    try {
      const subscribeResponse = await fetch(url);
      const res: SubscribeDetail = await subscribeResponse.json();
      const oldSource = getSubscribeSource(res.id);
      const source: SubscribeSource = {
        url,
        detail: {
          id: res.id,
          name: res.name,
          version: res.version,
          requireVersion: res.requireVersion,
          urls: [],
        },
        disable: oldSource?.disable || false,
      };
      for (const item of res.urls) {
        try {
          if (item.id) {
            extensionStore.deleteSourceClass(item.id);
          }
          const sc = await extensionStore.getSourceClass(item);
          if (!sc) {
            showToast(`添加 ${item.name} 订阅源失败`);
            continue;
          }
          item.id ||= sc.id || sc.hash;
          item.name ||= sc.name;
          item.code ||= sc.codeString;
          source.detail.urls.push(item);
        }
        catch (error) {
          showToast(`添加 ${item.name} 订阅源失败`);
        }
      }
      for (const item of source.detail.urls) {
        item.disable = source.disable || (oldSource?.detail.urls.find(s => s.id === item.id)?.disable ?? !!item.disable);
      }
      source.disable ||= !!source.detail.urls.length && source.detail.urls.every(item => item.disable);
      if (!current())
        return false;
      await addSubscribeSource(source, !oldSource);
      if (oldSource)
        invalidateSourceItems(source.detail.urls);
      // 仅同步已启用源到运行时，不拉取推荐内容（进入对应页面时再加载）
      loadSubscribeSources();
      return true;
    }
    catch (error) {
      showToast('添加订阅源失败');
      if (raise) {
        throw error;
      }
      return false;
    }
    finally {
      displayStore.closeToast(t);
    }
  };

  const addMarketSource = async (
    marketSource: MarketSource,
    onFailure?: (reason: string) => void,
  ): Promise<boolean> => {
    const current = currentAccountGuard();
    let needPermission = true;
    const { userInfo } = storeToRefs(serverStore);
    const permissions = normalizeMarketSourcePermissions(
      marketSource.permissions,
    );
    if (permissions.includes(MarketSourcePermission.NoLogin)) {
      needPermission = false;
    }
    else {
      if (
        permissions.includes(MarketSourcePermission.Login)
        && userInfo.value
      ) {
        needPermission = false;
      }
      if (
        permissions.includes(MarketSourcePermission.Vip)
        && serverStore.hasFeature('vip_market_source')
      ) {
        needPermission = false;
      }
      if (
        permissions.includes(MarketSourcePermission.Pro)
        && serverStore.hasFeature('vip_market_source')
        && serverStore.isPro
      ) {
        needPermission = false;
      }
    }
    if (needPermission) {
      if (!userInfo.value) {
        showConfirmDialog({
          title: '请登录',
          message: '请登录以访问此内容',
        }).then((action) => {
          if (action === 'confirm') {
            router.push({ name: 'Login' });
          }
        }).catch(() => {});
      }
      else {
        showVipDialog('请升级会员以访问此内容', '权限不足');
      }
      return false;
    }
    const t = showLoadingToast('导入中');
    try {
      const oldSource = getSubscribeSource(marketSource._id);
      const source: SubscribeSource = {
        url: 'marketSource',
        detail: {
          id: marketSource._id,
          name: marketSource.name,
          version: marketSource.version,
          urls: [],
        },
        disable: oldSource?.disable || false,
        permissions: normalizeMarketSourcePermissions(
          marketSource.permissions?.length
            ? marketSource.permissions
            : oldSource?.permissions,
        ),
      };
      const abortImport = (message: string) => {
        onFailure?.(message);
        showToast(message);
        return false;
      };
      for (const sourceContent of marketSource.sourceContents || []) {
        try {
          if (sourceContent._id) {
            extensionStore.deleteSourceClass(sourceContent._id);
          }
          let reason = '扩展加载失败';
          const sc = await extensionStore.getSourceClass(sourceContent, (message) => {
            reason = message;
          });
          if (!current())
            return false;
          if (!sc) {
            return abortImport(`${sourceContent.name}：${reason}`);
          }
          const item = {
            id: sc.id,
            name: sc.name,
            code: sc.codeString || sourceContent.code,
            type: sourceContent.type,
            url: sourceContent.url,
          };
          // 先写入订阅包；运行时注入与内容加载由 loadSubscribeSources / 页面懒加载负责
          source.detail.urls.push(item);
        }
        catch (error) {
          return abortImport(`添加 ${marketSource.name} 订阅源失败`);
        }
      }
      if (source.detail.urls.length === 0) {
        const message
          = (marketSource.sourceContents?.length ?? 0) > 0
            ? `添加 ${marketSource.name} 订阅源失败`
            : '该订阅包没有可导入的源';
        return abortImport(message);
      }
      for (const item of source.detail.urls) {
        item.disable = source.disable || (oldSource?.detail.urls.find(s => s.id === item.id)?.disable ?? !!item.disable);
      }
      source.disable ||= !!source.detail.urls.length && source.detail.urls.every(item => item.disable);
      if (!current())
        return false;
      await addSubscribeSource(source, !oldSource);
      if (oldSource)
        invalidateSourceItems(source.detail.urls);
      loadSubscribeSources();
      return true;
    }
    catch (error) {
      showToast('添加订阅源失败');
      return false;
    }
    finally {
      t.close();
    }
  };

  const localSourceId = 'localSource-wuji';

  const addLocalSubscribeSource = async (path: string): Promise<boolean> => {
    if (!path) {
      return false;
    }
    const current = currentAccountGuard();
    let content: string;
    try {
      content = await fs.readTextFile(path);
    }
    catch (error) {
      showFailToast(`读取文件失败:${String(error)}`);
      return false;
    }
    const oldSource = getSubscribeSource(localSourceId);
    const source: SubscribeSource = {
      url: '',
      detail: {
        id: localSourceId,
        name: '本地源',
        version: 1,
        urls: oldSource?.detail.urls || [],
      },
      disable: oldSource?.disable || false,
    };
    try {
      let sourceType: SourceType | undefined;
      const {
        loadBookExtensionString,
        loadComicExtensionString,
        loadPhotoExtensionString,
        loadSongExtensionString,
        loadVideoExtensionString,
      } = await import('@wuji-tauri/source-extension');
      let extensionClass: any;
      for (const [t, f] of [
        [SourceType.Photo, loadPhotoExtensionString],
        [SourceType.Book, loadBookExtensionString],
        [SourceType.Song, loadSongExtensionString],
        [SourceType.Comic, loadComicExtensionString],
        [SourceType.Video, loadVideoExtensionString],
      ] as const) {
        const c = f(String(content));
        if (c) {
          sourceType = t;
          extensionClass = c;
          break;
        }
      }
      if (!sourceType || !extensionClass) {
        showFailToast('导入失败，不支持的订阅源');
        return false;
      }
      const item = {
        id: extensionClass.id,
        name: extensionClass.name,
        type: sourceType,
        url: path,
        code: String(content),
      };
      const sc = await extensionStore.getSourceClass(item);
      if (!sc) {
        showToast(`添加 ${item.name} 源失败`);
        return false;
      }
      for (const existSource of subscribeSources.value) {
        if (existSource.detail.urls.find(item => item.id === sc.id)) {
          showFailToast(`${sc.name} 在 ${existSource.detail.name} 已存在`);
          return false;
        }
      }
      source.detail.urls.push(item);
      if (!current())
        return false;
      await addSubscribeSource(source, !oldSource);
      loadSubscribeSources();
      return true;
    }
    catch (error) {
      showToast('添加订阅源失败');
      return false;
    }
  };

  const updateSubscribeSources = async (
    source?: SubscribeSource,
    skipSameVersion = false,
  ) => {
    if (!subscribeSources.value.length) {
      showToast('请先添加订阅源');
      return;
    }
    await updateBatch(source ? [source] : [...subscribeSources.value], skipSameVersion);
  };

  async function updateBatch(targets: SubscribeSource[], skipSameVersion: boolean) {
    if (!targets.length)
      return;
    showLoadingToast({
      message: '正在更新订阅源',
      closeOnClick: true,
      closeOnClickOverlay: true,
    });
    const t = displayStore.showToast();
    const failed: string[] = [];
    let firstFailure = '';
    const skippedExclusive: string[] = [];
    const unavailable: string[] = [];

    const current = currentAccountGuard();
    const update = async (source: SubscribeSource) => {
      if (!current())
        return;
      const url = source.url;
      const sourceName = source.detail?.name || url;
      try {
        if (source.detail.id === localSourceId) {
          const success = await addLocalSubscribeSource(url);
          if (!success) {
            failed.push(url);
          }
        }
        else {
          if (url === 'marketSource') {
            const result = await serverStore.fetchMarketSourceById(
              source.detail.id,
              { silent: true },
            );
            if (!current())
              return;
            if (result.unavailable) {
              unavailable.push(sourceName);
              return;
            }
            const marketSource = result.source;
            if (!marketSource) {
              firstFailure ||= `${sourceName}：${marketFailureReason(result.status, result.errorMessage)}`;
              failed.push(sourceName);
              return;
            }
            persistSourcePermissions(source, marketSource.permissions);
            if (
              !canAccessExclusiveSource(
                marketSource.permissions,
                getMembershipAccessSync(),
              )
            ) {
              skippedExclusive.push(marketSource.name);
              return;
            }
            if (
              !(
                skipSameVersion
                && marketSource.version === source.detail.version
              )
            ) {
              const success = await addMarketSource(marketSource, (reason) => {
                firstFailure ||= `${sourceName}：${reason}`;
              });
              if (!success) {
                failed.push(marketSource.name);
              }
            }
          }
          else {
            const success = await addSubscribeSourceAction(url, true);
            if (!success) {
              failed.push(url);
            }
          }
        }
      }
      catch (error) {
        failed.push(sourceName);
      }
    };
    try {
      const limit = pLimit(3);
      await Promise.all(targets.map(item => limit(() => update(item))));
      if (!current())
        return;
      await enforceExclusiveSourceAccess(false);
      if (!current())
        return;
      loadSubscribeSources();

      const notify = formatSubscribeSourcesUpdateNotify({
        updatingOne: targets.length === 1,
        failed,
        unavailable,
        skippedExclusive,
      });
      showNotify({
        type: notify.type,
        message: firstFailure ? `${notify.message}\n${firstFailure}` : notify.message,
        duration: firstFailure ? 5000 : 2000,
      });
    }
    finally {
      displayStore.closeToast(t);
    }
  }

  const onLoaded = async () => {
    if (isLoaded.value) {
      return;
    }
    if (loadingPromise) {
      await loadingPromise;
      return;
    }
    loadingPromise = (async () => {
      isLoading.value = true;
      await waitForAccount();
      await enforceExclusiveSourceAccess();
      // 仅注入已启用源到运行时；推荐内容由各列表页首次进入时按需加载
      loadSubscribeSources();
      void syncExclusiveSourceAccess();

      // 存储尚未就绪时不要把「尚未 hydrate」当成没有源
      if (subscribeSources.value.length === 0) {
        startupDialogActive.value = true;
        void showConfirmDialog({
          title: '提示',
          message: '需要添加订阅源才能使用, \n是否立即导入默认订阅源？',
        })
          .then(async (action) => {
            if (action === 'confirm') {
              const source = await serverStore.getDefaultMarketSource();
              if (source) {
                const success = await addMarketSource(source);
                if (!success) {
                  showToast('请在订阅源市场手动导入');
                }
                else {
                  showSuccessToast('默认源已导入，可在订阅源市场添加更多');
                }
              }
              else if (!serverStore.sessionExpired) {
                await showConfirmDialog({
                  title: '默认订阅源暂不可用',
                  message: '可以前往订阅源市场，选择其他订阅包导入。',
                  confirmButtonText: '前往市场',
                  cancelButtonText: '稍后再说',
                });
                await router.push({ name: 'SourceMarket' });
              }
            }
          })
          .catch(() => {})
          .finally(() => {
            startupDialogActive.value = false;
          });
      }
      isLoaded.value = true;
    })().finally(() => {
      isLoading.value = false;
      loadingPromise = null;
    });
    await loadingPromise;
  };

  const updateSubscribeSourceFromServer = async () => {
    if (_checkTs.value + 1000 * 60 * 60 * 24 > Date.now()) {
      return;
    }
    _checkTs.value = Date.now();
    await onLoaded();
    await updateBatch(subscribeSources.value.filter(source => source.url === 'marketSource'), true);
    void syncExclusiveSourceAccess();
  };

  const waitForLoaded = async (
    timeoutMs = 10000,
    withLoading = true,
  ): Promise<boolean> => {
    if (isLoaded.value) {
      return true;
    }
    let loadingTimer: ReturnType<typeof setTimeout> | undefined;
    if (withLoading) {
      waitLoadingUsers += 1;
      loadingTimer = setTimeout(() => {
        if (!isLoaded.value && !waitLoadingToast) {
          waitLoadingToast = showLoadingToast({
            message: '正在加载订阅源...',
            duration: 0,
            closeOnClick: false,
            closeOnClickOverlay: false,
            forbidClick: true,
          });
        }
      }, 200);
    }

    try {
      const loadTask = onLoaded().then(() => isLoaded.value).catch(() => false);
      if (timeoutMs <= 0) {
        return await loadTask;
      }
      const timeoutTask = new Promise<boolean>((resolve) => {
        setTimeout(() => resolve(false), timeoutMs);
      });
      return await Promise.race([loadTask, timeoutTask]);
    }
    finally {
      if (loadingTimer) {
        clearTimeout(loadingTimer);
      }
      if (withLoading) {
        waitLoadingUsers = Math.max(0, waitLoadingUsers - 1);
        if (waitLoadingUsers === 0 && waitLoadingToast) {
          waitLoadingToast.close();
          waitLoadingToast = null;
        }
      }
    }
  };

  onMounted(() => {
    if (displayStore.autoUpdateSubscribeSource) {
      updateSubscribeSourceFromServer();
    }
    onLoaded();
  });

  watch(
    [
      () => accountReady.value,
      () => serverStore.isVip,
      () => serverStore.isPro,
      () => serverStore.userInfo,
    ],
    () => {
      if (!accountReady.value || !isLoaded.value)
        return;
      if (serverStore.sessionExpired)
        return;
      void syncExclusiveSourceAccess();
    },
  );

  watch(
    () => serverStore.sessionExpired,
    (expired, wasExpired) => {
      if (wasExpired && !expired && isLoaded.value)
        void syncExclusiveSourceAccess();
    },
  );

  return {
    storage,
    subscribeSources,
    addSubscribeSource,
    removeSubscribeSource,
    removeItemFromSubscribeSource,
    getSubscribeSource,
    updateSubscribeSourceContent,
    setSourceDisabled,
    setAllSourcesDisabled,
    setSubscribeItemDisabled,
    disableSubscribeItems,
    enableSubscribeItemById,
    canEnableSubscribeSource,
    assertCanEnableSource,
    clearSubscribeSources,
    syncData,
    loadSyncData,
    isEmpty,
    isLoaded,
    startupDialogActive,
    isLoading,
    onLoaded,
    waitForLoaded,
    getSource,
    removeSource,
    addSubscribeSourceAction,
    addMarketSource,
    addLocalSubscribeSource,
    updateSubscribeSources,
    addToSource,
    removeFromSource,
    loadSubscribeSources,
    localSourceId,
    getSubscribeTombs,
    setSubscribeTombs,
  };
});
