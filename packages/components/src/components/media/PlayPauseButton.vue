<script setup lang="ts">
import PlayPauseIcon from './PlayPauseIcon.vue';

withDefaults(defineProps<{
  size?: number | string;
  color?: string;
  circle?: boolean;
  isPlaying?: boolean;
  loading?: boolean;
  disabled?: boolean;
  play: () => void;
  pause: () => void;
}>(), { size: 16 });
</script>

<template>
  <button
    type="button" :disabled="disabled || loading"
    :aria-busy="loading" :aria-label="loading ? '正在加载歌曲' : isPlaying ? '暂停' : '播放'"
    @click.stop="isPlaying ? pause() : play()"
  >
    <span class="play-icon" :style="{ color }">
      <PlayPauseIcon :size="size" :circle="circle" :playing="isPlaying" />
      <van-loading v-if="loading" size="80%" color="currentColor" />
    </span>
  </button>
</template>

<style scoped>
.play-icon { position: relative; display: grid; }
.play-icon .van-loading { position: absolute; inset: 0; display: grid; place-items: center; opacity: 0; }
/* 恢复播放也会短暂进入加载状态，保留图标以便从原位置继续变形。 */
[aria-busy="true"] .play-icon svg { opacity: 0; transition: opacity 0s 150ms; }
[aria-busy="true"] .play-icon .van-loading { opacity: 1; transition: opacity 0s 150ms; }
</style>
