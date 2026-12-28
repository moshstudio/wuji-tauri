<script setup lang="ts">
import type { SongInfo } from '@wuji-tauri/source-extension';
import { joinSongArtists } from './index';
import SongPhoto from './SongPhoto.vue';
import SongTitle from './SongTitle.vue';

withDefaults(
  defineProps<{
    song: SongInfo;
    coverSize?: number;
    isPlaying?: boolean;
    isPlayingSong?: boolean;
    play: (song: SongInfo) => void;
    pause: (song: SongInfo) => void;
  }>(),
  {
    coverSize: 36,
    isPlaying: false,
    isPlayingSong: false,
  },
);
</script>

<template>
  <div
    class="active-bg-scale flex items-center gap-3 rounded-lg py-1"
    @click="isPlaying && isPlayingSong ? pause(song) : play(song)"
  >
    <SongPhoto
      :photo-url="song.picUrl" :headers="song.picHeaders" :name="song.name"
      :is-playing="isPlaying" :is-playing-song="isPlayingSong"
      :width="coverSize" :height="coverSize" :play="() => play(song)" :pause="() => pause(song)"
    />
    <div class="flex min-w-0 flex-1 flex-col gap-1 text-xs">
      <SongTitle :name="song.name" :current="isPlayingSong" :playing="isPlaying" />
      <span class="truncate text-[--van-text-color-2]">
        {{ joinSongArtists(song.artists) }}
      </span>
    </div>
  </div>
</template>
