<script setup lang="ts" generic="T">
import type { MediaGridKind } from '@/utils/mediaGrid';
import { useElementSize } from '@vueuse/core';
import { computed, ref, watch } from 'vue';
import { mediaGrid } from '@/utils/mediaGrid';
import { animateRemoval, vReflow } from '@/utils/motion';

const props = defineProps<{
  items: T[];
  itemKey: (item: T) => string;
  kind: MediaGridKind;
  large?: boolean;
  waterfall?: boolean;
}>();

const viewport = ref<HTMLElement>();
const content = ref<HTMLElement>();
const { width, height } = useElementSize(viewport);
const top = ref(0);
const grid = computed(() => mediaGrid(props.kind, width.value, props.large));
const columns = computed(() => grid.value.columns);
const rowHeight = computed(() => grid.value.cardHeight + grid.value.gap);
const range = computed(() => {
  const count = Math.ceil(props.items.length / columns.value);
  if (props.waterfall || count < 20)
    return { start: 0, end: count, before: 0, after: 0 };
  const first = Math.floor(top.value / rowHeight.value);
  const start = Math.max(0, Math.min(count - 1, first) - 3);
  const end = Math.min(count, first + Math.ceil(height.value / rowHeight.value) + 4);
  return { start, end, before: start * rowHeight.value, after: (count - end) * rowHeight.value };
});
const visible = computed(() => props.items.slice(range.value.start * columns.value, range.value.end * columns.value));
function reset() {
  top.value = 0;
  if (viewport.value)
    viewport.value.scrollTop = 0;
}
watch([columns, () => props.kind, () => props.large, () => props.waterfall], reset);
defineExpose({ reset, animateRemoval: () => animateRemoval(content.value) });
</script>

<template>
  <div
    ref="viewport" class="media-reveal shelf-viewport relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
    :data-grid="kind" :style="{ '--media-caption-height': `${grid.captionHeight}px` }"
    @scroll="top = viewport?.scrollTop || 0"
  >
    <div
      ref="content"
      v-reflow="[kind, large, waterfall]"
      :class="{ grid: !waterfall }"
      :style="{
        gap: `${grid.gap}px`,
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        gridAutoRows: `${grid.cardHeight}px`,
        columnCount: waterfall ? columns : undefined,
        paddingTop: `${range.before}px`,
        paddingBottom: `${range.after + grid.gap}px`,
      }"
    >
      <div v-for="(item, i) in visible" :key="itemKey(item)" class="min-w-0" :class="{ 'break-inside-avoid': waterfall }" :style="{ marginBottom: waterfall ? `${grid.gap}px` : undefined }">
        <slot :item="item" :index="range.start * columns + i" />
      </div>
    </div>
    <slot v-if="!items.length" name="empty" />
  </div>
</template>
