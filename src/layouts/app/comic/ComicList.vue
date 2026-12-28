<script setup lang="ts">
import type { ComicItem } from '@wuji-tauri/source-extension';
import type { ComicSource } from '@/types';
import type { ComicHistory } from '@/types/comic';
import { MComicCard } from '@wuji-tauri/components';
import { storeToRefs } from 'pinia';
import { ref } from 'vue';
import AppPullRefresh from '@/components/AppPullRefresh.vue';
import MediaGrid from '@/components/grid/MediaGrid.vue';
import MHeader from '@/components/header/MHeader.vue';
import RecentActivity from '@/components/RecentActivity.vue';
import SearchStatus from '@/components/search/SearchStatus.vue';
import SourceLoading from '@/components/search/SourceLoading.vue';
import NoEnabledSourceEmpty from '@/components/source/NoEnabledSourceEmpty.vue';
import SourceHistory from '@/components/source/SourceHistory.vue';
import MComicTab from '@/components/tab/MComicTab.vue';
import { router } from '@/router';
import { useDisplayStore } from '@/store';

const props = defineProps<{
  comicSources: ComicSource[];
  comicHistory: ComicHistory[];
  recommend: (force?: boolean) => void;
  search: (keyword: string) => Promise<void>;
  toPage: (source: ComicSource, pageNo?: number, type?: string, showLoading?: boolean) => void;
  toDetail: (source: ComicSource, item: ComicItem) => void;
  historyToComic: (comic: ComicHistory) => void;
  clearHistory: (id?: string, sourceId?: string) => void;
  openBaseUrl: (item: ComicSource) => void;
}>();

const searchValue = defineModel('searchValue', { type: String, default: '' });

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
      title="漫画"
      @search="() => search(searchValue)"
      @show-shelf="
        () => {
          router.push({ name: 'ComicShelf' });
        }
      "
    />
    <SearchStatus />
    <AppPullRefresh
      v-model="isRefreshing"
      v-remember-scroll data-source-scroll
      :head-height="100"
      class="main min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
      @refresh="onRefresh"
    >
      <RecentActivity v-if="!searchValue && showViewHistory && comicHistory.length" kind="comic" @resume="(id, sourceId) => historyToComic(comicHistory.find(h => h.comic.id === id && h.comic.sourceId === sourceId)!)" />
      <van-collapse v-model="displayStore.comicCollapse" class="source-sections" :border="false">
        <SourceHistory
          v-show="!searchValue && showViewHistory && comicHistory.length"
          :count="comicHistory.length" @clear="clearHistory()"
        >
          <MediaGrid kind="list">
            <div
              v-for="(comic, comicIndex) in comicHistory"
              :key="`${comic.comic.sourceId}_${comic.comic.id}_${comicIndex}`"
              class="relative"
            >
              <MComicCard
                :comic="comic.comic"
                :click="() => historyToComic(comic)"
              />
              <button
                aria-label="移除历史记录" class="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white"
                @click.stop="clearHistory(comic.comic.id, comic.comic.sourceId)"
              >
                <van-icon name="cross" />
              </button>
            </div>
          </MediaGrid>
        </SourceHistory>
        <SourceLoading kind="list" />
        <NoEnabledSourceEmpty v-if="!comicSources.length" type="comic" />
        <div
          v-for="(item, sourceIndex) in comicSources"
          :key="`${item.item.id}_${sourceIndex}`"
        >
          <van-collapse-item
            v-show="
              item.list && !(!Array.isArray(item.list) && !item.list?.list)
            "
            :name="sourceIndex + item.item.id"
            :title="item.item.name"
          >
            <MComicTab :source="item" :to-page="toPage" :to-detail="toDetail" />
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
