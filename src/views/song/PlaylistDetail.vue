<script setup lang="ts">
import type {
  PlaylistInfo,
  SongInfo,
  SongShelf,
} from '@wuji-tauri/source-extension';
import type { SongSource } from '@/types';
import {
  MoreOptionsSheet,
  SongSelectShelfSheet,
} from '@wuji-tauri/components';
import { showFailToast, showLoadingToast, showToast } from 'vant';
import { onActivated, ref, watch } from 'vue';
import PlatformSwitch from '@/components/platform/PlatformSwitch.vue';
import { usePageDataLoader } from '@/hooks/usePageDataLoader';
import AppPlaylistDetail from '@/layouts/app/song/PlaylistDetail.vue';
import DesktopPlaylistDetail from '@/layouts/desktop/song/PlaylistDetail.vue';
import {
  useDownloadStore,
  useSongShelfStore,
  useStore,
  useSubscribeSourceStore,
} from '@/store';
import { ensureSource } from '@/utils/sourceAccess';

const { playlistId, sourceId } = defineProps({
  playlistId: String,
  sourceId: String,
});

const store = useStore();
const shelfStore = useSongShelfStore();
const subscribeStore = useSubscribeSourceStore();
const songSource = ref<SongSource>();
const playlist = ref<PlaylistInfo>();
const shouldReload = ref(false);

const currentPage = ref(1);

const moreOptions = ref(false);
const moreOptionsSong = ref<SongInfo>();
const showAddToShelfSheet = ref(false);

const { run: loadPage, loading, interrupted } = usePageDataLoader({
  onFailed: () => {
    shouldReload.value = true;
    showFailToast('加载失败，请检查网络或订阅源状态');
  },
});

function clear() {
  songSource.value = undefined;
  playlist.value = undefined;
  currentPage.value = 1;
  shouldReload.value = false;
}

async function toPage(pageNo?: number) {
  await loadPage(async (signal) => {
    shouldReload.value = false;

    if (!playlistId || !sourceId) {
      showFailToast('跳转参数错误');
      shouldReload.value = true;
      return true;
    }

    const loaded = await subscribeStore.waitForLoaded();
    if (signal.aborted)
      return true;
    if (!loaded) {
      showFailToast('订阅源加载超时，请稍后重试');
      shouldReload.value = true;
      return true;
    }

    const ensured = await ensureSource(sourceId!, 'song');
    if (signal.aborted)
      return true;
    if (!ensured.ok) {
      shouldReload.value = true;
      return true;
    }
    songSource.value = ensured.source;

    const item = store.getPlaylistInfo(songSource.value, playlistId);
    if (!item) {
      shouldReload.value = true;
      return false;
    }

    const detail = await store.songPlaylistDetail(
      songSource.value,
      item,
      pageNo,
      { silent: true },
    );

    if (signal.aborted)
      return true;

    if (!detail)
      return false;
    playlist.value = detail;
    currentPage.value = detail.list?.page || pageNo || 1;
    return true;
  });
}

async function playAll() {
  if (!playlist.value) {
    return;
  }
  const t = showLoadingToast({
    message: '加载中',
    duration: 0,
    closeOnClick: true,
    closeOnClickOverlay: false,
  });
  await store.songPlaylistPlayAll(playlist.value);
  t.close();
}

function addToShelf() {
  if (!playlist.value)
    return;
  const res = shelfStore.addPlaylistToShelf(playlist.value);
  if (res) {
    showToast('收藏成功');
  }
}

async function downloadAll() {
  if (!playlist.value || !songSource.value)
    return;
  const downloadStore = useDownloadStore();
  await downloadStore.startMusicPlaylistDownload(playlist.value, songSource.value);
}

function songAddToShelf(song: SongInfo, shelf: SongShelf) {
  shelfStore.addSongToShelf(song, shelf.playlist.id);
}

function showMoreOptions(_playlist: PlaylistInfo, song: SongInfo) {
  moreOptionsSong.value = song;
  moreOptions.value = true;
}

watch(
  [() => playlistId, () => sourceId],
  () => {
    clear();
    toPage();
  },
  { immediate: true },
);

onActivated(() => {
  if (!loading.value && (interrupted.value || shouldReload.value)) {
    toPage(currentPage.value || 1);
  }
});
</script>

<template>
  <PlatformSwitch>
    <template #app>
      <AppPlaylistDetail
        :playlist="playlist" :loading="loading" :source-name="songSource?.item.name" :failed="!loading && shouldReload"
        :page-no="currentPage"
        :in-shelf="shelfStore.playlistInShelf(playlist)"
        :to-page="(_playlist, pageNo) => toPage(pageNo)"
        :play-all="playAll"
        :add-to-shelf="addToShelf"
        :download-all="downloadAll"
        @retry="toPage(currentPage)"
      />
    </template>
    <template #desktop>
      <DesktopPlaylistDetail
        :playlist="playlist" :loading="loading" :source-name="songSource?.item.name" :failed="!loading && shouldReload"
        :page-no="currentPage"
        :in-shelf="shelfStore.playlistInShelf(playlist)"
        :to-page="(_playlist, pageNo) => toPage(pageNo)"
        :play-all="playAll"
        :add-to-shelf="addToShelf"
        :download-all="downloadAll"
        :show-more-options="showMoreOptions"
        @retry="toPage(currentPage)"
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
      :add-to-shelf="songAddToShelf"
    />
  </PlatformSwitch>
</template>

<style scoped lang="less"></style>
