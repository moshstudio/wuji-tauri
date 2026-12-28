<script setup lang="ts">
import ShelfPage from '@/components/shelf/ShelfPage.vue';
import { usePhotoShelfStore } from '@/store';

const shelfStore = usePhotoShelfStore();
</script>

<template>
  <ShelfPage
    kind="photo" :shelves="shelfStore.photoShelf"
    :create="shelfStore.createShelf" :remove="shelfStore.removeShelf"
  />
</template>
