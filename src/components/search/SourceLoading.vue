<script setup lang="ts">
import { computed, inject } from 'vue';
import MediaSkeleton from '@/components/grid/MediaSkeleton.vue';
import { searchKey } from '@/hooks/useSourceSearch';

defineProps<{ kind: 'list' | 'photo' | 'video' | 'song' }>();
const status = inject(searchKey, null);
const label = computed(() => {
  if (status?.recommendation.value === 'loading')
    return '正在加载推荐';
  const entries = status?.entries.value;
  if (entries?.some(item => item.state === 'loading') && !entries.some(item => item.state === 'matches'))
    return '正在获取搜索结果';
  return '';
});
</script>

<template>
  <MediaSkeleton v-if="label" :label="label" :kind="kind" class="min-h-0 overflow-hidden" />
</template>
