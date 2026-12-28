<script setup lang="ts">
import type { PhotoSource } from '@/types';
import { storeToRefs } from 'pinia';
import { ref } from 'vue';
import AppPullRefresh from '@/components/AppPullRefresh.vue';
import MediaGrid from '@/components/grid/MediaGrid.vue';
import PosterCard from '@/components/grid/PosterCard.vue';
import MHeader from '@/components/header/MHeader.vue';
import MPagination from '@/components/pagination/MPagination.vue';
import SearchStatus from '@/components/search/SearchStatus.vue';
import SourceLoading from '@/components/search/SourceLoading.vue';
import NoEnabledSourceEmpty from '@/components/source/NoEnabledSourceEmpty.vue';
import { router } from '@/router';
import { useDisplayStore } from '@/store';

const props = defineProps<{
  photoSources: PhotoSource[];
  recommend: (force?: boolean) => void;
  search: (keyword: string) => Promise<void>;
  toPage: (source: PhotoSource, pageNo: number) => void;
  openBaseUrl: (item: PhotoSource) => void;
}>();
const searchValue = defineModel<string>('searchValue', {
  required: true,
});
const displayStore = useDisplayStore();
const { paginationPosition } = storeToRefs(displayStore);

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
      title="图片"
      @search="() => props.search(searchValue)"
      @show-shelf="
        () => {
          router.push({ name: 'PhotoShelf' });
        }
      "
    />
    <SearchStatus />
    <AppPullRefresh
      v-model="isRefreshing"
      v-remember-scroll data-source-scroll
      :head-height="100"
      class="photo-main-container main flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden h-full w-full"
      @refresh="onRefresh"
    >
      <van-collapse v-model="displayStore.photoCollapse" class="source-sections" :border="false">
        <SourceLoading kind="photo" />
        <NoEnabledSourceEmpty v-if="!photoSources.length" type="photo" />
        <div v-for="(item, index) in photoSources" :key="item.item.id">
          <van-collapse-item
            v-if="!!item.list?.list.length"
            v-show="item.list"
            :name="index + item.item.id"
            :title="item.item.name"
          >
            <div
              v-if="
                (paginationPosition === 'top'
                  || paginationPosition === 'both')
                  && item.list
                  && item.list.totalPage
              "
              class="flex flex-nowrap px-2"
            >
              <MPagination
                :page-no="item.list.page"
                :page-count="item.list.totalPage"
                :to-page="(page) => toPage(item, page)"
              />
            </div>
            <MediaGrid kind="photo">
              <template
                v-for="photo in item.list?.list"
                :key="item.item.id + photo.id"
              >
                <PosterCard
                  kind="photo"
                  :item="photo" @click="router.push({ name: 'PhotoDetail', params: { id: photo.id, sourceId: photo.sourceId } })"
                />
              </template>
            </MediaGrid>
            <div
              v-if="
                (paginationPosition === 'bottom'
                  || paginationPosition === 'both')
                  && item.list
                  && item.list.totalPage
              "
              class="flex flex-nowrap px-2"
            >
              <MPagination
                :page-no="item.list.page"
                :page-count="item.list.totalPage"
                :to-page="(page) => toPage(item, page)"
              />
            </div>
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
