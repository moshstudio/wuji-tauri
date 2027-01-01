<script setup lang="ts">
import type { ComicItem } from '@wuji-tauri/source-extension';
import { Icon } from '@iconify/vue';
import { castArray } from 'lodash';
import { computed } from 'vue';
import LoadImage from '../../LoadImage.vue';

const props = defineProps<{
  comic: ComicItem;
  click: (item: ComicItem) => void;
}>();

const tagsText = computed(() => {
  const tags = castArray(props.comic.tags);
  return tags.length ? `${tags.join(',')} ` : '';
});
</script>

<template>
  <div
    class="active-bg-scale source-work flex min-w-0 gap-2 rounded-lg p-2"
    @click="() => click(comic)"
  >
    <div class="shrink-0" style="width: var(--media-book-width, 80px); height: var(--media-book-height, 100px)">
      <LoadImage
        reveal-cover
        width="100%"
        height="100%"
        fit="cover"
        radius="var(--media-cover-radius, 4px)"
        :src="comic.cover"
        :headers="comic.coverHeaders"
        lazy-load
      >
        <template #loading>
          <Icon icon="codicon:comic" width="48" height="48" />
        </template>
        <template #error>
          <Icon icon="codicon:comic" width="48" height="48" />
        </template>
      </LoadImage>
    </div>

    <div
      class="flex min-w-0 grow flex-col justify-around text-sm text-[--van-text-color]"
    >
      <p
        class="media-card-title w-full" data-kind="comic"
        :class="comic.intro ? 'line-clamp-1' : 'line-clamp-2'"
      >
        {{ comic.title }}
      </p>
      <p class="truncate text-xs">
        {{ comic.author ? `${comic.author} ` : '佚名' }}
        {{ tagsText }}
        {{ comic.status || '' }}
      </p>
      <p class="line-clamp-2 text-xs">
        {{ comic.intro || '暂无简介' }}
      </p>
    </div>
  </div>
</template>

<style scoped lang="less"></style>
