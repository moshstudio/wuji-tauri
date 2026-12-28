<script setup lang="ts">
import { LoadImage } from '@wuji-tauri/components';

defineProps<{
  title: string;
  cover?: string;
  headers?: Record<string, string> | null;
  icon: string;
  square?: boolean;
  intro?: string;
}>();
</script>

<template>
  <section class="detail-head">
    <div class="flex min-w-0 items-center gap-4">
      <div class="art" :class="{ square }">
        <LoadImage v-if="cover" :src="cover" :headers="headers" fit="cover" width="100%" height="100%">
          <template #error>
            <van-icon :name="icon" size="30" />
          </template>
        </LoadImage>
        <van-icon v-else :name="icon" size="30" />
      </div>
      <div class="flex min-w-0 flex-1 flex-col gap-1.5 text-[13px] leading-5 text-[--van-text-color-2]">
        <h1 class="media-page-title line-clamp-2 break-words text-[--van-text-color]" :title="title">
          {{ title }}
        </h1>
        <slot />
      </div>
    </div>
    <div v-if="$slots.actions" class="actions">
      <slot name="actions" />
    </div>
    <van-text-ellipsis
      v-if="intro" :key="intro" :content="intro" rows="2" expand-text="展开" collapse-text="收起"
      class="text-sm leading-6 text-[--van-text-color-2]"
    />
  </section>
</template>

<style scoped>
.detail-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  padding-bottom: var(--media-gap);
  border-bottom: 1px solid var(--van-border-color);
}
.art {
  width: clamp(84px, 23vw, 128px);
  aspect-ratio: 4 / 5;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  flex: none;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: var(--media-cover-radius);
  color: var(--van-text-color-2);
  background: var(--media-field);
}
.art.square { aspect-ratio: 1; }
.detail-head :deep(.van-text-ellipsis) { max-width: 72ch; }
.actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.actions :deep(.van-button:first-child) { flex: 1; }
@media (min-width: 800px) {
  .detail-head { grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
  .detail-head :deep(.van-text-ellipsis) { grid-column: 1 / -1; }
  .actions { max-width: 340px; }
}
</style>
