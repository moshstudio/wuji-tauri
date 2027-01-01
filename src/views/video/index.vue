<script setup lang="ts">
import type { VideoItem } from '@wuji-tauri/source-extension';
import type { VideoSource } from '@/types';
import type { VideoHistory } from '@/types/video';
import { hasTruncatedCovers } from '@wuji-tauri/source-extension/video/legacyCovers.ts';
import { storeToRefs } from 'pinia';
import { showConfirmDialog, showLoadingToast, showToast } from 'vant';
import { ref } from 'vue';
import PlatformSwitch from '@/components/platform/PlatformSwitch.vue';
import { useSourceSearch } from '@/hooks/useSourceSearch';
import AppVideoList from '@/layouts/app/video/VideoList.vue';
import DesktopVideoList from '@/layouts/desktop/video/VideoList.vue';
import { router } from '@/router';
import {
  useStore,
  useSubscribeSourceStore,
  useVideoShelfStore,
} from '@/store';
import { shouldLoadHomeRecommend } from '@/utils/homeRecommend';
import { ensureSource } from '@/utils/sourceAccess';
import { listAction } from '@/utils/sourceListRequest';

const store = useStore();
const videoShelfStore = useVideoShelfStore();
const subscribeStore = useSubscribeSourceStore();
const { videoHistory } = storeToRefs(videoShelfStore);
const { videoSources } = storeToRefs(store);

const searchValue = ref('');

const recommend = listAction(
  async (signal: AbortSignal, force: boolean = false) => {
    await Promise.all(
      videoSources.value.map(async (source) => {
        const cached = hasTruncatedCovers(source.item.id, source.list) ? undefined : source.list;
        if (!shouldLoadHomeRecommend(source.item.id, cached, force))
          return;
        if (signal.aborted)
          return;
        await store.videoRecommendList(source, 1, undefined, signal);
      }),
    );
  },
);

const search = useSourceSearch(videoSources, searchValue, recommend, {
  list: (source, text, signal) => store.videoSearch(source, text, 1, signal),
}, () => subscribeStore.waitForLoaded(10000, false));

const toPage = listAction(
  async (
    signal: AbortSignal,
    source: VideoSource,
    pageNo?: number,
    type?: string,
    showLoading = false,
  ) => {
    const toast = showLoading
      ? showLoadingToast({
          message: '加载中',
          duration: 0,
          closeOnClick: true,
          closeOnClickOverlay: false,
        })
      : null;
    try {
      if (!searchValue.value) {
        await store.videoRecommendList(source, pageNo, type, signal);
      }
      else {
        await store.videoSearch(source, searchValue.value, pageNo, signal);
      }
    }
    finally {
      toast?.close();
    }
  },
);
function toDetail(source: VideoSource, item: VideoItem) {
  router.push({
    name: 'VideoDetail',
    params: {
      videoId: item.id,
      sourceId: source.item.id,
    },
  });
}

async function hisrotyToVideo(video: VideoHistory) {
  const loaded = await subscribeStore.waitForLoaded();
  if (!loaded) {
    showToast('订阅源加载超时，请稍后重试');
    return;
  }
  const ensured = await ensureSource(video.video.sourceId, 'video');
  if (!ensured.ok)
    return;
  router.push({
    name: 'VideoDetail',
    params: {
      videoId: video.video.id,
      sourceId: video.video.sourceId,
    },
  });
}

function clearHistory(id?: string, sourceId?: string) {
  showConfirmDialog({
    title: '提示',
    message: id ? '移除此条历史？已开启的历史同步会同步删除记录。' : '清空本分类历史？已开启的历史同步会同步删除记录。',
    confirmButtonText: '确定',
    cancelButtonText: '取消',
  }).then((confirm) => {
    if (confirm === 'confirm') {
      videoShelfStore.clearVideoHistory(id, sourceId);
    }
  }).catch(() => {});
}

async function openBaseUrl(source: VideoSource) {
  const sc = await store.sourceClass(source.item);
  if (sc && sc.baseUrl) {
    // open(sc.baseUrl);
  }
}
</script>

<template>
  <PlatformSwitch>
    <template #app>
      <AppVideoList
        v-model:search-value="searchValue"
        :video-sources="videoSources"
        :video-history="videoHistory"
        :recommend="recommend"
        :search="search"
        :to-page="toPage"
        :to-detail="toDetail"
        :history-to-video="hisrotyToVideo"
        :clear-history="clearHistory"
        :open-base-url="openBaseUrl"
      />
    </template>
    <template #desktop>
      <DesktopVideoList
        v-model:search-value="searchValue"
        :video-sources="videoSources"
        :video-history="videoHistory"
        :recommend="recommend"
        :search="search"
        :to-page="toPage"
        :to-detail="toDetail"
        :history-to-video="hisrotyToVideo"
        :clear-history="clearHistory"
        :open-base-url="openBaseUrl"
      />
    </template>
  </PlatformSwitch>
</template>

<style scoped lang="less"></style>
