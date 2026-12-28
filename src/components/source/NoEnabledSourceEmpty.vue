<script setup lang="ts">
import { getSourceTypeTheme } from '@wuji-tauri/components';
import { storeToRefs } from 'pinia';
import { computed } from 'vue';
import ContentState from '@/components/ContentState.vue';
import { router } from '@/router';
import { useSubscribeSourceStore } from '@/store';

const props = defineProps<{
  type: string;
}>();

const subscribeStore = useSubscribeSourceStore();
const { isLoaded } = storeToRefs(subscribeStore);

const theme = computed(() => getSourceTypeTheme(props.type));
const description = computed(
  () => `还没有启用${theme.value.label}源`,
);

function goManage() {
  router.push({ name: 'SourceManage' });
}

function goMarket() {
  router.push({ name: 'SourceMarket', query: { type: props.type } });
}
</script>

<template>
  <ContentState v-if="!isLoaded" title="正在加载订阅源" loading />
  <ContentState v-else :title="description" :icon="theme.icon" action="管理订阅源" @action="goManage">
    <van-button type="primary" size="small" @click="goMarket">
      浏览订阅源市场
    </van-button>
  </ContentState>
</template>
