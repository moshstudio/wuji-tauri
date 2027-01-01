<script setup lang="ts">
import { PlayPauseButton } from '@wuji-tauri/components';
import { storeToRefs } from 'pinia';
import { router } from '@/router';
import { useDisplayStore, useSongStore } from '@/store';
import DraggableSongBar from './DraggableSongBar.vue';

const songStore = useSongStore();
const displayStore = useDisplayStore();
const { playingSong } = storeToRefs(songStore);
const { showSongPlayingList } = storeToRefs(displayStore);
</script>

<template>
  <transition name="mini-player">
    <div v-if="playingSong" class="flex h-[60px] shrink-0 select-none flex-col">
      <div class="z-[1002] flex grow flex-col bg-[--van-background-2]">
        <div class="z-[1003] h-[6px] w-full">
          <van-slider
            v-model="songStore.audioCurrent"
            :min="0"
            :max="songStore.audioDuration || 1"
            :disabled="!songStore.audioDuration" aria-label="播放进度"
            bar-height="4px"
            button-size="6px"
            class="z-[1002]"
            @change="(value) => songStore.seek(value)"
          />
        </div>
        <div
          class="relative z-[1002] flex h-[58px] flex-grow flex-nowrap items-center justify-between px-2"
        >
          <DraggableSongBar
            @click="
              () => {
                router.push({ name: 'SongPlayView' });
              }
            "
          />
          <div class="right-buttons flex gap-1 px-1">
            <PlayPauseButton
              class="media-action" circle :size="26" :loading="songStore.preparingSong"
              :is-playing="songStore.isPlaying" :play="() => songStore.onPlay()" :pause="() => songStore.onPause()"
            />
            <button class="media-action" aria-label="播放队列" @click.stop="showSongPlayingList = !showSongPlayingList">
              <van-icon name="bars" size="24" color="var(--van-text-color-2)" />
            </button>
          </div>
        </div>
      </div>
    </div>
  </transition>
</template>

<style scoped lang="less">
.mini-player-leave-active { pointer-events: none; }
@media (prefers-reduced-motion: no-preference) {
  .mini-player-enter-active, .mini-player-leave-active {
    overflow: hidden;
    transition: height 220ms var(--motion-ease), opacity 150ms, transform 220ms var(--motion-ease);
  }
  .mini-player-enter-from, .mini-player-leave-to {
    height: 0;
    opacity: 0;
    transform: translateY(12px);
  }
}
:deep(.van-slider__button) {
  background-color: var(--van-primary-color);
}
</style>
