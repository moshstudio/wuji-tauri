<script setup lang="ts">
import type { Swiper as SwiperClass } from 'swiper/types';
import { joinSongArtists, LoadImage } from '@wuji-tauri/components';
import { storeToRefs } from 'pinia';
import { Swiper, SwiperSlide } from 'swiper/vue';
import { computed, reactive } from 'vue';
import { useSongStore } from '@/store';
import { sameMedia } from '@/utils/shelfIdentity';

import 'swiper/css';

const songStore = useSongStore();
const { playingSong, playingPlaylist } = storeToRefs(songStore);

const currentIndex = computed(() => playingPlaylist.value.findIndex(item => sameMedia(item, playingSong.value)));
function adjacent(offset: number) {
  const index = currentIndex.value;
  const list = playingPlaylist.value;
  return index < 0 ? null : list[(index + offset + list.length) % list.length];
}
const threeSongs = reactive([computed(() => adjacent(-1)), playingSong, computed(() => adjacent(1))]);

// 滑动结束处理
async function onSwipeChange(swiper: SwiperClass) {
  const index = swiper.activeIndex;

  // 滑动到左侧(上一首)
  if (index === 0) {
    songStore.prevSong();
  }
  // 滑动到右侧(下一首)
  else if (index === 2) {
    songStore.nextSong();
  }
  swiper.slideTo(1, 0, false);
}
</script>

<template>
  <Swiper
    :slides-per-view="1"
    :centered-slides="true"
    :initial-slide="1"
    :loop="false"
    @slide-change-transition-end="onSwipeChange"
  >
    <SwiperSlide v-for="(song, index) in threeSongs" :key="index">
      <div v-if="song.value" class="flex w-full gap-4">
        <div class="h-[30px] w-[30px]">
          <LoadImage
            :width="30"
            :height="30"
            round
            fit="cover"
            :src="song.value.picUrl || ''"
            :headers="song.value.picHeaders"
          >
            <template #loading>
              <van-icon name="music-o" size="22" />
            </template>
            <template #error>
              <van-icon name="music-o" size="22" />
            </template>
          </LoadImage>
        </div>

        <div class="flex flex-col justify-center truncate">
          <span class="text-xs font-bold text-[--van-text-color]">
            <span>{{ song.value.name }}</span>
            <span v-if="song.value.artists">-</span>
            <span>{{ joinSongArtists(song.value.artists) }}</span>
          </span>
        </div>
      </div>
    </SwiperSlide>
  </Swiper>
</template>

<style scoped lang="less"></style>
