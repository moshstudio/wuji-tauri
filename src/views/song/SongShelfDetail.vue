<script setup lang="ts">
import type { PlaylistInfo, SongInfo, SongShelf } from '@wuji-tauri/source-extension';
import type { ActionSheetAction } from 'vant';
import { LoadImage, SongTitle } from '@wuji-tauri/components';
import { SongShelfType } from '@wuji-tauri/source-extension/enums';
import { cloneDeep, shuffle } from 'lodash';
import { showConfirmDialog, showFailToast, showToast } from 'vant';
import { computed, onDeactivated, ref, shallowRef, watch } from 'vue';
import ContentState from '@/components/ContentState.vue';
import MediaSkeleton from '@/components/grid/MediaSkeleton.vue';
import MNavBar from '@/components/header/MNavBar.vue';
import MotionCollapse from '@/components/MotionCollapse.vue';
import MPagination from '@/components/pagination/MPagination.vue';
import WindowGrid from '@/components/shelf/WindowGrid.vue';
import MSongBar from '@/components/songbar/MSongBar.vue';
import WSongBar from '@/components/songbar/WSongBar.vue';
import { useAndroidOverlayBack } from '@/composables/useAndroidOverlayBack';
import { router } from '@/router';
import { useDisplayStore, useDownloadStore, useSongCacheStore, useSongShelfStore, useSongStore, useStore, useSubscribeSourceStore } from '@/store';
import { mediaKey, sameMedia } from '@/utils/shelfIdentity';
import { playlistPage, resolveSongShelf, songRows } from '@/utils/songShelf';
import { ensureSource } from '@/utils/sourceAccess';

const props = defineProps<{ shelfId: string; sourceId?: string }>();
const store = useStore();
const player = useSongStore();
const display = useDisplayStore();
const shelves = useSongShelfStore();
const downloads = useDownloadStore();
const subscriptions = useSubscribeSourceStore();

const shelf = computed(() => resolveSongShelf([shelves.songLikeShelf, ...shelves.songCreateShelf, ...shelves.songPlaylistShelf], props.shelfId, props.sourceId));
const local = computed(() => shelf.value?.type !== SongShelfType.playlist);
const page = ref<PlaylistInfo>();
const playlist = computed(() => page.value || shelf.value?.playlist);
const total = computed(() => Number(playlist.value?.list?.totalPage || playlist.value?.totalPage || 1));
const search = ref('');
const rows = computed(() => songRows(playlist.value?.list?.list || [], search.value));
const grid = ref<{ reset: () => void; animateRemoval: () => void }>();
const editing = ref(false);
const selected = ref(new Set<string>());
const picked = computed(() => rows.value.filter(row => selected.value.has(row.key)).map(row => row.song));
const busy = ref(false);
const loading = ref(false);
const menu = ref(false);
const menuTitle = ref('');
const actions = shallowRef<ActionSheetAction[]>([]);
const liked = computed(() => new Set(shelves.songLikeShelf.playlist.list?.list.map(mediaKey)));
let request = 0;

function exit() {
  editing.value = false;
  selected.value.clear();
}
function reset() {
  request++;
  loading.value = false;
  menu.value = false;
  page.value = undefined;
  search.value = '';
  exit();
}
useAndroidOverlayBack(editing, exit);
useAndroidOverlayBack(menu);
watch(shelf, reset, { immediate: true });
watch([search, page, shelf], () => {
  selected.value.clear();
  grid.value?.reset();
});
onDeactivated(() => {
  request++;
  loading.value = menu.value = false;
  exit();
});

async function toPage(number: number) {
  const current = shelf.value;
  if (!current || local.value || number < 1 || number > total.value)
    return;
  const token = ++request;
  loading.value = true;
  try {
    const loaded = await subscriptions.waitForLoaded();
    if (token !== request)
      return;
    if (!loaded)
      throw new Error('timeout');
    const ensured = await ensureSource(current.playlist.sourceId, 'song');
    if (!ensured.ok || token !== request)
      return;
    const detail = await store.songPlaylistDetail(ensured.source, cloneDeep(current.playlist), number, { silent: true });
    if (token !== request)
      return;
    const next = playlistPage(current.playlist, detail, number);
    if (!next)
      throw new Error('empty');
    page.value = next;
    exit();
  }
  catch {
    if (token === request)
      showFailToast('加载失败，请检查音源或重试');
  }
  finally {
    if (token === request)
      loading.value = false;
  }
}

async function playAll(random = false) {
  if (!playlist.value || busy.value)
    return;
  busy.value = true;
  try {
    if (!local.value && !search.value && !random) {
      await store.songPlaylistPlayAll(playlist.value);
      return;
    }
    const songs = rows.value.map(r => r.song);
    const list = random ? shuffle(songs) : songs;
    if (list.length)
      await player.setPlayingList(list, list[0]);
  }
  catch {
    showFailToast('播放失败，请检查音源');
  }
  finally {
    busy.value = false;
  }
}
function clickSong(song: SongInfo) {
  if (editing.value) {
    const key = mediaKey(song);
    if (selected.value.has(key))
      selected.value.delete(key);
    else selected.value.add(key);
  }
  else if (player.isPlaying && sameMedia(song, player.playingSong)) {
    player.onPause();
  }
  else {
    player.setPlayingList(rows.value.map(r => r.song), song);
  }
}
function select(invert: boolean) {
  selected.value = new Set(rows.value.filter(r => !invert || !selected.value.has(r.key)).map(r => r.key));
}

async function downloadSong(original: SongInfo) {
  const song = await player.resolveDownloadSong(original);
  if (!song)
    return showFailToast('当前音源仅提供试听，请先切换音源');
  const source = store.getSongSource(song.sourceId);
  if (!source)
    return showFailToast('找不到音源');
  const cached = await useSongCacheStore().getCachedSongFile(song);
  const url = cached ? '' : await player.getSongPlayUrl(song, { switchSource: false });
  if (cached || url)
    await downloads.startMusicDownload(song, source, url || '', song.playHeaders);
  else
    showFailToast('未获取到歌曲下载地址');
}
function downloadAll() {
  if (!playlist.value)
    return;
  const source = local.value ? undefined : store.getSongSource(playlist.value.sourceId);
  if (!local.value && !source)
    return showFailToast('找不到音源');
  downloads.startMusicPlaylistDownload(playlist.value, source);
}

async function remove(s: SongShelf, songs: SongInfo[]) {
  const ok = await showConfirmDialog({
    title: `从「${s.playlist.name}」移除？`,
    message: songs.length === 1 ? songs[0].name : `将移除 ${songs.length} 首歌曲。`,
    confirmButtonText: '移除',
    confirmButtonColor: 'var(--van-danger-color)',
  }).catch(() => false);
  if (!ok || s !== shelf.value)
    return;
  const count = shelves.changeSongs(s, songs, false);
  if (count)
    grid.value?.animateRemoval();
  showToast(`已移除 ${count} 首`);
  exit();
}
function add(songs: SongInfo[]) {
  const choices = [shelves.songLikeShelf, ...shelves.songCreateShelf].filter(s => s !== shelf.value);
  if (!choices.length) {
    menu.value = false;
    return showToast('请先创建其他歌单');
  }
  menuTitle.value = '添加到歌单';
  actions.value = choices.map(s => ({
    name: s.playlist.name,
    callback: () => {
      menu.value = false;
      const count = shelves.changeSongs(s, songs, true);
      showToast(count ? `已添加 ${count} 首，重复歌曲已跳过` : '歌单中已存在');
      exit();
    },
  }));
  menu.value = true;
}
function more(song: SongInfo) {
  const s = shelf.value;
  if (!s)
    return;
  menuTitle.value = song.name || '歌曲操作';
  actions.value = [
    { name: '添加到其他歌单', callback: () => add([song]) },
    { name: '下载歌曲', callback: () => {
      menu.value = false;
      downloadSong(song);
    } },
    ...(local.value
      ? [{ name: '从当前歌单移除', color: 'var(--van-danger-color)', callback: () => {
          menu.value = false;
          remove(s, [song]);
        } }]
      : []),
  ];
  menu.value = true;
}
</script>

<template>
  <div class="media-page flex h-full flex-col overflow-hidden">
    <MNavBar :title="playlist?.name || '歌单详情'" :click-left="editing ? exit : undefined">
      <template #right>
        <button v-if="shelf" class="media-action" @click="editing ? exit() : editing = true">
          {{ editing ? '完成' : '多选' }}
        </button>
      </template>
    </MNavBar>
    <template v-if="shelf && playlist">
      <div class="song-tools flex shrink-0 items-center gap-2 pt-3">
        <van-search v-model="search" class="flex-1" :placeholder="!local && total > 1 ? '搜索本页歌曲、歌手' : '搜索歌曲、歌手或专辑'" />
        <MPagination v-if="!local && total > 1" :page-no="playlist.list?.page || 1" :page-count="total" :to-page="toPage" />
      </div>
      <div class="song-tools song-actions flex shrink-0 flex-wrap items-center gap-2 py-3">
        <van-button size="small" type="primary" icon="play-circle-o" :loading="busy" :disabled="loading || (!rows.length && (local || !!search))" @click="playAll()">
          {{ search ? '播放结果' : '播放全部' }}
        </van-button>
        <van-button size="small" :disabled="loading || !rows.length || busy" @click="playAll(true)">
          {{ !local && total > 1 ? '随机播放本页' : '随机播放' }}
        </van-button>
        <van-button size="small" icon="down" :disabled="local && !playlist.list?.list.length" @click="downloadAll">
          下载全部
        </van-button>
        <van-loading v-if="loading" size="16" aria-label="正在更新歌单" />
        <button v-else-if="!local" aria-label="刷新本页" class="media-tool" @click="toPage(playlist.list?.page || 1)">
          <van-icon name="replay" />
        </button>
        <span class="media-count">{{ rows.length }} 首</span>
      </div>
      <MediaSkeleton v-if="loading && !rows.length" kind="song" label="正在加载歌曲" class="min-h-0 overflow-hidden" />
      <WindowGrid v-else ref="grid" :items="rows" :item-key="r => r.rowKey" kind="song">
        <template #default="{ item: r }">
          <div class="media-card flex h-full items-center" :class="{ 'is-selected': editing && selected.has(r.key) }" @contextmenu.prevent="more(r.song)">
            <button class="flex min-w-0 flex-1 items-center gap-3 py-2 text-left" :aria-pressed="editing ? selected.has(r.key) : undefined" @click="clickSong(r.song)">
              <span class="select-song" :class="{ editing }" aria-hidden="true">
                <van-icon :key="Number(selected.has(r.key))" :class="{ 'media-reveal': editing }" :name="selected.has(r.key) ? 'checked' : 'circle'" color="var(--van-primary-color)" size="20" />
              </span>
              <LoadImage :src="r.song.picUrl" :headers="r.song.picHeaders" :width="42" :height="42" :radius="5" class="shrink-0" reveal-cover>
                <template #error>
                  <van-icon name="music-o" size="20" />
                </template>
              </LoadImage>
              <span class="min-w-0 flex-1">
                <SongTitle :name="r.song.name" :current="sameMedia(r.song, player.playingSong)" :playing="player.isPlaying" />
                <span class="mt-1 block truncate text-xs text-[--van-text-color-2]">{{ r.artists || '未知歌手' }}</span>
              </span>
            </button>
            <div class="song-options" :class="{ editing }" :inert="editing">
              <button v-if="shelf.type !== SongShelfType.like" class="media-tool" :aria-label="liked.has(r.key) ? '取消喜欢' : '喜欢'" @click="liked.has(r.key) ? shelves.removeSongFromShelf(r.song) : shelves.addSongToShelf(r.song)">
                <Transition name="media-icon">
                  <van-icon :key="Number(liked.has(r.key))" :name="liked.has(r.key) ? 'like' : 'like-o'" :color="liked.has(r.key) ? '#e34d69' : undefined" />
                </Transition>
              </button>
              <button class="media-tool" :aria-label="`更多操作 ${r.song.name}`" @click="more(r.song)">
                <van-icon name="ellipsis" />
              </button>
            </div>
          </div>
        </template>
        <template #empty>
          <ContentState v-if="search" title="没有匹配的歌曲" action="清除搜索" @action="search = ''" />
          <ContentState v-else-if="local" title="歌单里还没有歌曲" action="去发现" @action="router.push({ name: 'Song' })" />
          <ContentState v-else title="暂无歌曲" action="重新加载" @action="toPage(1)" />
        </template>
      </WindowGrid>
      <MotionCollapse :show="editing" bottom>
        <div class="media-selection-bar">
          已选 {{ picked.length }}
          <button @click="select(false)">
            全选
          </button>
          <button @click="select(true)">
            反选
          </button>
          <button :disabled="!picked.length" class="text-[--van-primary-color] disabled:opacity-40" @click="add(picked)">
            添加到歌单
          </button>
          <button v-if="local" :disabled="!picked.length" class="remove text-[--van-danger-color] disabled:opacity-40" @click="remove(shelf, picked)">
            移除
          </button>
        </div>
      </MotionCollapse>
    </template>
    <ContentState v-else class="flex-1" title="未找到该歌单" hint="歌单可能已被移除或尚未同步。" action="返回音乐收藏" @action="router.replace({ name: 'SongShelf' })" />
    <MSongBar v-if="display.isAppView" />
    <WSongBar v-else />
    <van-action-sheet v-model:show="menu" class="media-sheet" :title="menuTitle" :actions="actions" cancel-text="取消" teleport="body" />
  </div>
</template>

<style scoped>
.song-tools { padding-inline: var(--media-gutter); background: var(--van-background-2); }
.song-tools + .song-tools { border-bottom: 1px solid var(--van-border-color); margin-bottom: 8px; }
.media-card .media-tool { font-size:18px; }
@media (max-width: 359px) {
  .song-actions {
    --van-button-small-padding: 0 8px;
    --van-button-small-font-size: 13px;
    gap: 5px;
  }
}
.select-song { display: grid; width: 0; margin-right: -12px; opacity: 0; overflow: hidden; flex: none; }
.select-song.editing { width: 20px; margin-right: 0; opacity: 1; }
.song-options { display: flex; flex: none; width: calc(2 * var(--media-control-height)); }
.song-options:has(> :only-child) { width: var(--media-control-height); }
.song-options.editing { opacity: 0; overflow: hidden; width: 0; }
@media (prefers-reduced-motion: no-preference) {
  .select-song { transition: width 200ms var(--motion-ease), margin-right 200ms var(--motion-ease), opacity 160ms; }
  .song-options { transition: opacity 160ms, width 200ms var(--motion-ease); }
}
</style>
