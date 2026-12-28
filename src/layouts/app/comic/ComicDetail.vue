<script setup lang="ts">
import type { ComicChapter, ComicItem } from '@wuji-tauri/source-extension';
import type { ComicSource } from '@/types';
import ReadingDetail from '@/components/detail/ReadingDetail.vue';

defineProps<{
  comic?: ComicItem;
  comicSource?: ComicSource;
  inShelf?: boolean;
  preview?: boolean;
  lastRead?: ComicChapter;
  failed?: boolean;
  toChapter?: (comic: ComicItem, chapter: ComicChapter) => void;
  addToShelf?: (comic: ComicItem) => void;
  onDownload?: () => void;
}>();
defineEmits<{ retry: [] }>();
</script>

<template>
  <ReadingDetail
    kind="comic" :work="comic" :source-name="comicSource?.item.name"
    :last-read="lastRead" :in-shelf="inShelf" :preview="preview" :failed="failed"
    @retry="$emit('retry')" @download="onDownload?.()"
    @read="chapter => comic && toChapter?.(comic, chapter)"
    @add="comic && addToShelf?.(comic)"
  />
</template>
