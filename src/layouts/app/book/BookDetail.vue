<script setup lang="ts">
import type { BookChapter, BookItem } from '@wuji-tauri/source-extension';
import type { BookSource } from '@/types';
import ReadingDetail from '@/components/detail/ReadingDetail.vue';

defineProps<{
  book?: BookItem;
  bookSource?: BookSource;
  inShelf?: boolean;
  preview?: boolean;
  lastRead?: BookChapter;
  failed?: boolean;
  toChapter?: (book: BookItem, chapter: BookChapter) => void;
  addToShelf?: (book: BookItem) => void;
  onDownload?: () => void;
}>();
defineEmits<{ retry: [] }>();
</script>

<template>
  <ReadingDetail
    kind="book" :work="book" :source-name="bookSource?.item.name"
    :last-read="lastRead" :in-shelf="inShelf" :preview="preview" :failed="failed"
    @retry="$emit('retry')" @download="onDownload?.()"
    @read="chapter => book && toChapter?.(book, chapter)"
    @add="book && addToShelf?.(book)"
  />
</template>
