<script setup lang="ts">
import type { SongShelf } from '@wuji-tauri/source-extension';
import { useStorage } from '@vueuse/core';
import { SongShelfType } from '@wuji-tauri/source-extension/enums';
import { showConfirmDialog, showToast } from 'vant';
import { computed, ref, shallowRef, watch } from 'vue';
import CompactDropdown from '@/components/CompactDropdown.vue';
import ContentState from '@/components/ContentState.vue';
import ImportPlaylist from '@/components/dialog/ImportPlaylist.vue';
import PosterCard from '@/components/grid/PosterCard.vue';
import MNavBar from '@/components/header/MNavBar.vue';
import ShelfSourceLine from '@/components/shelf/ShelfSourceLine.vue';
import ShelfToolbar from '@/components/shelf/ShelfToolbar.vue';
import WindowGrid from '@/components/shelf/WindowGrid.vue';
import MSongBar from '@/components/songbar/MSongBar.vue';
import WSongBar from '@/components/songbar/WSongBar.vue';
import { useAndroidOverlayBack } from '@/composables/useAndroidOverlayBack';
import { useShelfSources } from '@/hooks/useShelfSources';
import { router } from '@/router';
import { useDisplayStore, useDownloadStore, useSongShelfStore, useStore } from '@/store';
import { mediaKey } from '@/utils/shelfIdentity';
import { showPromptDialog } from '@/utils/usePromptDialog';

const shelfStore = useSongShelfStore();
const display = useDisplayStore();
const store = useStore();
const getSource = useShelfSources('song');
const downloads = useDownloadStore();
const search = ref('');
const filter = ref('all');
const sort = useStorage('shelf.song.sort', 'recent');
const pins = useStorage<string[]>('shelf.song.pinned', []);
const selected = shallowRef<SongShelf>();
const showActions = ref(false);
const grid = ref<{ reset: () => void; animateRemoval: () => void }>();
const sorts = [{ text: '最近收藏', value: 'recent' }, { text: '名称排序', value: 'name' }, { text: '歌曲最多', value: 'size' }];
function count(s: SongShelf) {
  if (s.type !== SongShelfType.playlist)
    return s.playlist.list?.list.length || 0;
  return Number(s.playlist.songCount) || s.playlist.list?.list.length || 0;
}
function source(s: SongShelf) {
  return s.type === SongShelfType.playlist ? getSource(s.playlist.sourceId) : { name: '自建歌单' };
}
function countLabel(s: SongShelf) {
  const partial = s.type === SongShelfType.playlist && !s.playlist.songCount && (s.playlist.list?.totalPage || 0) > 1;
  return `${partial ? '当前页 ' : ''}${count(s)} 首`;
}
const groups = computed(() => [
  { value: 'all', text: '全部歌单', count: shelfStore.songCreateShelf.length + shelfStore.songPlaylistShelf.length },
  { value: 'create', text: '自建', count: shelfStore.songCreateShelf.length },
  { value: 'playlist', text: '收藏', count: shelfStore.songPlaylistShelf.length },
]);
const playlists = computed(() => {
  const q = search.value.trim().toLowerCase();
  const pinned = new Set(pins.value);
  return [...shelfStore.songCreateShelf, ...shelfStore.songPlaylistShelf]
    .filter(s => (filter.value === 'all' || s.type === filter.value)
      && (!q || [s.playlist.name, s.playlist.creator?.name, source(s).name].some(v => v?.toLowerCase().includes(q))))
    .sort((a, b) => Number(pinned.has(mediaKey(b.playlist))) - Number(pinned.has(mediaKey(a.playlist)))
      || (sort.value === 'name' ? a.playlist.name.localeCompare(b.playlist.name, 'zh-CN') : sort.value === 'size' ? count(b) - count(a) : b.createTime - a.createTime));
});
watch([sort, search, filter], () => grid.value?.reset());

function open(s: SongShelf) {
  router.push({ name: 'SongShelfDetail', params: { shelfId: s.playlist.id }, query: { sourceId: s.playlist.sourceId } });
}
function more(s: SongShelf) {
  selected.value = s;
  showActions.value = true;
}
async function remove(s: SongShelf, verb: string) {
  const ok = await showConfirmDialog({
    title: `${verb}？`,
    message: `「${s.playlist.name}」${s.type === SongShelfType.create ? `中的 ${count(s)} 首歌曲将一并移除，无法撤销。` : '将从音乐收藏中移除。'}`,
    confirmButtonText: verb,
    confirmButtonColor: 'var(--van-danger-color)',
  }).catch(() => false);
  if (ok && shelfStore.removeSongShelf(s)) {
    grid.value?.animateRemoval();
    pins.value = pins.value.filter(id => id !== mediaKey(s.playlist));
    showToast(`已${verb}`);
  }
}
const options = computed(() => {
  const s = selected.value;
  if (!s)
    return [];
  const id = mediaKey(s.playlist);
  const pinned = pins.value.includes(id);
  const local = s.type === SongShelfType.create;
  const verb = local ? '删除歌单' : '取消收藏';
  return [
    { name: pinned ? '取消置顶' : '置顶', callback: () => {
      pins.value = pinned ? pins.value.filter(key => key !== id) : [...pins.value, id];
    } },
    ...(local
      ? [{ name: '重命名', callback: async () => {
          const name = await showPromptDialog({ title: '重命名歌单', defaultValue: s.playlist.name, formatter: v => v.slice(0, 60) });
          if (name)
            shelfStore.renameShelf(s, name);
        } }]
      : []),
    { name: '下载歌单', disabled: local && !count(s), callback: () => {
      const source = local ? undefined : store.getSongSource(s.playlist.sourceId);
      if (!local && !source)
        return showToast(getSource(s.playlist.sourceId).issue === 'missing' ? '歌单源不存在' : '请先启用歌单来源');
      downloads.startMusicPlaylistDownload(s.playlist, source);
    } },
    { name: verb, color: 'var(--van-danger-color)', callback: () => remove(s, verb) },
  ];
});

const showAddSheet = ref(false);
const showImportPlaylist = ref(false);

const addSheetActions = [
  {
    name: '创建歌单',
    callback: () => {
      showAddSheet.value = false;
      openCreateDialog();
    },
  },
  {
    name: '导入歌单',
    subname: '网易云音乐',
    callback: () => {
      showAddSheet.value = false;
      showImportPlaylist.value = true;
    },
  },
];

function createShelf(name: string) {
  name = name.trim();
  if (!name)
    return;
  if (shelfStore.songCreateShelf.some(item => item.playlist.name === name)) {
    showToast('收藏夹已存在');
    return;
  }
  shelfStore.createShelf(name);
}

function openCreateDialog() {
  showPromptDialog({
    title: '创建歌单',
    formatter: v => v.slice(0, 60),
    message: '请输入歌单名称',
    placeholder: '请输入歌单名称',
    defaultValue: '',
    confirmText: '创建',
    cancelText: '取消',
  }).then((name) => {
    if (name)
      createShelf(name);
  });
}

useAndroidOverlayBack(showActions);
useAndroidOverlayBack(showAddSheet);
</script>

<template>
  <div class="media-page flex h-full flex-col overflow-hidden">
    <MNavBar title="音乐收藏" right-text="新建 / 导入" :click-right="() => showAddSheet = true" />
    <ShelfToolbar v-model="filter" v-model:query="search" :tabs="groups" placeholder="歌单、创建者或来源">
      <CompactDropdown v-model="sort" label="排序" :options="sorts" />
    </ShelfToolbar>
    <button class="like media-card flex shrink-0 items-center gap-3 pb-4 text-left" @click="open(shelfStore.songLikeShelf)">
      <span class="grid h-11 w-11 place-items-center"><van-icon name="like" size="22" /></span>
      <span class="media-card-title flex-1">我喜欢的音乐</span>
      <span class="media-count">{{ count(shelfStore.songLikeShelf) }} 首</span>
      <van-icon name="arrow" color="var(--van-text-color-3)" />
    </button>
    <WindowGrid ref="grid" :items="playlists" :item-key="s => mediaKey(s.playlist)" kind="playlist">
      <template #default="{ item: s }">
        <div class="relative h-full" @contextmenu.prevent="more(s)">
          <PosterCard kind="playlist" :item="s.playlist" @click="open(s)">
            <template #prefix>
              <van-icon v-if="pins.includes(mediaKey(s.playlist))" name="top" color="var(--van-primary-color)" />
            </template>
            <ShelfSourceLine :source="source(s)" :details="[countLabel(s)]" />
          </PosterCard>
          <button class="poster-more" :aria-label="`管理 ${s.playlist.name}`" @click="more(s)">
            <van-icon name="ellipsis" />
          </button>
        </div>
      </template>
      <template #empty>
        <ContentState v-if="search" title="没有匹配的歌单" action="清除搜索" @action="search = ''" />
        <ContentState v-else icon="music-o" title="还没有歌单" action="新建或导入" @action="showAddSheet = true" />
      </template>
    </WindowGrid>
    <MSongBar v-if="display.isAppView" />
    <WSongBar v-else />
    <van-action-sheet v-model:show="showActions" class="media-sheet" :title="selected?.playlist.name" :actions="options" close-on-click-action cancel-text="取消" teleport="body" />
    <van-action-sheet v-model:show="showAddSheet" class="media-sheet" :actions="addSheetActions" cancel-text="取消" teleport="body" />
    <ImportPlaylist v-model:show="showImportPlaylist" />
  </div>
</template>

<style scoped>
.like { margin: 0 var(--media-gutter) var(--media-gap); border-bottom: 1px solid var(--van-border-color); border-radius: 0; }
.like > span:first-child {
  color: var(--van-danger-color);
  border-radius: var(--media-cover-radius);
  background: color-mix(in srgb, currentColor 10%, var(--van-background-2));
}
</style>
