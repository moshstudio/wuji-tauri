<script setup lang="ts">
import type { PhotoSource } from '@/types';
import { debounce } from 'lodash';
import { storeToRefs } from 'pinia';
import { showLoadingToast } from 'vant';
import { ref } from 'vue';
import PlatformSwitch from '@/components/platform/PlatformSwitch.vue';
import { useSourceSearch } from '@/hooks/useSourceSearch';
import AppPhotoList from '@/layouts/app/photo/PhotoList.vue';
import DesktopPhotoList from '@/layouts/desktop/photo/PhotoList.vue';
import { useStore, useSubscribeSourceStore } from '@/store';
import { shouldLoadHomeRecommend } from '@/utils/homeRecommend';
import { listAction } from '@/utils/sourceListRequest';

const store = useStore();
const subscribeStore = useSubscribeSourceStore();
const { photoSources } = storeToRefs(store);

const searchValue = ref('');

const recommend = listAction(
  async (signal: AbortSignal, force: boolean = false) => {
    await Promise.all(
      photoSources.value.map(async (source) => {
        if (!shouldLoadHomeRecommend(source.item.id, source.list, force))
          return;
        if (signal.aborted)
          return;
        await store.photoRecommendList(source, 1, signal);
      }),
    );
  },
);

const search = useSourceSearch(photoSources, searchValue, recommend, {
  list: (source, text, signal) => store.photoSearchList(source, text, 1, signal),
}, () => subscribeStore.waitForLoaded(10000, false));

const pageChange = debounce(
  listAction(
    async (signal: AbortSignal, source: PhotoSource, pageNo: number) => {
      const toast = showLoadingToast({
        message: '加载中',
        duration: 0,
        closeOnClick: true,
        closeOnClickOverlay: false,
      });
      if (!searchValue.value) {
        await store.photoRecommendList(source, pageNo, signal);
      }
      else {
        await store.photoSearchList(source, searchValue.value, pageNo, signal);
      }
      toast.close();
    },
  ),
  500,
);
async function openBaseUrl(source: PhotoSource) {
  const sc = await store.sourceClass(source.item);
  if (sc && sc.baseUrl) {
    // open(sc.baseUrl);
  }
}
</script>

<template>
  <PlatformSwitch>
    <template #app>
      <AppPhotoList
        v-model:search-value="searchValue"
        :photo-sources="photoSources"
        :search="search"
        :to-page="pageChange"
        :open-base-url="openBaseUrl"
        :recommend="recommend"
      />
    </template>
    <template #desktop>
      <DesktopPhotoList
        v-model:search-value="searchValue"
        :photo-sources="photoSources"
        :search="search"
        :to-page="pageChange"
        :open-base-url="openBaseUrl"
        :recommend="recommend"
      />
    </template>
  </PlatformSwitch>
</template>

<style scoped lang="less"></style>
