<script setup lang="ts">
import type { PhotoItem, PlaylistInfo, VideoItem } from '@wuji-tauri/source-extension';
import { useElementVisibility } from '@vueuse/core';
import { LoadImage } from '@wuji-tauri/components';
import { computed, ref } from 'vue';
import { mediaKinds } from '@/utils/discovery';

const props = defineProps<
  | { kind: 'photo'; item: PhotoItem }
  | { kind: 'video'; item: VideoItem }
  | { kind: 'playlist'; item: PlaylistInfo }
>();

// 由卡片控制懒加载，避免 Vant 在组件外创建无法随列表卸载取消的预加载请求。
const cover = ref<HTMLElement>();
const visible = useElementVisibility(cover, { rootMargin: '200px' });
const loadedCover = ref<string>();

const poster = computed(() => {
  if (props.kind === 'playlist') {
    const item = props.item;
    return {
      title: item.name,
      cover: item.picUrl || item.list?.list[0]?.picUrl,
      headers: item.picHeaders,
      subtitle: item.creator?.name || (item.songCount ? `${item.songCount} 首` : ''),
    };
  }
  const item = props.item;
  const cover = Array.isArray(item.cover) ? item.cover[0] : item.cover;
  if (props.kind === 'video') {
    const { tags, status, releaseDate } = props.item;
    return {
      title: item.title,
      cover,
      headers: item.coverHeaders,
      subtitle: [releaseDate, status].filter(Boolean).join(' · '),
      tags: Array.isArray(tags) ? tags.join(' / ') : tags,
    };
  }
  const { author, photoCount } = props.item;
  return {
    title: item.title || author,
    cover,
    headers: item.coverHeaders,
    subtitle: [item.title && author, photoCount && `${photoCount} 张`].filter(Boolean).join(' · '),
  };
});
</script>

<template>
  <button type="button" class="poster-card media-card" :title="poster.title || undefined" :aria-label="poster.title ? undefined : mediaKinds[kind].label">
    <span ref="cover" class="poster-cover" :class="{ 'playlist-cover': kind === 'playlist' }" :style="{ '--accent': mediaKinds[kind].color }">
      <LoadImage
        v-if="poster.cover && (visible || loadedCover === poster.cover)"
        :key="poster.cover" :src="poster.cover" :headers="poster.headers" width="100%" height="100%" fit="cover" poster reveal-cover
        @load="loadedCover = poster.cover"
      >
        <template #error><van-icon :name="mediaKinds[kind].icon" size="26" /></template>
      </LoadImage>
      <van-icon v-else :name="mediaKinds[kind].icon" size="26" />
    </span>
    <span class="poster-info" :class="{ 'photo-info': kind === 'photo' }">
      <span v-if="poster.title" class="media-card-title" :class="kind === 'photo' ? 'line-clamp-2 break-words' : 'truncate'"><slot name="prefix" />{{ poster.title }}</span>
      <slot>
        <span v-if="poster.subtitle" class="truncate">{{ poster.subtitle }}</span>
        <span v-if="poster.tags" class="truncate">{{ poster.tags }}</span>
      </slot>
    </span>
  </button>
</template>

<style scoped>
.poster-card { display: flex; flex-direction: column; width: 100%; height: 100%; text-align: left; overflow: hidden; }
.poster-cover { flex: 1; min-height: 0; width: 100%; display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); place-items: center; border-radius: var(--media-cover-radius); background: var(--media-field); color: var(--accent); }
.playlist-cover {
  --van-image-placeholder-background: transparent;
  --van-image-placeholder-text-color: currentColor;
  background: var(--media-song-soft);
}
.photo-info { justify-content: flex-start; gap: 4px; }
.photo-info .media-card-title { line-height: 18px; }
</style>
