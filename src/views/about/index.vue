<script setup lang="ts">
import { getVersion } from '@tauri-apps/api/app';
import { openUrl } from '@tauri-apps/plugin-opener';
import { showFailToast, showSuccessToast, showToast } from 'vant';
import { onMounted, ref } from 'vue';
import AnnouncementListSheet from '@/components/announcement/AnnouncementListSheet.vue';
import ManagementPage from '@/components/ManagementPage.vue';
import { checkAndUpdate } from '@/utils/update';

const version = ref('');
const checking = ref(false);
const showAnnouncementSheet = ref(false);

async function openHomepage() {
  try {
    await openUrl('https://moshangwangluo.com');
  }
  catch {
    showFailToast('无法打开官网，请稍后重试');
  }
}

async function handleCheckUpdate() {
  if (checking.value)
    return;
  checking.value = true;
  try {
    const haveUpdate = await checkAndUpdate();
    if (haveUpdate === false)
      showSuccessToast('当前已是最新版本');
    else if (haveUpdate === undefined)
      showToast('当前平台暂不支持检查更新');
  }
  catch {
    showFailToast('检查更新失败，请稍后重试');
  }
  finally {
    checking.value = false;
  }
}

onMounted(async () => {
  try {
    version.value = `v${await getVersion()}`;
  }
  catch {
    version.value = '版本信息不可用';
  }
});
</script>

<template>
  <ManagementPage title="关于">
    <div class="media-options mx-auto max-w-md">
      <div class="flex flex-col items-center gap-2 py-8 text-sm text-[--van-text-color-2]">
        <img src="/wuji.png" width="76" height="76" alt="" class="rounded-2xl">
        <h1 class="media-page-title mt-1 text-[--van-text-color]">
          无极
        </h1>
        <p>轻巧的多媒体阅读与播放工具</p>
        <span class="select-text">{{ version || '正在读取版本…' }}</span>
      </div>
      <van-cell-group :border="false" class="overflow-hidden">
        <van-cell icon="upgrade" :title="checking ? '正在检查更新…' : '检查更新'" center :is-link="!checking" :clickable="!checking" @click="handleCheckUpdate">
          <template v-if="checking" #right-icon>
            <van-loading size="16" />
          </template>
        </van-cell>
        <van-cell icon="volume-o" title="公告" is-link @click="showAnnouncementSheet = true" />
        <van-cell icon="link-o" title="访问官网" :title-style="{ flex: '0 0 76px' }" value-class="text-[--van-text-color-2]" value="moshangwangluo.com" is-link @click="openHomepage" />
      </van-cell-group>
    </div>
    <AnnouncementListSheet v-model:show="showAnnouncementSheet" />
  </ManagementPage>
</template>
