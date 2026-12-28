<script setup lang="ts">
import type { MarketSource } from '@wuji-tauri/source-extension';
import type { MarketPage, MarketQuery } from '@/utils/marketFilters';
import { MarketSourceCard } from '@wuji-tauri/components';
import { computed } from 'vue';
import AppPullRefresh from '@/components/AppPullRefresh.vue';
import CompactDropdown from '@/components/CompactDropdown.vue';
import ContentState from '@/components/ContentState.vue';
import ManagementPage from '@/components/ManagementPage.vue';
import MPagination from '@/components/pagination/MPagination.vue';
import { router } from '@/router';
import { filterMarketPage, importOptions, marketCategories } from '@/utils/marketFilters';
import { permissionStyle, permissionText } from '@/utils/marketSource';

const props = defineProps<{
  source?: MarketPage;
  pending: boolean;
  failed: boolean;
  retry: () => void;
  importing: Set<string>;
  toPage: (pageNo?: number, refresh?: boolean) => void;
  showDetail: (source: MarketSource) => void;
  isImported: (source: MarketSource) => boolean;
  onImport: (source: MarketSource) => void;
  onLike: (source: MarketSource) => void;
}>();
const sortType = defineModel<MarketQuery['sort']>('sortType', { required: true });
const sortOptions = [
  { text: '点赞最多', value: 'thumbsUp' },
  { text: '最新发布', value: 'createdAt' },
];
const searchValue = defineModel<string>('searchValue', { default: '' });
const isFreshing = defineModel<boolean>('isFreshing', { default: false });
const category = defineModel<string>('category', { required: true });
const importState = defineModel<MarketQuery['state']>('importState', { required: true });
const filtered = computed(() => {
  const data = props.source?.data || [];
  if (props.source?.supportsFilters)
    return data;
  return filterMarketPage(data, searchValue.value, category.value, importState.value, props.isImported);
});

const hasFilters = computed(() => !!(category.value || importState.value !== 'all' || searchValue.value));

function resetFilters() {
  category.value = '';
  importState.value = 'all';
  searchValue.value = '';
}
</script>

<template>
  <ManagementPage
    v-remember-scroll="'.overflow-y-auto'" title="订阅源市场" right-text="我的"
    :reset-on="JSON.stringify([category, importState, searchValue, sortType, source?.page])"
    @action="router.push({ name: 'SourceMy' })"
  >
    <template #tools>
      <van-tabs v-model:active="category" shrink :ellipsis="false">
        <van-tab v-for="item in marketCategories" :key="item.value" :name="item.value" :title="item.value ? item.text : '全部'" />
      </van-tabs>
      <div class="filters">
        <van-search v-model="searchValue" maxlength="80" placeholder="搜索订阅包或源名称" aria-label="搜索订阅包" @search="toPage()" />
        <CompactDropdown v-model="importState" label="导入状态" :options="importOptions" class="h-9 bg-[--media-field]" />
        <CompactDropdown v-model="sortType" label="排序方式" :options="sortOptions" class="h-9 bg-[--media-field]" />
        <button class="media-action" aria-label="刷新市场" title="刷新市场" :disabled="pending" @click="toPage(1, true)">
          <van-icon name="replay" size="18" />
        </button>
      </div>
    </template>
    <AppPullRefresh v-model="isFreshing" class="min-h-[55vh] pb-16" @refresh="toPage(1, true)">
      <div v-if="!pending && !failed && source" class="mb-2 flex flex-wrap items-center gap-2 text-xs text-[--van-text-color-2]">
        <span class="media-count mr-auto" role="status">{{ source.supportsFilters ? `共 ${source.total} 个订阅包` : `仅筛选本页 · 匹配 ${filtered.length} / ${source.data.length}` }}</span>
        <button v-if="hasFilters" class="media-action" @click="resetFilters">
          清除筛选
        </button>
        <MPagination v-if="source.totalPages > 1" :page-no="source.page" :page-count="source.totalPages" :to-page="page => toPage(page)" />
      </div>
      <ContentState v-if="pending" title="正在查询订阅包" loading />
      <ContentState v-else-if="failed" title="订阅包加载失败" error action="重新加载" @action="retry" />
      <ContentState
        v-else-if="!filtered.length" :title="hasFilters ? '没有匹配的订阅包' : '暂无订阅包'"
        :hint="source && !source.supportsFilters && source.totalPages > 1 ? '当前服务只支持本页筛选，可尝试翻页。' : undefined"
        :action="hasFilters ? '清除筛选' : ''" @action="resetFilters"
      />
      <div v-else class="packages">
        <MarketSourceCard
          v-for="s in filtered" :key="s._id" :source="s"
          :is-imported="isImported(s)" :importing="importing.has(s._id)" :on-import="onImport"
          :click="showDetail" :permission-text="permissionText" :permission-style="permissionStyle" :on-like="onLike"
        />
      </div>
    </AppPullRefresh>
  </ManagementPage>
</template>

<style scoped>
.filters { display:grid; grid-template-columns:minmax(0, 440px) 104px 104px 36px; gap:var(--media-space); margin-top:var(--media-space); }
.packages { display:grid; column-gap: 36px; grid-template-columns:repeat(auto-fill,minmax(min(100%, 340px),1fr)); }
@media (max-width: 570px) {
  .filters { grid-template-columns:minmax(0,1fr) minmax(0,1fr) 36px; }
  .filters :deep(.van-search) { grid-column:1 / -1; max-width:none; }
}
</style>
