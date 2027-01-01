<script setup lang="ts">
import type { ComicItem } from '@wuji-tauri/source-extension';
import type { ComicSource } from '@/types';
import { MComicCard } from '@wuji-tauri/components';
import { storeToRefs } from 'pinia';
import ContentState from '@/components/ContentState.vue';
import MediaGrid from '@/components/grid/MediaGrid.vue';
import MediaSkeleton from '@/components/grid/MediaSkeleton.vue';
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
      :key="source.item.id + index.toString() + item.type"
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
      <MediaSkeleton v-if="isTabLoading(index) && !item.list?.length" label="正在加载分类" />
      <ContentState v-else-if="!item.list?.length" title="暂无内容" action="重新加载" @action="load(index)" />
      <MediaGrid v-else kind="list">
        <MComicCard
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
    <ContentState v-if="!source.list.list.length" title="暂无内容" action="重新加载" @action="changePage(0, 1)" />
    <MediaGrid v-else kind="list">
      <MComicCard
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
