<script setup lang="ts">
import { invoke } from '@tauri-apps/api/core';
import { storeToRefs } from 'pinia';
import { showFailToast, showSuccessToast } from 'vant';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import PlatformSwitch from '@/components/platform/PlatformSwitch.vue';
import { useAndroidOverlayBack } from '@/composables/useAndroidOverlayBack';
import AppSetting from '@/layouts/app/setting/index.vue';
import DesktopSetting from '@/layouts/desktop/setting/index.vue';
import { useDisplayStore, useDownloadStore, useSettingStore, useStore } from '@/store';
import { bytesToSize } from '@/utils';

const store = useStore();
const displayStore = useDisplayStore();
const settingStore = useSettingStore();
const { isDark } = storeToRefs(displayStore);
const {
  songAutoSwitchSource,
  showViewHistory,
  autoUpdateSubscribeSource,
  paginationPosition,
  enableAutostart,
  closeAction,
} = storeToRefs(settingStore);

const cacheNames = { music: '音乐和封面', chapters: '书籍章节' };
type CacheCategory = keyof typeof cacheNames;
type CacheUsage = Record<CacheCategory, number | null>;
const router = useRouter();
const downloads = useDownloadStore();
const showCache = ref(false);
const clearing = ref(false);
const selected = ref<CacheCategory[]>([]);
const sizes = ref<CacheUsage>();
const downloadsReady = ref(false);
const selectedSize = computed(() => {
  if (!selected.value.length || !sizes.value || selected.value.some(key => sizes.value?.[key] == null))
    return '';
  return bytesToSize(selected.value.reduce((sum, key) => sum + (sizes.value?.[key] || 0), 0));
});
useAndroidOverlayBack(showCache, () => {
  if (!clearing.value)
    showCache.value = false;
});
const downloadBytes = computed(() => downloads.tasks.reduce((sum, task) => sum + (task.id.includes('_sub_') ? 0 : task.downloadedSize || 0), 0));

let scanId = 0;
async function openCache() {
  const scan = ++scanId;
  showCache.value = true;
  sizes.value = undefined;
  downloadsReady.value = false;
  selected.value = [];
  void downloads.loadTasks().then(() => {
    if (scan === scanId)
      downloadsReady.value = true;
  }).catch(() => {});
  const usage = await invoke<CacheUsage>('cache_usage').catch(() => ({ music: null, chapters: null }));
  if (scan === scanId)
    sizes.value = usage;
}

function sizeLabel(category: CacheCategory) {
  if (!sizes.value)
    return '正在统计';
  const size = sizes.value[category];
  return size == null ? '无法统计' : bytesToSize(size);
}

async function removeSelected() {
  if (!selected.value.length || clearing.value)
    return;
  clearing.value = true;
  try {
    const failed = await store.clearCache([...selected.value]);
    if (!failed.length) {
      showCache.value = false;
      showSuccessToast('所选缓存已清除');
    }
    else {
      showFailToast(`${failed.map(k => cacheNames[k]).join('、')}未清除，请重试`);
      await openCache();
      selected.value = failed;
    }
  }
  catch {
    showFailToast('缓存清除失败，请重试');
  }
  finally {
    clearing.value = false;
  }
}

function openStorage(name: 'OfflineBooks' | 'DownloadManager') {
  if (clearing.value)
    return;
  showCache.value = false;
  void router.push({ name });
}

const showConfirmClearData = ref(false);

function clearData() {
  showConfirmClearData.value = true;
}
</script>

<template>
  <PlatformSwitch>
    <template #app>
      <AppSetting
        v-model:is-dark="isDark"
        v-model:show-history="showViewHistory"
        v-model:song-auto-switch-source="songAutoSwitchSource"
        v-model:auto-update-subscribe-source="autoUpdateSubscribeSource"
        v-model:pagination-position="paginationPosition"
        v-model:enable-autostart="enableAutostart"
        v-model:close-action="closeAction"
        :clear-cache="openCache"
        :clear-data="clearData"
      />
    </template>
    <template #desktop>
      <DesktopSetting
        v-model:is-dark="isDark"
        v-model:show-history="showViewHistory"
        v-model:song-auto-switch-source="songAutoSwitchSource"
        v-model:auto-update-subscribe-source="autoUpdateSubscribeSource"
        v-model:pagination-position="paginationPosition"
        v-model:enable-autostart="enableAutostart"
        v-model:close-action="closeAction"
        :clear-cache="openCache"
        :clear-data="clearData"
      />
    </template>
    <van-dialog
      v-model:show="showConfirmClearData" title="清空本地数据？"
      message="将退出登录，清除本机所有账号及游客的订阅源、收藏和书架、历史、设置、同步备份及缓存。未同步的修改将丢失，下载文件会保留。此操作无法撤销。"
      show-cancel-button confirm-button-text="确认清空" confirm-button-color="var(--van-danger-color)"
      teleport="body" @confirm="store.clearData"
    />
    <van-popup
      v-model:show="showCache" class="media-sheet" round position="bottom" teleport="body" safe-area-inset-bottom
      :close-on-click-overlay="!clearing" :closeable="!clearing"
    >
      <div class="media-options p-4">
        <h3 class="media-title text-center">
          管理缓存
        </h3>
        <van-checkbox-group v-model="selected" :disabled="clearing">
          <van-cell
            v-for="(name, key) in cacheNames" :key="key" :title="name" :value="sizeLabel(key)" center :clickable="!clearing"
            @click="!clearing && (selected = selected.includes(key) ? selected.filter(k => k !== key) : [...selected, key])"
          >
            <template #right-icon>
              <van-checkbox :name="key" :aria-label="name" class="ml-3" @click.stop />
            </template>
          </van-cell>
        </van-checkbox-group>
        <div>
          <van-cell
            title="离线书库" label="按书清理已缓存章节" :is-link="!clearing"
            @click="openStorage('OfflineBooks')"
          />
          <van-cell
            title="下载管理" label="按任务记录估算" :value="downloadsReady ? bytesToSize(downloadBytes) : '查看任务'"
            :is-link="!clearing" @click="openStorage('DownloadManager')"
          />
        </div>
        <p class="px-1 text-xs leading-5 text-[--van-text-color-2]">
          清除后需联网重新加载。下载文件、收藏、阅读进度和同步备份会保留。
        </p>
        <van-button type="primary" block :loading="clearing" loading-text="正在清除" :disabled="!selected.length" @click="removeSelected">
          清除所选缓存{{ selectedSize ? ` · ${selectedSize}` : '' }}
        </van-button>
      </div>
    </van-popup>
  </PlatformSwitch>
</template>

<style scoped lang="less"></style>
