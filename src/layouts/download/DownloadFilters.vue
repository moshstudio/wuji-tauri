<script setup lang="ts">
import { inject } from 'vue';
import CompactDropdown from '@/components/CompactDropdown.vue';
import { DownloadManagerKey } from '@/composables/useDownloadManager';

const { keyword, category, getCategoryTheme } = inject(DownloadManagerKey)!;
const categories = [
  { text: '全部分类', value: '' },
  ...['Book', 'Comic', 'Video', 'Music', 'Image'].map(value => ({ text: getCategoryTheme(value).label, value })),
];
</script>

<template>
  <div class="flex min-w-0 flex-1 items-center gap-2">
    <van-search v-model="keyword" class="min-w-0 flex-1" placeholder="任务、路径、源" aria-label="搜索下载任务、路径或源 ID" />
    <CompactDropdown v-model="category" label="下载分类" :options="categories" class="h-9 w-24 bg-[--media-field]" />
  </div>
</template>
