<script setup lang="ts">
import type { MediaRow } from '@/utils/discovery';
import { computed } from 'vue';
import MediaCover from '@/components/MediaCover.vue';
import { mediaKinds } from '@/utils/discovery';

const props = defineProps<{ row: MediaRow; compact?: boolean; poster?: boolean; hideSource?: boolean }>();
const theme = computed(() => mediaKinds[props.row.kind]);
const image = computed(() => {
  const data = props.row.data;
  if ('picUrl' in data)
    return { url: data.picUrl, headers: data.picHeaders };
  if ('cover' in data)
    return { url: Array.isArray(data.cover) ? data.cover[0] : data.cover, headers: data.coverHeaders };
  return undefined;
});
</script>

<template>
  <button class="media-card flex min-w-0 text-left" :data-kind="row.kind" :class="poster ? 'poster' : ['result', { compact }]">
    <MediaCover class="thumb" :kind="row.kind" :title="row.title" :src="image?.url" :headers="image?.headers" />
    <span class="min-w-0 flex-1">
      <span class="media-card-title block truncate" :data-kind="row.kind" :title="row.title">{{ row.title }}</span>
      <span v-if="!compact && row.subtitle" class="mt-1 block truncate text-[13px] text-[--van-text-color-2]">{{ row.subtitle }}</span>
      <span v-if="!hideSource" class="mt-1 block truncate text-xs text-[--van-text-color-3]">{{ [compact ? row.subtitle : theme.label, row.sourceName].filter(Boolean).join(' · ') }}</span>
    </span>
    <van-icon v-if="!poster && row.kind === 'song'" name="play-circle-o" size="20" color="var(--van-text-color-2)" />
  </button>
</template>

<style scoped>
.result { align-items: center; gap: var(--media-space); padding: 12px 0; }
.result .thumb { width: var(--media-book-width); height: var(--media-book-height); }
.compact .thumb { width: 42px; height: 42px; }
.poster { flex-direction: column; gap: 10px; }
.poster .thumb { width: 100%; aspect-ratio: 4 / 5; }
.poster:is([data-kind="song"], [data-kind="playlist"], [data-kind="photo"]) .thumb { aspect-ratio: 1; }
/* 方形专辑和竖版书封混排时，让同一行的标题对齐。 */
@supports (grid-template-rows: subgrid) {
  .poster {
    display: grid;
    grid-row: span 2;
    grid-template-rows: subgrid;
    grid-template-columns: minmax(0, 1fr);
  }
  .poster .thumb { align-self: end; }
}
</style>
