<script setup lang="ts">
import { SongPlayMode } from '@wuji-tauri/source-extension/enums';
import { computed } from 'vue';
import { useSongStore } from '@/store';

defineProps<{ label?: boolean }>();
const player = useSongStore();
const modes = {
  [SongPlayMode.list]: { label: '列表循环', next: SongPlayMode.single },
  [SongPlayMode.single]: { label: '单曲循环', next: SongPlayMode.random },
  [SongPlayMode.random]: { label: '随机播放', next: SongPlayMode.list },
};
const mode = computed(() => modes[player.playMode] || modes[SongPlayMode.list]);
</script>

<template>
  <button :aria-label="mode.label" :title="mode.label" @click="player.playMode = mode.next">
    <Transition name="media-icon">
      <svg :key="player.playMode" aria-hidden="true" :width="label ? 16 : 21" :height="label ? 16 : 21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path v-if="player.playMode === SongPlayMode.random" d="M3 6h2c6 0 7 12 14 12h2m-3-3 3 3-3 3M3 18h2c2 0 3-1 5-3m4-6c2-2 3-3 5-3h2m-3-3 3 3-3 3" />
        <template v-else>
          <path d="M3 13V9a3 3 0 0 1 3-3h14m-3-3 3 3-3 3M21 11v4a3 3 0 0 1-3 3H4m3 3-3-3 3-3" />
          <path v-if="player.playMode === SongPlayMode.single" d="m10 11 2-1.5v5" />
        </template>
      </svg>
    </Transition>
    <span v-if="label">{{ mode.label }}</span>
  </button>
</template>
