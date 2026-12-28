<script setup lang="ts">
import type { SongInfo } from '@wuji-tauri/source-extension';
import type { SongSource } from '@/types';
import { WSongCard } from '@wuji-tauri/components';
import { storeToRefs } from 'pinia';
import MediaGrid from '@/components/grid/MediaGrid.vue';
import PosterCard from '@/components/grid/PosterCard.vue';
import WHeader from '@/components/header/WHeader.vue';
import MPagination from '@/components/pagination/MPagination.vue';
import SearchStatus from '@/components/search/SearchStatus.vue';
import SourceLoading from '@/components/search/SourceLoading.vue';
import WSongBar from '@/components/songbar/WSongBar.vue';
import NoEnabledSourceEmpty from '@/components/source/NoEnabledSourceEmpty.vue';
import { router } from '@/router';
import { useSongShelfStore, useSongStore, useStore } from '@/store';
import { sameMedia } from '@/utils/shelfIdentity';

defineProps<{
  search: (value: string) => Promise<void>;
  recommend: (force?: boolean) => void;
  playlistToPage: (source: SongSource, pageNo: number) => void;
  songToPage: (source: SongSource, pageNo: number) => void;
  playSong: (source: SongSource, song: SongInfo) => void;
  openBaseUrl: (source: SongSource) => void;
  showMoreOptions: (source: SongSource, song: SongInfo) => void;
}>();
const searchValue = defineModel<string>('searchValue', {
  default: '',
});
const activeTabIndex = defineModel<number>('activeTabIndex', {
  default: 0,
});
const store = useStore();
const songStore = useSongStore();
const shelfStore = useSongShelfStore();
const { songSources } = storeToRefs(store);
</script>

<template>
  <div class="media-page flex h-full w-full flex-col overflow-hidden">
    <WHeader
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
      <van-tabs
        v-if="songSources.length"
        v-model:active="activeTabIndex"
        data-source-scroll
        shrink
        animated
        sticky
        offset-top="56px"
        class="h-full min-h-0 flex-1 overflow-y-auto"
      >
        <van-tab
          v-for="source in songSources.filter((s) => s.playlist || s.songList)"
          :key="source.item.id"
          :title="source.item.name"
          class="song-source"
        >
          <van-row
            v-if="source.playlist && source.playlist.totalPage"
            justify="space-between"
          >
            <button class="media-title flex items-center gap-1" title="打开来源网站" @click="openBaseUrl(source)">
              歌单 <van-icon name="share-o" size="14" color="var(--van-text-color-2)" />
            </button>
            <MPagination
              :page-no="source.playlist.page"
              :page-count="source.playlist.totalPage"
              :to-page="(page) => playlistToPage(source, page)"
            />
          </van-row>
          <MediaGrid v-remember-scroll kind="playlist" horizontal class="py-3" @touchmove.stop>
            <PosterCard
              v-for="p in source.playlist?.list" :key="p.id" kind="playlist" :item="p"
              @click="router.push({ name: 'SongPlaylistDetail', params: { playlistId: p.id, sourceId: p.sourceId } })"
            />
          </MediaGrid>
          <div class="h-4" />
          <van-row
            v-if="source.songList && source.songList.totalPage"
            justify="space-between"
          >
            <button class="media-title flex items-center gap-1" title="打开来源网站" @click="openBaseUrl(source)">
              歌曲 <van-icon name="share-o" size="14" color="var(--van-text-color-2)" />
            </button>
            <MPagination
              :page-no="source.songList.page"
              :page-count="source.songList.totalPage"
              :to-page="(page) => songToPage(source, page)"
            />
          </van-row>
          <MediaGrid kind="song" class="py-3">
            <template v-for="p in source.songList?.list" :key="p.id">
              <WSongCard
                class="media-card"
                :cover-size="42"
                :song="p"
                :is-playing="songStore.isPlaying"
                :is-playing-song="sameMedia(p, songStore.playingSong)"
                :play="() => playSong(source, p)"
                :pause="() => songStore.onPause()"
                :in-like-shelf="shelfStore.songInLikeShelf(p)"
                :add-to-like-shelf="shelfStore.addSongToShelf"
                :remove-from-like-shelf="shelfStore.removeSongFromShelf"
                :show-more-options="(song) => showMoreOptions(source, song)"
              />
            </template>
          </MediaGrid>
        </van-tab>
      </van-tabs>
      <div v-else class="min-h-0 flex-1 overflow-y-auto">
        <NoEnabledSourceEmpty type="song" />
      </div>
    </div>
    <WSongBar class="flex-shrink-0" />
  </div>
</template>

<style scoped lang="less"></style>
