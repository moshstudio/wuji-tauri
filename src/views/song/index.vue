<script setup lang="ts">
import type { SongInfo, SongShelf } from '@wuji-tauri/source-extension';
import type { SongSource } from '@/types';
import {
  MoreOptionsSheet,
  SongSelectShelfSheet,
} from '@wuji-tauri/components';
import { storeToRefs } from 'pinia';
import { showLoadingToast } from 'vant';
import { ref } from 'vue';
import PlatformSwitch from '@/components/platform/PlatformSwitch.vue';
import { useSourceSearch } from '@/hooks/useSourceSearch';
import AppSongList from '@/layouts/app/song/SongList.vue';
import DesktopSongList from '@/layouts/desktop/song/SongList.vue';
import {
  useSongShelfStore,
  useSongStore,
  useStore,
  useSubscribeSourceStore,
} from '@/store';
import { shouldLoadHomeRecommend } from '@/utils/homeRecommend';

const store = useStore();
const songStore = useSongStore();
const shelfStore = useSongShelfStore();
const subscribeStore = useSubscribeSourceStore();
const { songSources } = storeToRefs(store);

const searchValue = ref('');
const activeTabIndex = ref(0);

const moreOptions = ref(false);
const moreOptionsSong = ref<SongInfo>();
const showAddToShelfSheet = ref(false);

const search = useSourceSearch(songSources, searchValue, recommend, {
  playlist: (source, text, signal) => store.songSearchPlaylist(source, text, 1, signal),
  songList: (source, text, signal) => store.songSearchSong(source, text, 1, signal),
}, () => subscribeStore.waitForLoaded(10000, false));

async function recommend(force: boolean = false) {
  await Promise.all(songSources.value.flatMap((source) => {
    const pending = [];
    if (shouldLoadHomeRecommend(source.item.id, source.playlist, force, 'playlist'))
      pending.push(store.songRecommendPlayist(source));
    if (shouldLoadHomeRecommend(source.item.id, source.songList, force, 'songList'))
      pending.push(store.songRecommendSong(source));
    return pending;
  }));
}

async function playlistToPage(source: SongSource, pageNo: number) {
  const toast = showLoadingToast({
    message: '加载中',
    duration: 0,
    closeOnClick: true,
    closeOnClickOverlay: false,
  });
  try {
    if (!searchValue.value) {
      await store.songRecommendPlayist(source, pageNo);
    }
    else {
      await store.songSearchPlaylist(source, searchValue.value, pageNo);
    }
  }
  finally {
    toast.close();
  }
}
async function songToPage(source: SongSource, pageNo: number) {
  const toast = showLoadingToast({
    message: '加载中',
    duration: 0,
    closeOnClick: true,
    closeOnClickOverlay: false,
  });
  try {
    if (!searchValue.value) {
      await store.songRecommendSong(source, pageNo);
    }
    else {
      await store.songSearchSong(source, searchValue.value, pageNo);
    }
  }
  finally {
    toast.close();
  }
}

async function playSong(source: SongSource, song: SongInfo) {
  if (!source.songList?.list.length) {
    return;
  }
  const songs = source.songList.list;
  songStore.setPlayingList(songs, song);
}

function addToShelf(song: SongInfo, shelf: SongShelf) {
  shelfStore.addSongToShelf(song, shelf.playlist.id);
}

function showMoreOptions(_source: SongSource, song: SongInfo) {
  moreOptionsSong.value = song;
  moreOptions.value = true;
}

async function openBaseUrl(source: SongSource) {
  const sc = await store.sourceClass(source.item);
  if (sc && sc.baseUrl) {
    // open(sc.baseUrl);
  }
}
</script>

<template>
  <PlatformSwitch>
    <template #app>
      <AppSongList
        v-model:search-value="searchValue"
        v-model:active-tab-index="activeTabIndex"
        :search="search"
        :recommend="recommend"
        :playlist-to-page="playlistToPage"
        :song-to-page="songToPage"
        :open-base-url="openBaseUrl"
        :play-song="playSong"
      />
    </template>
    <template #desktop>
      <DesktopSongList
        v-model:search-value="searchValue"
        v-model:active-tab-index="activeTabIndex"
        :search="search"
        :recommend="recommend"
        :playlist-to-page="playlistToPage"
        :song-to-page="songToPage"
        :open-base-url="openBaseUrl"
        :play-song="playSong"
        :show-more-options="showMoreOptions"
      />
    </template>
    <MoreOptionsSheet
      v-model="moreOptions"
      :actions="[
        {
          name: '添加到收藏夹',
          color: 'var(--van-primary-color)',
          callback: () => {
            moreOptions = false;
            showAddToShelfSheet = true;
          },
        },
      ]"
    />
    <SongSelectShelfSheet
      v-if="moreOptionsSong"
      v-model:show="showAddToShelfSheet"
      :song="moreOptionsSong"
      :shelfs="shelfStore.songCreateShelf"
      :add-to-shelf="addToShelf"
    />
  </PlatformSwitch>
</template>

<style scoped lang="less"></style>
