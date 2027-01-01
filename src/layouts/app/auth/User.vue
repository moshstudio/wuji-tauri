<script lang="ts" setup>
import type { UserInfo } from '@/types/user';
import { useNow } from '@vueuse/core';
import { storeToRefs } from 'pinia';
import { showFailToast } from 'vant';
import { computed, ref } from 'vue';
import AppPullRefresh from '@/components/AppPullRefresh.vue';
import ProButton from '@/components/button/ProButton.vue';
import VipButton from '@/components/button/VipButton.vue';
import ContentState from '@/components/ContentState.vue';
import ManagementPage from '@/components/ManagementPage.vue';
import { router } from '@/router';
import { useCloudSyncScheduler, useCloudSyncSettings } from '@/store';
import { pendingSummary } from '@/store/cloudSyncOps';
import { isMembershipOrderValid } from '@/types/user';
import { showPromptDialog } from '@/utils/usePromptDialog';
import { showVipDialog } from '@/utils/vip';

const props = defineProps<{
  userInfo?: UserInfo;
  showTaichiTrailNotice: boolean;
  getUserInfo: () => Promise<void>;
  updateUserInfo: (
    userInfo: Partial<Omit<UserInfo, 'uuid' | 'email' | 'isVerified'>>,
  ) => Promise<void>;
  resetPassword: () => void;
  logout: () => void;
  clickEmail: () => void;
}>();

const cloudSyncSettings = useCloudSyncSettings();
const cloudSyncScheduler = useCloudSyncScheduler();
const { enableCloudSync, lastCheckedAt, lastSyncError } = storeToRefs(cloudSyncSettings);
const { status, statusDetail, canUseSync } = storeToRefs(cloudSyncScheduler);

const now = useNow({ interval: 1000 });
const isRefreshing = ref(false);
const manualSync = ref(false);
const syncing = computed(() => manualSync.value || status.value === 'syncing');
const canStart = computed(() => cloudSyncSettings.enabledTypes().length > 0);
const syncMessage = computed(() => {
  if (!canUseSync.value)
    return '开通会员后可使用云同步';
  if (syncing.value)
    return status.value === 'syncing' && statusDetail.value ? statusDetail.value : '同步中…';
  if (!enableCloudSync.value)
    return '开启自动同步后可立即同步';
  if (!canStart.value)
    return '请在管理同步数据中选择至少一项';
  if (status.value === 'error')
    return lastSyncError.value || statusDetail.value || '同步失败';
  return statusDetail.value || '等待同步';
});

async function onRefresh() {
  if (isRefreshing.value)
    return;
  isRefreshing.value = true;
  try {
    await props.getUserInfo();
  }
  catch {
    showFailToast('刷新失败，请稍后重试');
  }
  finally {
    isRefreshing.value = false;
  }
}

async function updateName() {
  const name = await showPromptDialog({
    title: '修改昵称',
    message: '请输入新的昵称',
    defaultValue: props.userInfo?.name,
    confirmText: '保存',
  });
  if (name && name !== props.userInfo?.name)
    await props.updateUserInfo({ name });
}

async function onSyncNow() {
  if (syncing.value || !requireCloudSync() || !canStart.value)
    return;
  manualSync.value = true;
  try {
    if (!await cloudSyncScheduler.syncNow())
      showFailToast(lastSyncError.value || '同步未完成，请稍后重试');
  }
  catch {
    showFailToast('同步失败，请稍后重试');
  }
  finally {
    manualSync.value = false;
  }
}

function requireCloudSync(): boolean {
  if (canUseSync.value)
    return true;
  if (!props.userInfo?.email) {
    showFailToast('请先登录');
    return false;
  }
  showVipDialog('数据同步为会员功能\n请先开通会员');
  return false;
}

function goSyncPage(name: 'ManageSync' | 'SyncToServer' | 'SyncFromServer') {
  if (!requireCloudSync())
    return;
  router.push({ name });
}
</script>

<template>
  <ManagementPage
    v-remember-scroll="'.overflow-y-auto'"
    title="个人中心" :right-text="userInfo ? (isRefreshing ? '刷新中…' : '刷新') : ''" @action="onRefresh"
  >
    <ContentState v-if="!userInfo" icon="user-circle-o" title="请先登录" action="登录" @action="router.push({ name: 'Login' })" />
    <AppPullRefresh v-else :model-value="isRefreshing" @refresh="onRefresh">
      <div class="profile">
        <van-notice-bar
          v-if="showTaichiTrailNotice" mode="link" text="太极用户免费领会员"
          @click="router.push({ name: 'TaiChiFreeTrail' })"
        />
        <div class="sections">
          <van-cell-group :border="false">
            <div class="flex items-center gap-3 py-4">
              <van-image v-if="userInfo.photo" round width="48" height="48" fit="cover" class="shrink-0" :src="userInfo.photo" />
              <van-icon v-else name="user-circle-o" size="48" color="var(--van-primary-color)" />
              <div class="min-w-0 flex-1">
                <button class="media-title -ml-2 flex min-h-9 max-w-full items-center gap-2 px-2" aria-label="修改昵称" @click="updateName">
                  <span class="truncate">{{ userInfo.name || '设置昵称' }}</span>
                  <van-icon name="edit" color="var(--van-primary-color)" />
                </button>
                <div class="mt-1 flex items-center gap-1 text-xs text-[--van-text-color-2]">
                  <van-icon :name="userInfo.isVerified ? 'passed' : 'warning-o'" :color="userInfo.isVerified ? 'var(--van-success-color)' : 'var(--van-warning-color)'" />
                  {{ userInfo.isVerified ? '邮箱已验证' : '邮箱未验证' }}
                </div>
              </div>
            </div>
            <van-cell title="邮箱" center :title-style="{ flex: '0 0 54px' }">
              <span class="select-text break-all text-[--van-text-color-2]">{{ userInfo.email || '未绑定' }}</span>
              <template v-if="userInfo.email" #right-icon>
                <button class="media-action" aria-label="复制邮箱" @click="clickEmail">
                  <van-icon name="description" size="18" />
                </button>
              </template>
            </van-cell>
            <van-cell title="会员中心" center is-link @click="router.push({ name: 'VipDetail' })">
              <div class="flex justify-end gap-2">
                <VipButton :is-vip="isMembershipOrderValid(userInfo.vipMembershipPlan, now.getTime())" />
                <ProButton :is-pro="isMembershipOrderValid(userInfo.proMembershipPlan, now.getTime())" />
              </div>
            </van-cell>
            <van-cell title="重置密码" is-link @click="resetPassword" />
          </van-cell-group>
          <van-cell-group :border="false">
            <van-cell center>
              <template #title>
                <h2 class="media-title">
                  云同步
                </h2>
              </template>
              <template #label>
                <div role="status" class="break-words" :class="{ 'text-[--van-danger-color]': canUseSync && enableCloudSync && status === 'error' }">
                  {{ syncMessage }}
                </div>
                <div v-if="canUseSync">
                  {{ lastCheckedAt ? `上次检查云端 ${new Date(lastCheckedAt).toLocaleString()}` : '尚未检查云端' }}
                </div>
                <div v-if="pendingSummary.total">
                  待上传 {{ pendingSummary.total }} 条，含删除 {{ pendingSummary.removals }} 条
                </div>
                <div v-if="!pendingSummary.saved" role="alert" class="text-[--van-danger-color]">
                  待上传修改未能保存到本机，请勿退出应用。
                </div>
              </template>
              <template #right-icon>
                <van-button class="ml-3 shrink-0" size="small" type="primary" plain :loading="syncing" :disabled="canUseSync && !canStart" @click="onSyncNow">
                  {{ canUseSync ? '立即同步' : '开通会员' }}
                </van-button>
              </template>
            </van-cell>
            <van-cell title="自动同步" center>
              <template #right-icon>
                <van-switch v-model="enableCloudSync" aria-label="自动同步" :disabled="!canUseSync" />
              </template>
            </van-cell>
            <van-cell title="管理同步数据" is-link @click="goSyncPage('ManageSync')" />
            <van-cell title="手动上传" is-link @click="goSyncPage('SyncToServer')" />
            <van-cell title="手动下载" is-link @click="goSyncPage('SyncFromServer')" />
          </van-cell-group>
        </div>
        <van-button block color="var(--van-background-2)" @click="logout">
          <span class="text-[--van-danger-color]">退出登录</span>
        </van-button>
      </div>
    </AppPullRefresh>
  </ManagementPage>
</template>

<style scoped>
.profile, .sections {
  display: grid;
  gap: var(--media-gap);
  grid-template-columns: minmax(0, 1fr);
}
.profile {
  --van-cell-horizontal-padding: 0;
  --van-cell-label-color: var(--van-text-color-2);
  max-width: 960px;
  margin: auto;
}
.profile :is(.van-cell-group, .van-button--block, .van-notice-bar) {
  overflow: hidden;
  border-radius: var(--media-radius);
}
.sections > .van-cell-group { border-bottom: 1px solid var(--van-border-color); border-radius: 0; }
.profile :deep(.van-cell__title) { min-width: 0; }
@media (min-width: 800px) {
  .sections { column-gap: 56px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
