<script setup lang="ts">
import type { SongInfo, SongShelf } from '@wuji-tauri/source-extension';
import { useWindowSize } from '@vueuse/core';
import { MSongCard, SongSelectShelfSheet, WSongCard } from '@wuji-tauri/components';
import { computed, ref } from 'vue';
import PlayModeButton from '@/components/songbar/PlayModeButton.vue';
import { useSongShelfStore, useSongStore } from '@/store';
import { scrollToCenter } from '@/utils/motion';
import { mediaKey, sameMedia } from '@/utils/shelfIdentity';

const show = defineModel<boolean>('show', { required: true });
const songStore = useSongStore();
const shelfStore = useSongShelfStore();
const { width } = useWindowSize();
const desktop = computed(() => width.value > 690);
const queue = ref<HTMLElement>();
const selected = ref<SongInfo>();
const showShelves = ref(false);

function locate(smooth = false) {
  scrollToCenter(queue.value?.querySelector('.playing-song'), smooth);
}

function showMoreOptions(song: SongInfo) {
  selected.value = song;
  showShelves.value = true;
}

function addToShelf(song: SongInfo, shelf: SongShelf) {
  shelfStore.addSongToShelf(song, shelf.playlist.id);
}

function play(song: SongInfo) {
  songStore.setPlayingList(songStore.playlist, song);
}
</script>

<template>
  <van-popup
    v-model:show="show" :position="desktop ? 'right' : 'bottom'" :round="!desktop"
    class="media-page queue" teleport="body" close-on-popstate safe-area-inset-bottom destroy-on-close
    @opened="locate()" @close="showShelves = false"
  >
    <header class="flex items-center gap-2 px-4 pt-2">
      <h2 class="media-title mr-auto">
        播放队列 <span class="media-count ml-1">{{ songStore.playingPlaylist.length }} 首</span>
      </h2>
      <button class="media-action" aria-label="关闭播放队列" @click="show = false">
        <van-icon name="cross" size="18" color="var(--van-text-color-2)" />
      </button>
    </header>
    <div class="flex items-center justify-between px-4 pb-1">
      <PlayModeButton label class="media-action" />
      <button v-if="songStore.playingSong?.id && songStore.playingPlaylist.length" class="media-action" aria-label="定位" @click="locate(true)">
        <van-icon name="location-o" />定位
      </button>
    </div>
    <p v-if="!songStore.playingPlaylist.length" class="py-8 text-center text-sm text-[--van-text-color-2]">
      播放列表为空
    </p>
    <div ref="queue" class="mobile-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-3">
      <div
        v-for="(song, index) in songStore.playingPlaylist" :key="`${mediaKey(song)}-${index}`"
        class="mb-1" :class="{ 'playing-song': sameMedia(song, songStore.playingSong) }"
      >
        <WSongCard
          v-if="desktop" :song="song" :cover-size="42" :is-playing="songStore.isPlaying"
          :is-playing-song="sameMedia(song, songStore.playingSong)" :play="play" :pause="() => songStore.onPause()"
          :in-like-shelf="shelfStore.songInLikeShelf(song)" :add-to-like-shelf="shelfStore.addSongToShelf"
          :remove-from-like-shelf="shelfStore.removeSongFromShelf" :show-more-options="showMoreOptions"
        />
        <MSongCard
          v-else :song="song" :cover-size="42" :is-playing="songStore.isPlaying"
          :is-playing-song="sameMedia(song, songStore.playingSong)" :play="play" :pause="() => songStore.onPause()"
        />
      </div>
    </div>
  </van-popup>
  <SongSelectShelfSheet
    v-if="selected" v-model:show="showShelves" :song="selected"
    :shelfs="shelfStore.songCreateShelf" :add-to-shelf="addToShelf"
  />
</template>

<style scoped>
.queue.van-popup { display: flex; flex-direction: column; overflow: hidden; background: var(--van-background-2); }
.queue.van-popup--right { width: min(88vw, 360px); height: 100%; }
.queue.van-popup--bottom { height: 70vh; height: 70dvh; }
.playing-song { color: var(--van-primary-color); }
</style>
