<script setup lang="ts">
import type { SongInfo } from '@wuji-tauri/source-extension';
import { joinSongArtists } from './index';
import SongPhoto from './SongPhoto.vue';
import SongTitle from './SongTitle.vue';
import SongToFavoriteButton from './SongToFavoriteButton.vue';

const props = withDefaults(
  defineProps<{
    song: SongInfo;
    coverSize?: number;
    isPlaying?: boolean;
    isPlayingSong?: boolean;
    play: (song: SongInfo) => void;
    pause: (song: SongInfo) => void;
    inLikeShelf?: boolean;
    addToLikeShelf: (song: SongInfo) => void;
    removeFromLikeShelf: (song: SongInfo) => void;
    showMoreOptions: (song: SongInfo) => void;
  }>(),
  {
    coverSize: 40,
    isPlaying: false,
    isPlayingSong: false,
    inLikeShelf: false,
  },
);

function togglePlayback() {
  if (props.isPlayingSong && props.isPlaying)
    props.pause(props.song);
  else
    props.play(props.song);
}
</script>

<template>
  <div
    class="active-bg-scale song-row flex items-center gap-3 rounded-lg py-1"
    @dblclick="togglePlayback"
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
    <div class="actions flex shrink-0 items-center text-[--van-text-color-2]" @dblclick.stop>
      <SongToFavoriteButton
        class="size-9" :song="song" :in-like-shelf="inLikeShelf"
        :add-to-like-shelf="addToLikeShelf" :remove-from-like-shelf="removeFromLikeShelf"
      />
      <button type="button" class="media-tool" :aria-label="`更多操作 ${song.name}`" @click="showMoreOptions(song)">
        <van-icon name="ellipsis" size="18" />
      </button>
    </div>
  </div>
</template>

<style scoped>
@media (hover: hover) and (pointer: fine) {
  .song-row:not(:hover, :focus-within) .actions { opacity: 0; pointer-events: none; }
}
</style>
