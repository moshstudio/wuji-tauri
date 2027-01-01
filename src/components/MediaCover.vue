<script setup lang="ts">
import type { Kind } from '@/utils/discovery';
import LoadImage from '@wuji-tauri/components/components/LoadImage.vue';
import { mediaKinds } from '@/utils/discovery';

defineProps<{
  kind: Kind;
  title: string;
  src?: string;
  headers?: Record<string, string> | null;
}>();
</script>

<template>
  <span class="media-cover" aria-hidden="true" :style="{ '--accent': mediaKinds[kind].color }">
    <LoadImage v-if="src" :src="src" :headers="headers" width="100%" height="100%" fit="cover" lazy-load reveal-cover>
      <template #error>
        <span class="cover-typeface">{{ title }}</span>
      </template>
    </LoadImage>
    <span v-else class="cover-typeface">{{ title }}</span>
  </span>
</template>

<style scoped>
.media-cover {
  container-type: inline-size;
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  flex: none;
  place-items: center;
  overflow: hidden;
  border-radius: var(--media-cover-radius);
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, var(--van-background-2));
  --van-image-placeholder-background: transparent;
}
.cover-typeface {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  width: 80%;
  color: var(--accent);
  text-align: center;
  text-wrap: balance;
  font: 600 clamp(11px, 15cqi, 20px)/1.4 'Songti SC', SimSun, serif;
  overflow-wrap: anywhere;
}
</style>
