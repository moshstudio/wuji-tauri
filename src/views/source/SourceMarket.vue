<script setup lang="ts">
import type { MarketSource } from '@wuji-tauri/source-extension';
import type { MarketQuery } from '@/utils/marketFilters';
import { storeToRefs } from 'pinia';
import { showFailToast, showSuccessToast } from 'vant';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import MarketSourceDetail from '@/components/dialog/MarketSourceDetail.vue';
import PlatformSwitch from '@/components/platform/PlatformSwitch.vue';
import AppSourceMarket from '@/layouts/app/source/SourceMarket.vue';
import DesktopSourceMarket from '@/layouts/desktop/source/SourceMarket.vue';
import { router } from '@/router';
import { useServerStore, useStore, useSubscribeSourceStore } from '@/store';
import { createMarketLoader, marketCategories } from '@/utils/marketFilters';

const store = useStore();
const serverStore = useServerStore();
const subscribeStore = useSubscribeSourceStore();

const { marketSource } = storeToRefs(serverStore);
const sortType = ref<MarketQuery['sort']>('thumbsUp');
const searchValue = ref('');
const category = ref(marketCategories.find(c => c.value === router.currentRoute.value.query.type)?.value || '');
const importState = ref<MarketQuery['state']>('all');
const imported = computed(() => new Set(subscribeStore.subscribeSources.map(s => s.detail.id)));
const isFreshing = ref(false);
const pending = ref(false);
const failed = ref(false);
const showDetailSheet = ref(false);
const showDetailSource = ref<MarketSource>();

const loadPage = createMarketLoader(serverStore);
let timer: ReturnType<typeof setTimeout> | undefined;
let request: AbortController | undefined;
let requestedPage = 1;

function cancel() {
  clearTimeout(timer);
  request?.abort();
}

async function toPage(page = 1, refresh = false) {
  cancel();
  requestedPage = page;
  request = new AbortController();
  const { signal } = request;
  failed.value = false;
  pending.value = true;
  try {
    const result = await loadPage({
      keyword: searchValue.value,
      category: category.value,
      state: importState.value,
      sort: sortType.value,
    }, page, imported.value, signal, refresh);
    if (!signal.aborted) {
      marketSource.value = result;
      failed.value = !result;
    }
  }
  catch {
    if (!signal.aborted)
      failed.value = true;
  }
  finally {
    if (!signal.aborted) {
      isFreshing.value = false;
      pending.value = false;
    }
  }
}

watch([searchValue, category, importState, sortType], ([text], [oldText]) => {
  cancel();
  requestedPage = 1;
  failed.value = false;
  pending.value = true;
  if (text.trim() && text !== oldText)
    timer = setTimeout(() => void toPage(), 300);
  else
    void toPage();
});

watch(imported, () => {
  if (importState.value !== 'all')
    void toPage(pending.value ? requestedPage : marketSource.value?.page || 1);
});

onBeforeUnmount(cancel);

function isImported(source: MarketSource) {
  return imported.value.has(source._id);
}

const importing = ref(new Set<string>());
const returnTo = ref<{ name: string; label: string }>();

async function onImport(source: MarketSource) {
  if (importing.value.has(source._id))
    return;
  if (isImported(source)) {
    router.push({ name: 'SourceManage' });
    return;
  }
  importing.value.add(source._id);
  try {
    if (!await store.addMarketSource(source))
      return;
    showSuccessToast(`已导入 ${source.name}`);
    const from = marketCategories.find(c => c.value === router.currentRoute.value.query.type);
    if (from?.value && source.sourceContents?.some(item => item.type === from.value)) {
      const name = from.value[0].toUpperCase() + from.value.slice(1);
      if (router.hasRoute(name))
        returnTo.value = { name, label: from.text };
    }
  }
  catch {
    showFailToast('导入失败，请稍后重试');
  }
  finally {
    importing.value.delete(source._id);
  }
}

async function onLike(source: MarketSource) {
  await serverStore.likeMarketSource(source);
}

function onShowDetail(source: MarketSource) {
  showDetailSource.value = source;
  showDetailSheet.value = true;
}

onMounted(() => {
  toPage();
});
</script>

<template>
  <PlatformSwitch>
    <template #app>
      <AppSourceMarket
        v-model:is-freshing="isFreshing"
        v-model:search-value="searchValue"
        v-model:category="category"
        v-model:import-state="importState"
        v-model:sort-type="sortType"
        :pending="pending"
        :failed="failed"
        :retry="() => toPage(requestedPage, true)"
        :source="marketSource"
        :importing="importing"
        :to-page="toPage"
        :is-imported="isImported"
        :on-import="onImport"
        :on-like="onLike"
        :show-detail="onShowDetail"
      />
    </template>
    <template #desktop>
      <DesktopSourceMarket
        v-model:is-freshing="isFreshing"
        v-model:search-value="searchValue"
        v-model:category="category"
        v-model:import-state="importState"
        v-model:sort-type="sortType"
        :pending="pending"
        :failed="failed"
        :retry="() => toPage(requestedPage, true)"
        :source="marketSource"
        :importing="importing"
        :to-page="toPage"
        :is-imported="isImported"
        :on-import="onImport"
        :on-like="onLike"
        :show-detail="onShowDetail"
      />
    </template>
    <van-button
      v-if="returnTo" class="!fixed bottom-8 left-1/2 z-10 -translate-x-1/2 shadow-lg"
      round type="primary" size="small" @click="router.replace({ name: returnTo.name })"
    >
      返回{{ returnTo.label }}并加载推荐
    </van-button>
    <MarketSourceDetail
      v-model:show="showDetailSheet"
      :source="showDetailSource"
    />
  </PlatformSwitch>
</template>

<style scoped lang="less"></style>
