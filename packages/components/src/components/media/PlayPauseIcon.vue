<script setup lang="ts">
defineProps<{
  playing?: boolean;
  circle?: boolean;
  size: number | string;
}>();

// 两个四边形合成三角形，切换时各自变为一根暂停竖条。
const play = 'M6 3L13 7L13 17L6 21Z M13 7L22 12L22 12L13 17Z';
const pause = 'M5 3L10 3L10 21L5 21Z M14 3L19 3L19 21L14 21Z';
const disc = 'M12 -6A18 18 0 1 1 12 30A18 18 0 1 1 12 -6Z ';
</script>

<template>
  <svg
    aria-hidden="true" :width="size" :height="size" :viewBox="circle ? '-8 -8 40 40' : '0 0 24 24'"
    fill="currentColor" fill-rule="evenodd"
  >
    <path :d="(circle ? disc : '') + (playing ? pause : play)" />
  </svg>
</template>

<style scoped>
@media (prefers-reduced-motion: no-preference) {
  path { transition: d 200ms cubic-bezier(.2, .75, .25, 1); }
}
</style>
