<script setup lang="ts">
import ShelfPage from '@/components/shelf/ShelfPage.vue';
import { useVideoShelfStore } from '@/store';

const shelfStore = useVideoShelfStore();
</script>

<template>
  <ShelfPage
    kind="video" :shelves="shelfStore.videoShelf"
    :create="shelfStore.createVideoShelf" :remove="shelfStore.removeVideoShelf"
  />
</template>
