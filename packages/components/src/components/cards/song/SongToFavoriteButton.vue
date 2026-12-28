<script setup lang="ts">
import type { SongInfo } from '@wuji-tauri/source-extension';

withDefaults(
  defineProps<{
    song: SongInfo;
    inLikeShelf?: boolean;
    size?: number;
    addToLikeShelf: (song: SongInfo) => void;
    removeFromLikeShelf: (song: SongInfo) => void;
  }>(),
  { size: 20, inLikeShelf: false },
);
</script>

<template>
  <button
    type="button" class="van-haptics-feedback grid place-items-center"
    :aria-label="inLikeShelf ? '取消喜欢' : '喜欢'" :aria-pressed="inLikeShelf"
    @click.stop="inLikeShelf ? removeFromLikeShelf(song) : addToLikeShelf(song)" @dblclick.stop
  >
    <van-icon :name="inLikeShelf ? 'like' : 'like-o'" :color="inLikeShelf ? 'var(--van-danger-color)' : undefined" :size="size" />
  </button>
</template>
