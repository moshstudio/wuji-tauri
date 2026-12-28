<script setup lang="ts">
import { useSongStore } from '@/store';

defineProps<{ previous?: boolean }>();
const player = useSongStore();
</script>

<template>
  <button :aria-label="previous ? '上一首' : '下一首'" :disabled="!player.playingPlaylist.length" @click="previous ? player.prevSong() : player.nextSong()">
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" :class="{ 'rotate-180': previous }">
      <path d="M5 5.5a1 1 0 0 1 1.55-.83l9.8 6.5a1 1 0 0 1 0 1.66l-9.8 6.5A1 1 0 0 1 5 18.5z" />
      <rect x="17" y="4.5" width="2.5" height="15" rx="1.25" />
    </svg>
  </button>
</template>
