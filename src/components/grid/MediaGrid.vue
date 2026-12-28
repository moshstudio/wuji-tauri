<script setup lang="ts">
import type { MediaGridKind } from '@/utils/mediaGrid';
import { useElementSize } from '@vueuse/core';
import { computed, ref } from 'vue';
import { mediaGrid } from '@/utils/mediaGrid';

const props = defineProps<{ kind: MediaGridKind; horizontal?: boolean }>();
const root = ref<HTMLElement>();
const { width } = useElementSize(root);
const grid = computed(() => mediaGrid(props.kind, width.value));
</script>

<template>
  <div
    ref="root" class="media-grid grid min-w-0" :data-grid="kind"
    :class="{ 'grid-flow-col overflow-x-auto overflow-y-hidden': horizontal }"
    :style="{
      '--media-caption-height': `${grid.captionHeight}px`,
      'gap': `${grid.gap}px`,
      'gridTemplateColumns': horizontal ? undefined : `repeat(${grid.columns}, minmax(0, 1fr))`,
      'gridAutoColumns': horizontal ? `${grid.cardWidth}px` : undefined,
      'gridAutoRows': `${grid.cardHeight}px`,
    }"
  >
    <slot />
  </div>
</template>
