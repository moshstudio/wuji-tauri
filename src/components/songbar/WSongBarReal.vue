<script setup lang="ts">
import { joinSongArtists, LoadImage, PlayPauseButton } from '@wuji-tauri/components';
import { storeToRefs } from 'pinia';
import { computed, ref } from 'vue';
import TrackSkipButton from '@/components/songbar/TrackSkipButton.vue';
import { router } from '@/router';
import { useDisplayStore, useSongShelfStore, useSongStore } from '@/store';
import { transTime } from '@/utils';
import PlayModeButton from './PlayModeButton.vue';
import VolumeControl from './VolumeControl.vue';

const songStore = useSongStore();
const shelfStore = useSongShelfStore();
const { playingSong, audioVolume } = storeToRefs(songStore);
const { showSongPlayingList } = storeToRefs(useDisplayStore());
const liked = computed(() => shelfStore.songInLikeShelf(playingSong.value));
const dragging = ref<number>();

function seek(value: number) {
  dragging.value = undefined;
  if (songStore.audioDuration > 0)
    songStore.seek(Math.min(value, songStore.audioDuration));
}
</script>

<template>
  <div class="desktop-bar">
    <button class="track" aria-label="打开音乐播放页" @click="router.push({ name: 'SongPlayView' })">
      <LoadImage
        :width="50"
        :height="50"
        :radius="99999"
        fit="cover"
        :src="playingSong?.picUrl || ''"
        :headers="playingSong?.picHeaders"
        class="shrink-0"
      >
        <template #loading>
          <van-icon name="music-o" size="25" />
        </template>
        <template #error>
          <van-icon name="music-o" size="25" />
        </template>
      </LoadImage>
      <span v-if="playingSong?.id" class="min-w-0 text-left">
        <strong class="media-title block truncate">{{ playingSong.name }}</strong>
        <span class="mt-1 block truncate text-xs text-[--van-text-color-2]">{{ joinSongArtists(playingSong.artists) }}</span>
      </span>
    </button>
    <div class="min-w-0">
      <div class="transport">
        <button
          :disabled="!playingSong?.id" :aria-label="liked ? '取消喜欢' : '喜欢'" :aria-pressed="liked"
          @click="liked ? shelfStore.removeSongFromShelf(playingSong) : shelfStore.addSongToShelf(playingSong)"
        >
          <Transition name="song-icon">
            <van-icon :key="Number(liked)" :name="liked ? 'like' : 'like-o'" size="22" :color="liked ? 'var(--van-danger-color)' : undefined" />
          </Transition>
        </button>
        <TrackSkipButton previous />
        <PlayPauseButton
          class="primary" circle :size="38" :disabled="!playingSong?.id" :loading="songStore.preparingSong"
          :is-playing="songStore.isPlaying" :play="() => songStore.onPlay()" :pause="() => songStore.onPause()"
        />
        <TrackSkipButton />
        <PlayModeButton />
      </div>
      <div class="flex items-center gap-4 pt-1 text-xs tabular-nums text-[--van-text-color-2]">
        <span>{{ transTime(dragging ?? songStore.audioCurrent) }}</span>
        <van-slider
          class="min-w-0 flex-1" aria-label="播放进度" :model-value="dragging ?? songStore.audioCurrent"
          :min="0" :max="songStore.audioDuration || 1" :disabled="!songStore.audioDuration" button-size="12px"
          @update:model-value="value => dragging = value" @change="seek" @drag-end="dragging = undefined"
        />
        <span>{{ transTime(songStore.audioDuration) }}</span>
      </div>
    </div>
    <div class="flex items-center justify-end gap-2">
      <VolumeControl v-model="audioVolume" />
      <button aria-label="播放队列" :aria-expanded="showSongPlayingList" @click="showSongPlayingList = !showSongPlayingList">
        <van-icon name="bars" size="24" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.desktop-bar {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(250px, 36%) minmax(0, 1fr);
  align-items: center;
  gap: 16px;
  height: 80px;
  padding-inline: var(--media-gutter);
  border-top: 1px solid var(--van-border-color);
  background: var(--van-background-2);
  color: var(--van-text-color);
  user-select: none;
  z-index: 1000;
}
.track, .transport { display: flex; align-items: center; gap: 12px; min-width: 0; }
.track { max-width: 280px; }
.transport { justify-content: center; gap: 8px; }
.desktop-bar button:not(.track) { display: grid; place-items: center; width: 36px; height: 40px; }
.desktop-bar .primary { color: var(--van-primary-color); }
.desktop-bar button:disabled:not([aria-busy="true"]) { opacity: .5; }
</style>
