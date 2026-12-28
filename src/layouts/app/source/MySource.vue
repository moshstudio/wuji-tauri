<script setup lang="ts">
import type { MarketSource } from '@wuji-tauri/source-extension';
import type { TagProps } from 'vant';
import { MyMarketSourceCard } from '@wuji-tauri/components';
import AppPullRefresh from '@/components/AppPullRefresh.vue';
import ContentState from '@/components/ContentState.vue';
import MNavBar from '@/components/header/MNavBar.vue';

defineProps<{
  sources?: MarketSource[];
  refresh: () => void;
  permissionText: (source: MarketSource) => string | undefined;
  permissionStyle: (source: MarketSource) => Partial<TagProps> | undefined;
  createSource: () => void;
  onClick: (source: MarketSource) => void;
  showMoreOptions: (source: MarketSource) => void;
}>();

const isFreshing = defineModel<boolean>('isFreshing');
</script>

<template>
  <div class="media-page relative flex h-full w-full flex-col">
    <MNavBar title="我创建的订阅源" right-text="创建" :click-right="createSource" />
    <AppPullRefresh
      v-model="isFreshing"
      class="flex w-full flex-grow flex-col overflow-y-auto bg-[--van-background-2] px-[--media-gutter]"
      @refresh="refresh"
    >
      <ContentState v-if="sources && !sources.length" icon="apps-o" title="还没有创建订阅源" action="创建订阅源" @action="createSource" />
      <div v-else class="my-sources">
        <MyMarketSourceCard
          v-for="source in sources"
          :key="source._id"
          :source="source"
          :click="() => onClick(source)"
          :permission-text="permissionText"
          :permission-style="permissionStyle"
          :show-more-options="showMoreOptions"
        />
      </div>
    </AppPullRefresh>
  </div>
</template>

<style scoped>
.my-sources {
  max-width: 1080px;
  margin: auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
  column-gap: 36px;
}
</style>
