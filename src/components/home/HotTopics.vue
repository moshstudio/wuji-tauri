<script setup lang="ts">
import { openUrl } from '@tauri-apps/plugin-opener';
import { fetchHotApi } from '@wuji-tauri/hot-api';
import { storeToRefs } from 'pinia';
import { showFailToast } from 'vant';
import { onMounted, ref } from 'vue';

import ContentState from '@/components/ContentState.vue';
import { useStore } from '@/store';

const store = useStore();
const { hotItems } = storeToRefs(store);

const active = ref(0);
const loading = ref(false);
async function openInBrowser(url: string) {
  try {
    await openUrl(url);
  }
  catch (error) {
    console.error('Failed to open link:', error);
    showFailToast('打开失败,请尝试重置默认浏览器');
  }
}
const error = ref(false);
async function loadHot() {
  if (loading.value)
    return;
  error.value = false;
  loading.value = true;
  try {
    hotItems.value = await fetchHotApi();
  }
  catch {
    error.value = true;
  }
  finally {
    loading.value = false;
  }
}
onMounted(() => {
  if (!hotItems.value.length)
    void loadHot();
});
</script>

<template>
  <div class="overflow-hidden rounded-xl bg-[--van-background-2]">
    <ContentState v-if="loading" title="正在加载热点" loading />
    <ContentState v-else-if="error || !hotItems.length" :error="error" :title="error ? '热点加载失败' : '暂无热点'" action="重新加载" @action="loadHot" />
    <van-tabs v-else v-model:active="active" swipeable>
      <van-tab v-for="item in hotItems" :key="item.title" :title="item.title">
        <van-cell-group>
          <van-cell
            v-for="entity in item.data"
            :key="entity.id"
            :title="entity.title"
            :label="entity.desc?.substring(0, 120)"
            class="van-haptics-feedback"
            @click="openInBrowser(entity.url)"
          >
            <template v-if="entity.cover" #value>
              <van-image
                width="10em"
                radius="4"
                fit="cover"
                position="left"
                :src="entity.cover"
                class="max-h-[100px]"
              />
            </template>
          </van-cell>
        </van-cell-group>
      </van-tab>
    </van-tabs>
  </div>
</template>

<style scoped lang="less">
:deep(.van-cell__title) {
  flex: 2;
}
</style>
