<script setup lang="ts">
import type { SyncTypes } from '@/types/sync';
import { storeToRefs } from 'pinia';
import { showFailToast, showSuccessToast } from 'vant';
import { computed, ref } from 'vue';
import ManagementPage from '@/components/ManagementPage.vue';
import { useCloudSyncScheduler, useCloudSyncSettings } from '@/store';
import { pendingSummary } from '@/store/cloudSyncOps';
import { ALL_SYNC_TYPES, SYNC_TYPE_LABELS } from '@/types/sync';
import { syncDescriptions, syncGroups } from '@/utils/manualSync';
import { showVipDialog } from '@/utils/vip';

const settings = useCloudSyncSettings();
const scheduler = useCloudSyncScheduler();
const { cloudSyncTypes, enableCloudSync } = storeToRefs(settings);
const { status, canUseSync, statusDetail } = storeToRefs(scheduler);
const pending = ref(false);
const syncing = computed(() => pending.value || status.value === 'syncing');
const count = computed(() => ALL_SYNC_TYPES.filter(isEnabled).length);
const disabled = computed(() => !canUseSync.value || syncing.value);
const hint = computed(() => {
  if (!canUseSync.value)
    return '开通会员后可管理同步数据';
  if (syncing.value)
    return status.value === 'syncing' && statusDetail.value ? statusDetail.value : '正在同步…';
  if (!enableCloudSync.value)
    return '开启后自动同步下方选中的数据';
  if (!count.value)
    return '请至少选择一项数据';
  if (status.value === 'error')
    return statusDetail.value || '同步失败，请重试';
  return '本地变更会自动上传，云端更新会同步到本机';
});

function isEnabled(type: SyncTypes) {
  return cloudSyncTypes.value?.[type] !== false;
}

async function syncNow() {
  if (disabled.value || !count.value || !enableCloudSync.value)
    return;
  pending.value = true;
  try {
    if (await scheduler.syncNow())
      showSuccessToast('同步完成');
    else
      showFailToast(statusDetail.value || '同步失败');
  }
  catch {
    showFailToast('同步失败，请稍后重试');
  }
  finally {
    pending.value = false;
  }
}
</script>

<template>
  <ManagementPage title="管理同步数据">
    <div class="media-options">
      <van-cell-group>
        <van-cell center title="自动同步" :label="hint">
          <template #right-icon>
            <van-switch v-if="canUseSync" v-model="enableCloudSync" aria-label="自动同步" :disabled="syncing" class="ml-3" />
            <van-button v-else type="primary" plain size="small" @click="showVipDialog('数据同步为会员功能，请先开通会员')">
              开通会员
            </van-button>
          </template>
        </van-cell>
      </van-cell-group>
      <p v-if="pendingSummary.total" class="px-1 text-xs leading-5 text-[--van-text-color-2]">
        本机待上传 {{ pendingSummary.total }} 条，含 {{ pendingSummary.removals }} 条删除。仅已开启的类别会上传。
      </p>
      <p v-if="!pendingSummary.saved" role="alert" class="px-1 text-sm text-[--van-danger-color]">
        待上传修改未能保存到本机，请保持应用打开并重试同步。
      </p>
      <section>
        <div class="option-heading">
          <h2>同步类型 <span class="ml-1 media-count">{{ count }} / {{ ALL_SYNC_TYPES.length }}</span></h2>
          <div class="flex gap-1">
            <button class="media-action" :disabled="disabled || count === ALL_SYNC_TYPES.length" @click="settings.setAllTypes(true)">
              全开
            </button>
            <button class="media-action" :disabled="disabled || !count" @click="settings.setAllTypes(false)">
              全关
            </button>
          </div>
        </div>
        <van-cell-group v-for="group in syncGroups" :key="group.title" :title="group.title" class="type-list">
          <van-cell v-for="type in group.types" :key="type" center :label="syncDescriptions[type]" :title="SYNC_TYPE_LABELS[type]">
            <template #right-icon>
              <van-switch
                :model-value="isEnabled(type)" :aria-label="SYNC_TYPE_LABELS[type]" :disabled="disabled"
                @update:model-value="value => settings.setTypeEnabled(type, value)"
              />
            </template>
          </van-cell>
        </van-cell-group>
      </section>
      <p class="px-1 text-xs leading-5 text-[--van-text-color-2]">
        关闭后暂停上传和下载，本地变更会在重新开启后同步。前台每 3 分钟检查一次云端更新，阅读和播放进度每 30 秒合并上传。
      </p>
      <van-button
        block type="primary" :loading="syncing" loading-text="同步中"
        :disabled="disabled || !enableCloudSync || !count" @click="syncNow"
      >
        立即同步
      </van-button>
    </div>
  </ManagementPage>
</template>
