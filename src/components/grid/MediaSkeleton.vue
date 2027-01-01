<script setup lang="ts">
import { useElementSize } from '@vueuse/core';
import { computed, ref } from 'vue';
import { mediaGrid } from '@/utils/mediaGrid';

const props = withDefaults(defineProps<{
  kind?: 'list' | 'song' | 'photo' | 'video';
  label: string;
}>(), { kind: 'list' });
const root = ref<HTMLElement>();
const { width } = useElementSize(root);
const grid = computed(() => mediaGrid(props.kind, width.value));
const rows = computed(() => {
  if (props.kind === 'song')
    return 4;
  return grid.value.coverHeight || grid.value.columns > 1 ? 2 : 3;
});
</script>

<template>
  <section class="media-skeleton" role="status" aria-busy="true">
    <p class="mb-3 text-xs text-[--van-text-color-2]">
      {{ label }}
    </p>
    <div
      ref="root" aria-hidden="true" class="grid"
      :style="{ gridTemplateColumns: `repeat(${grid.columns}, minmax(0, 1fr))`, gap: `${grid.gap}px` }"
    >
      <div
        v-for="n in grid.columns * rows" :key="n" class="flex min-w-0 gap-2"
        :class="grid.coverHeight ? 'flex-col' : 'items-center p-3'"
        :style="{ height: `${grid.cardHeight}px` }"
      >
        <div v-if="grid.coverHeight" class="placeholder w-full shrink-0" :style="{ height: `${grid.coverHeight}px` }" />
        <div v-else class="placeholder shrink-0" :class="kind === 'song' ? 'h-[42px] w-[42px]' : 'h-[100px] w-20'" />
        <div class="flex min-w-0 flex-1 flex-col gap-2">
          <div class="placeholder h-3" :style="{ width: n % 2 ? '72%' : '59%' }" />
          <div class="placeholder h-2 w-2/5" />
          <template v-if="kind === 'list'">
            <div class="placeholder mt-2 h-2 w-full" />
            <div class="placeholder h-2 w-4/5" />
          </template>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.media-skeleton {
  padding: 14px 16px;
  pointer-events: none;
}
.source-sections .media-skeleton {
  padding-inline: 0;
}
.placeholder {
  background: var(--van-active-color);
  background: color-mix(in srgb, var(--van-text-color) 11%, var(--van-background-2));
  border-radius: 6px;
}
@keyframes skeleton-enter {
  from { opacity: 0; }
}
@media (prefers-reduced-motion: no-preference) {
  .media-skeleton { animation: skeleton-enter 140ms 160ms backwards; }
  .placeholder { animation: skeleton-pulse 1.2s ease-in-out infinite alternate; }
  @keyframes skeleton-pulse {
    to { opacity: 0.6; }
  }
}
</style>
