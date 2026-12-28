<script setup lang="ts">
import SearchField from '@/components/search/SearchField.vue';
import MSidebar from '@/components/sidebar/MSidebar.vue';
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
    <MSidebar />
    <SearchField
      v-model:value="value"
      v-model:search-histories="displayStore.searchHistories"
      :placeholder="`搜索${title}`"
      mobile
      :search="() => emit('search')"
    />
    <button class="media-tool" :aria-label="`${title}收藏`" :title="`${title}收藏`" @click="emit('showShelf')">
      <van-icon name="star-o" size="20" />
    </button>
  </header>
</template>

<style scoped lang="less">
.source-header {
  gap: 4px;
  padding-inline: 6px;
}

/* 输入区沿用 36px，透明留白和两侧按钮都可点按。 */
.source-header :deep(.media-tool) {
  --media-control-height: 44px;
}

.source-header :deep(.van-search) {
  --van-search-padding: 4px 0;
}
</style>
