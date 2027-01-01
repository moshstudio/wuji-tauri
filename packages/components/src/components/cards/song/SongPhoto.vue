<script setup lang="ts">
import LoadImage from '../../LoadImage.vue';
import PlayPauseIcon from '../../media/PlayPauseIcon.vue';

withDefaults(defineProps<{
  photoUrl?: string;
  headers?: Record<string, string>;
  isPlaying?: boolean;
  isPlayingSong?: boolean;
  name?: string;
  width?: number;
  height?: number;
  play: () => void;
  pause: () => void;
}>(), { width: 36, height: 36 });
</script>

<template>
  <button
    type="button" class="song-photo relative flex shrink-0 overflow-hidden rounded-md"
    :aria-label="[(isPlaying && isPlayingSong) ? '暂停' : '播放', name].join(' ')"
    @click.stop="isPlaying && isPlayingSong ? pause() : play()" @dblclick.stop
  >
    <LoadImage :width="width" :height="height" fit="cover" :src="photoUrl || ''" :headers="headers" lazy-load reveal-cover>
      <template #loading>
        <van-icon name="music-o" size="22" />
      </template>
      <template #error>
        <van-icon name="music-o" size="22" />
      </template>
    </LoadImage>
    <span class="overlay absolute inset-0 grid place-items-center bg-black/45 text-white">
      <PlayPauseIcon :playing="isPlaying && isPlayingSong" :size="20" />
    </span>
  </button>
</template>

<style scoped>
.overlay { opacity: 0; }
.song-photo:focus-visible .overlay { opacity: 1; }
@media (hover: hover) and (pointer: fine) {
  .song-photo:hover .overlay { opacity: 1; }
}
</style>
