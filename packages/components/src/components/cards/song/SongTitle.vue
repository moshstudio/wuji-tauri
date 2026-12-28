<script setup lang="ts">
defineProps<{ name?: string; current?: boolean; playing?: boolean }>();
</script>

<template>
  <span class="song-title media-card-title" :aria-current="current || undefined" :title="name">
    <span v-if="current" class="meter" :class="{ playing }" aria-hidden="true">
      <i /><i /><i v-if="playing" /><i v-if="playing" />
    </span>
    <span v-if="current" class="sr-only">{{ playing ? '正在播放' : '已暂停' }}</span>
    <span class="truncate">{{ name || '未知歌曲' }}</span>
  </span>
</template>

<style scoped>
.song-title { display: flex; align-items: center; gap: 7px; }
.song-title[aria-current] { color: var(--media-song, var(--van-primary-color)); font-weight: 600; }
.meter { display: flex; flex: none; justify-content: center; align-items: center; gap: 3px; width: 14px; height: 14px; }
.meter i { width: 3px; height: 11px; background: currentColor; border-radius: 2px; }
.playing { align-items: end; gap: 2px; }
.playing i { width: 2px; height: 65%; transform-origin: bottom; }
.playing i:nth-child(2) { height: 100%; animation-delay: -.4s; }
.playing i:nth-child(3) { height: 50%; animation-delay: -.2s; }
.playing i:nth-child(4) { height: 82%; animation-delay: -.6s; }
@media (prefers-reduced-motion: no-preference) {
  .playing i { animation: level .55s ease-in-out infinite alternate; }
}
@keyframes level { to { transform: scaleY(.35); } }
</style>
