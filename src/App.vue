<script setup lang="ts">
import { syncUserIdOf } from '@wuji-tauri/sync';
import { storeToRefs } from 'pinia';
import { allowMultipleToast, showConfirmDialog } from 'vant';
import { nextTick, onMounted, ref, watch } from 'vue';
import ExistingDownloadSheet from '@/components/download/ExistingDownloadSheet.vue';
import PlayingSongList from '@/components/list/PlayingSongList.vue';
import { useNavigationKeys } from '@/hooks/useNavigationKeys';
import { useDisplayStore, useServerStore, useSettingStore, useStore } from '@/store';
import { accountReady, switchAccount } from '@/store/accountData';
import { useBackStore } from '@/store/backStore';
import { bindCloudSyncSession, claimLegacySession } from '@/store/cloudSyncOps';
import { useCloudSyncScheduler } from '@/store/cloudSyncScheduler';
import { useCloudSyncSettings } from '@/store/cloudSyncSettings';
import { useSubscribeSourceStore } from '@/store/subscribeSourceStore';
import { checkAndUpdate } from '@/utils/update';
import RouterView from '@/views/tabbar/RouterView.vue';
import { router } from './router';

allowMultipleToast();

useStore();
useBackStore();
const displayStore = useDisplayStore();
const settings = useSettingStore();
const lastPage = displayStore.routerCurrPath;
const serverStore = useServerStore();
const cloudSyncSettings = useCloudSyncSettings();
const cloudSyncScheduler = useCloudSyncScheduler();
const { isAndroid, isDark } = storeToRefs(displayStore);
useNavigationKeys();

onMounted(async () => {
  // 初始化路径
  await nextTick();
  const start = settings.startupPage;
  const tabs = displayStore.tabBarPages.filter(p => p.enable);
  const preferred = tabs.find(p => p.name === start);
  const hiddenHome = (lastPage === '/' || lastPage === '/home') && !tabs.some(p => p.name === 'Home');
  const page = preferred || (hiddenHome && tabs[0]);
  await router.replace(page ? { name: page.name } : lastPage);
  cloudSyncScheduler.bindLifecycle();
  cloudSyncScheduler.checkAndFlush();
});

onMounted(async () => {
  await nextTick();
  try {
    await checkAndUpdate();
  }
  catch (error) {
    console.warn('checkAndUpdate error', error);
  }
});

const sessionLoaded = ref(false);
const loadFailed = ref(false);
let generation = 0;
let binding = false;

async function loadAccount() {
  const current = ++generation;
  const userId = syncUserIdOf(serverStore.userInfo);
  binding = true;
  loadFailed.value = false;
  bindCloudSyncSession();
  cloudSyncSettings.bindUser(undefined);
  cloudSyncScheduler.onSessionChanged();
  try {
    await switchAccount(userId, async () => {
      return await showConfirmDialog({
        title: '导入游客数据？',
        message: `将本机游客的收藏、历史和订阅源复制到 ${serverStore.userInfo?.email}。启用自动同步后，这些数据会上传到该账号。`,
        confirmButtonText: '复制到账号',
        cancelButtonText: '保持分开',
      }).then(() => true, () => false);
    });
    if (current !== generation)
      return;
    cloudSyncSettings.bindUser(userId);
    bindCloudSyncSession(userId);
    binding = false;
    useSubscribeSourceStore().loadSubscribeSources();
    cloudSyncScheduler.checkAndFlush();
  }
  catch (error) {
    if (current === generation)
      loadFailed.value = true;
    console.error('读取账号数据失败', error);
  }
}

// 等待登录信息恢复，避免冷启动时将原有数据误分配给游客。
void serverStore.getPersistedUserInfo().then(() => nextTick()).then(() => {
  claimLegacySession(syncUserIdOf(serverStore.userInfo));
  sessionLoaded.value = true;
});

// 公告按账号和会员身份筛选，等本地会话恢复后再发起首次请求。
watch(
  [
    sessionLoaded,
    () => serverStore.accessToken,
    () => serverStore.userInfo?._id,
    () => serverStore.userInfo?.vipMembershipPlan?._id,
    () => serverStore.userInfo?.proMembershipPlan?._id,
  ],
  ([loaded]) => {
    if (loaded)
      void serverStore.fetchAnnouncements();
  },
);

watch(
  () => sessionLoaded.value ? syncUserIdOf(serverStore.userInfo) || null : undefined,
  loadAccount,
  { flush: 'sync' },
);

watch(() => serverStore.hasFeature('cloud_sync'), () => {
  if (binding)
    return;
  cloudSyncScheduler.onSessionChanged();
  cloudSyncScheduler.checkAndFlush();
});

watch(
  [
    () => cloudSyncSettings.enableCloudSync,
    () => cloudSyncSettings.cloudSyncTypes,
  ],
  () => {
    if (binding || !accountReady.value)
      return;
    cloudSyncScheduler.onSessionChanged();
    cloudSyncScheduler.checkAndFlush();
  },
  { flush: 'sync' },
);
</script>

<template>
  <van-config-provider
    :theme="isDark ? 'dark' : 'light'"
    class="h-full w-full overflow-hidden bg-[--van-background]"
    :class="isAndroid ? 'hide-vertical-scrollbar' : 'not-mobile-scrollbar'"
  >
    <van-button v-if="loadFailed" @click="loadAccount">
      账号数据加载失败，点击重试
    </van-button>
    <template v-else-if="accountReady">
      <RouterView />
      <PlayingSongList v-model:show="displayStore.showSongPlayingList" />
      <ExistingDownloadSheet />
    </template>
  </van-config-provider>
</template>

<style scoped lang="less"></style>
