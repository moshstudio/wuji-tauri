<script setup lang="ts">
import type { VideoItem } from '@wuji-tauri/source-extension';
import type { VideoSource } from '@/types';
import type { VideoHistory } from '@/types/video';
import { storeToRefs } from 'pinia';
import { ref } from 'vue';
import AppPullRefresh from '@/components/AppPullRefresh.vue';
import MediaGrid from '@/components/grid/MediaGrid.vue';
import PosterCard from '@/components/grid/PosterCard.vue';
import MHeader from '@/components/header/MHeader.vue';
import RecentActivity from '@/components/RecentActivity.vue';
import SearchStatus from '@/components/search/SearchStatus.vue';
import SourceLoading from '@/components/search/SourceLoading.vue';
import NoEnabledSourceEmpty from '@/components/source/NoEnabledSourceEmpty.vue';
import SourceHistory from '@/components/source/SourceHistory.vue';
import MVideoTab from '@/components/tab/MVideoTab.vue';
import { router } from '@/router';
import { useDisplayStore } from '@/store';

const props = defineProps<{
  videoSources: VideoSource[];
  videoHistory: VideoHistory[];
  recommend: (force?: boolean) => void;
  search: (keyword: string) => Promise<void>;
  toPage: (source: VideoSource, pageNo?: number, type?: string, showLoading?: boolean) => void;
  toDetail: (source: VideoSource, item: VideoItem) => void;
  historyToVideo: (video: VideoHistory) => void;
  clearHistory: (id?: string, sourceId?: string) => void;
  openBaseUrl: (item: VideoSource) => void;
}>();

const searchValue = defineModel<string>('searchValue', { required: true });

const displayStore = useDisplayStore();
const { showViewHistory } = storeToRefs(displayStore);

const isRefreshing = ref(false);
async function onRefresh() {
  isRefreshing.value = true;
  try {
    await props.search(searchValue.value);
  }
  finally {
    isRefreshing.value = false;
  }
}
</script>

<template>
  <div class="media-page relative flex h-full w-full flex-col">
    <MHeader
      v-model:value="searchValue"
      title="视频"
      @search="() => props.search(searchValue)"
      @show-shelf="
        () => {
          router.push({ name: 'VideoShelf' });
        }
      "
    />
    <SearchStatus />
    <AppPullRefresh
      v-model="isRefreshing"
      v-remember-scroll data-source-scroll
      :head-height="100"
      class="video-main-container main flex h-full w-full grow flex-col overflow-y-auto overflow-x-hidden"
      @refresh="onRefresh"
    >
      <RecentActivity v-if="!searchValue && showViewHistory && videoHistory.length" kind="video" @resume="(id, sourceId) => historyToVideo(videoHistory.find(h => h.video.id === id && h.video.sourceId === sourceId)!)" />
      <van-collapse v-model="displayStore.videoCollapse" class="source-sections" :border="false">
        <SourceHistory
          v-show="!searchValue && showViewHistory && videoHistory.length"
          :count="videoHistory.length" @clear="clearHistory()"
        >
          <MediaGrid kind="video">
            <div
              v-for="(video, videoHistoryIndex) in videoHistory"
              :key="`${video.video.sourceId}_${video.video.id}_${videoHistoryIndex}`"
              class="relative"
            >
              <PosterCard kind="video" :item="video.video" @click="historyToVideo(video)" />
              <button
                aria-label="移除历史记录" class="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white"
                @click.stop="clearHistory(video.video.id, video.video.sourceId)"
              >
                <van-icon name="cross" />
              </button>
            </div>
          </MediaGrid>
        </SourceHistory>
        <SourceLoading kind="video" />
        <NoEnabledSourceEmpty v-if="!videoSources.length" type="video" />
        <div
          v-for="(item, sourceIndex) in videoSources"
          :key="`${item.item.id}_${sourceIndex}`"
        >
          <van-collapse-item
            v-show="
              item.list && !(!Array.isArray(item.list) && !item.list?.list)
            "
            :name="sourceIndex + item.item.id"
            :title="item.item.name"
          >
            <MVideoTab :source="item" :to-page="toPage" :to-detail="toDetail" />
          </van-collapse-item>
        </div>
      </van-collapse>
      <van-back-top bottom="60" right="10">
        <van-icon name="arrow-up" aria-label="返回顶部" />
      </van-back-top>
    </AppPullRefresh>
  </div>
</template>

<style scoped lang="less">
:deep(.van-sticky--fixed) span {
  background-color: var(--van-background-2);
  opacity: 0.5;
}
</style>
