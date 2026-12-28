<script setup lang="ts">
import type { SongInfo } from '@wuji-tauri/source-extension';
import type { SongSource } from '@/types';
import { MSongCard } from '@wuji-tauri/components';
import { storeToRefs } from 'pinia';
import { ref } from 'vue';
import AppPullRefresh from '@/components/AppPullRefresh.vue';
import MediaGrid from '@/components/grid/MediaGrid.vue';
import PosterCard from '@/components/grid/PosterCard.vue';
import MHeader from '@/components/header/MHeader.vue';
import MPagination from '@/components/pagination/MPagination.vue';
import SearchStatus from '@/components/search/SearchStatus.vue';
import SourceLoading from '@/components/search/SourceLoading.vue';
import MSongBar from '@/components/songbar/MSongBar.vue';
import NoEnabledSourceEmpty from '@/components/source/NoEnabledSourceEmpty.vue';
import { router } from '@/router';
import { useSongStore, useStore } from '@/store';
import { sameMedia } from '@/utils/shelfIdentity';

const props = defineProps<{
  search: (value: string) => Promise<void>;
  recommend: (force?: boolean) => void;
  playlistToPage: (source: SongSource, pageNo: number) => void;
  songToPage: (source: SongSource, pageNo: number) => void;
  playSong: (source: SongSource, song: SongInfo) => void;
  openBaseUrl: (source: SongSource) => void;
}>();
const searchValue = defineModel<string>('searchValue', {
  default: '',
});
const activeTabIndex = defineModel<number>('activeTabIndex', {
  default: 0,
});

const store = useStore();
const songStore = useSongStore();
const { songSources } = storeToRefs(store);

const isRefreshing = ref(false);
async function onRefresh() {
  isRefreshing.value = true;
  try {
    await props.search(searchValue.value);
  }
  finally {
    isRefreshing.value = false;
  }
}
</script>

<template>
  <div class="media-page flex h-full w-full flex-col overflow-hidden">
    <MHeader
      v-model:value="searchValue"
      title="音乐"
      @search="() => search(searchValue)"
      @show-shelf="
        () => {
          router.push({ name: 'SongShelf' });
        }
      "
    />
    <SearchStatus />
    <SourceLoading kind="song" />
    <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <AppPullRefresh
        v-if="songSources.length"
        v-model="isRefreshing"
        v-remember-scroll data-source-scroll
        :head-height="100"
        class="main min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
        @refresh="onRefresh"
      >
        <van-tabs
          v-model:active="activeTabIndex"
          shrink
          animated
          sticky
          swipeable
          offset-top="56px"
        >
          <van-tab
            v-for="item in songSources.filter((s) => s.playlist || s.songList)"
            :key="`tab${item.item.id}`"
            :title="item.item.name"
            class="song-source"
          >
            <div>
              <van-row
                v-if="item.playlist && item.playlist.totalPage"
                justify="space-between"
              >
                <button class="media-title flex items-center gap-1" title="打开来源网站" @click="openBaseUrl(item)">
                  歌单 <van-icon name="share-o" size="14" color="var(--van-text-color-2)" />
                </button>
                <MPagination
                  :page-no="item.playlist.page"
                  :page-count="item.playlist.totalPage"
                  :to-page="(page) => playlistToPage(item, page)"
                />
              </van-row>
              <MediaGrid v-remember-scroll kind="playlist" horizontal class="py-3" @touchmove.stop>
                <PosterCard
                  v-for="p in item.playlist?.list" :key="p.id" kind="playlist" :item="p"
                  @click="router.push({ name: 'SongPlaylistDetail', params: { playlistId: p.id, sourceId: p.sourceId } })"
                />
              </MediaGrid>
              <div class="h-4" />
              <van-row
                v-if="item.songList && item.songList.totalPage"
                justify="space-between"
              >
                <button class="media-title flex items-center gap-1" title="打开来源网站" @click="openBaseUrl(item)">
                  歌曲 <van-icon name="share-o" size="14" color="var(--van-text-color-2)" />
                </button>
                <MPagination
                  :page-no="item.songList.page"
                  :page-count="item.songList.totalPage"
                  :to-page="(page) => songToPage(item, page)"
                />
              </van-row>
              <MediaGrid kind="song" class="py-3">
                <template v-for="p in item.songList?.list" :key="`song${p.id}`">
                  <MSongCard
                    class="media-card"
                    :cover-size="42"
                    :song="p"
                    :is-playing="songStore.isPlaying"
                    :is-playing-song="sameMedia(p, songStore.playingSong)"
                    :play="() => playSong(item, p)"
                    :pause="songStore.onPause"
                  />
                </template>
              </MediaGrid>
            </div>
          </van-tab>
        </van-tabs>
      </AppPullRefresh>
      <div v-else class="min-h-0 flex-1 overflow-y-auto">
        <NoEnabledSourceEmpty type="song" />
      </div>
    </div>
    <MSongBar class="shrink-0" />
  </div>
</template>

<style scoped lang="less"></style>
