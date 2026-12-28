<script setup lang="ts">
import SearchField from '@/components/search/SearchField.vue';
import { useDisplayStore } from '@/store';

defineProps<{ title: string }>();
const emit = defineEmits<{
  (e: 'search'): void;
  (e: 'showShelf'): void;
}>();
const value = defineModel<string>('value', {
  required: true,
});
const displayStore = useDisplayStore();
</script>

<template>
  <header class="source-header">
    <h1 class="media-page-title shrink-0">
      {{ title }}
    </h1>
    <SearchField
      v-model:value="value"
      v-model:search-histories="displayStore.searchHistories"
      :placeholder="`搜索${title}`"
      :search="() => emit('search')"
    />
    <button class="media-action" :aria-label="`${title}收藏`" :title="`${title}收藏`" @click="emit('showShelf')">
      <van-icon name="star-o" size="20" />
      <span class="hidden sm:inline">收藏</span>
    </button>
  </header>
</template>

<style scoped lang="less"></style>
