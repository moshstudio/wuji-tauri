<script setup lang="ts">
import type { BookItem } from '@wuji-tauri/source-extension';
import type { BookSource } from '@/types';
import { WBookCard } from '@wuji-tauri/components';
import { storeToRefs } from 'pinia';
import MediaGrid from '@/components/grid/MediaGrid.vue';
import MPagination from '@/components/pagination/MPagination.vue';
import { useDisplayStore } from '@/store';

import { useSourceTabs } from './useSourceTabs';

const props = defineProps<{
  source: BookSource;
  toPage: (
    source: BookSource,
    pageNo?: number,
    type?: string,
    showLoading?: boolean,
  ) => Promise<any> | void;
  toDetail: (source: BookSource, item: BookItem) => void;
}>();
const displayStore = useDisplayStore();
const { paginationPosition } = storeToRefs(displayStore);

const { active, isTabLoading, load, changePage } = useSourceTabs(props);

function toDetail(item: BookItem) {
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
      <div
        v-if="
          (paginationPosition === 'top' || paginationPosition === 'both')
            && item.page
            && item.totalPage
            && item.totalPage > 1
        "
        class="pl-2 pt-1"
      >
        <MPagination
          :page-no="item.page"
          :page-count="item.totalPage"
          :to-page="(page: number) => changePage(index, page)"
        />
      </div>

      <van-loading v-if="isTabLoading(index)" class="p-2" size="24px" />
      <div
        v-else-if="!item.list?.length"
        class="p-4 text-center text-sm text-[var(--van-text-color-2)]"
      >
        暂无数据
      </div>
      <MediaGrid v-else kind="list">
        <WBookCard
          v-for="(book, bookIndex) in item.list"
          :key="source.item.id + bookIndex.toString() + book.id"
          :book="book"
          :click="toDetail"
        />
      </MediaGrid>

      <div
        v-if="
          (paginationPosition === 'bottom' || paginationPosition === 'both')
            && item.page
            && item.totalPage
            && item.totalPage > 1
        "
        class="pb-1 pl-2"
      >
        <MPagination
          :page-no="item.page"
          :page-count="item.totalPage"
          :to-page="(page: number) => changePage(index, page)"
        />
      </div>
    </van-tab>
  </van-tabs>

  <template v-else>
    <div
      v-if="
        (paginationPosition === 'top' || paginationPosition === 'both')
          && source.list.page
          && source.list.totalPage
          && source.list.totalPage > 1
      "
      class="flex pl-2 pt-1"
    >
      <MPagination
        :page-no="source.list.page"
        :page-count="source.list.totalPage"
        :to-page="(page: number) => changePage(0, page)"
      />
    </div>
    <MediaGrid kind="list">
      <WBookCard
        v-for="(book, bookIndex) in source.list.list"
        :key="source.item.id + bookIndex.toString() + book.id"
        :book="book"
        :click="toDetail"
      />
    </MediaGrid>
    <div
      v-if="
        (paginationPosition === 'bottom' || paginationPosition === 'both')
          && source.list.page
          && source.list.totalPage
          && source.list.totalPage > 1
      "
      class="flex pb-1 pl-2"
    >
      <MPagination
        :page-no="source.list.page"
        :page-count="source.list.totalPage"
        :to-page="(page: number) => changePage(0, page)"
      />
    </div>
  </template>
</template>

<style scoped lang="less"></style>
