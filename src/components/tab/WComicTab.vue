<script setup lang="ts">
import type { ComicItem } from '@wuji-tauri/source-extension';
import type { ComicSource } from '@/types';
import { WComicCard } from '@wuji-tauri/components';
import { storeToRefs } from 'pinia';
import MediaGrid from '@/components/grid/MediaGrid.vue';
import MPagination from '@/components/pagination/MPagination.vue';
import { useDisplayStore } from '@/store';

import { useSourceTabs } from './useSourceTabs';

const props = defineProps<{
  source: ComicSource;
  toPage: (
    source: ComicSource,
    pageNo?: number,
    type?: string,
    showLoading?: boolean,
  ) => Promise<any> | void;
  toDetail: (source: ComicSource, item: ComicItem) => void;
}>();
const displayStore = useDisplayStore();
const { paginationPosition } = storeToRefs(displayStore);

const { active, isTabLoading, load, changePage } = useSourceTabs(props);

function toDetail(item: ComicItem) {
  props.toDetail(props.source, item);
}
</script>

<template>
  <div v-if="!source.list" />

  <van-tabs
    v-else-if="Array.isArray(source.list)"
    v-model:active="active"
    shrink
    animated
    @change="(n) => load(n)"
  >
    <van-tab
      v-for="(item, index) in source.list"
      :key="`${source.item.id}-${item.type ?? index}`"
      :name="index"
      :title="item.type"
    >
      <van-row
        v-if="
          (paginationPosition === 'top' || paginationPosition === 'both')
            && item.page
            && item.totalPage
            && item.totalPage > 1
        "
        class="px-2 py-1"
      >
        <MPagination
          :page-no="item.page"
          :page-count="item.totalPage"
          :to-page="(page: number) => changePage(index, page)"
        />
      </van-row>
      <van-loading v-if="isTabLoading(index)" class="p-2" size="24px" />
      <div
        v-else-if="!item.list?.length"
        class="p-4 text-center text-sm text-[var(--van-text-color-2)]"
      >
        暂无数据
      </div>
      <MediaGrid v-else kind="list">
        <WComicCard
          v-for="(comic, comicIndex) in item.list"
          :key="source.item.id + comicIndex.toString() + comic.id"
          :comic="comic"
          :click="toDetail"
        />
      </MediaGrid>
      <van-row
        v-if="
          (paginationPosition === 'bottom' || paginationPosition === 'both')
            && item.page
            && item.totalPage
            && item.totalPage > 1
        "
        class="px-2 py-1"
      >
        <MPagination
          :page-no="item.page"
          :page-count="item.totalPage"
          :to-page="(page: number) => changePage(index, page)"
        />
      </van-row>
    </van-tab>
  </van-tabs>

  <template v-else>
    <van-row
      v-if="
        (paginationPosition === 'top' || paginationPosition === 'both')
          && source.list.page
          && source.list.totalPage
          && source.list.totalPage > 1
      "
    >
      <MPagination
        :page-no="source.list.page"
        :page-count="source.list.totalPage"
        :to-page="(page: number) => changePage(0, page)"
      />
    </van-row>
    <van-loading v-if="isTabLoading(0)" class="p-2" size="24px" />
    <div
      v-else-if="!source.list.list?.length"
      class="p-4 text-center text-sm text-[var(--van-text-color-2)]"
    >
      暂无数据
    </div>
    <MediaGrid v-else kind="list">
      <WComicCard
        v-for="(comic, comicIndex) in source.list.list"
        :key="source.item.id + comicIndex.toString() + comic.id"
        :comic="comic"
        :click="toDetail"
      />
    </MediaGrid>
    <van-row
      v-if="
        (paginationPosition === 'bottom' || paginationPosition === 'both')
          && source.list.page
          && source.list.totalPage
          && source.list.totalPage > 1
      "
    >
      <MPagination
        :page-no="source.list.page"
        :page-count="source.list.totalPage"
        :to-page="(page: number) => changePage(0, page)"
      />
    </van-row>
  </template>
</template>

<style scoped lang="less"></style>
