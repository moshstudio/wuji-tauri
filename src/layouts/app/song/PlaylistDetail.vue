<script setup lang="ts">
import type { PlaylistInfo, SongInfo } from '@wuji-tauri/source-extension';
import { MSongCard, WSongCard } from '@wuji-tauri/components';
import { computed } from 'vue';
import ContentState from '@/components/ContentState.vue';
import DetailHeader from '@/components/detail/DetailHeader.vue';
import MediaGrid from '@/components/grid/MediaGrid.vue';
import MediaSkeleton from '@/components/grid/MediaSkeleton.vue';
import MNavBar from '@/components/header/MNavBar.vue';
import MPagination from '@/components/pagination/MPagination.vue';
import MSongBar from '@/components/songbar/MSongBar.vue';
import WSongBar from '@/components/songbar/WSongBar.vue';
import { router } from '@/router';
import { useDisplayStore, useSongShelfStore, useSongStore } from '@/store';
import { sameMedia } from '@/utils/shelfIdentity';

const props = withDefaults(defineProps<{
  playlist?: PlaylistInfo;
  pageNo?: number;
  inShelf?: boolean;
  failed?: boolean;
  loading?: boolean;
  sourceName?: string;
  toPage: (playlist: PlaylistInfo, pageNo: number) => void;
  playAll: (playlist: PlaylistInfo) => void;
  addToShelf: (playlist: PlaylistInfo) => void;
  downloadAll: (playlist: PlaylistInfo) => void;
  showMoreOptions?: (playlist: PlaylistInfo, song: SongInfo) => void;
}>(), { pageNo: 1 });

defineEmits<{ retry: [] }>();
const display = useDisplayStore();
const player = useSongStore();
const shelves = useSongShelfStore();
const songs = computed(() => props.playlist?.list?.list ?? []);
const pages = computed(() => Number(props.playlist?.list?.totalPage || props.playlist?.totalPage || 1));
const count = computed(() => props.playlist?.songCount || (pages.value === 1 ? songs.value.length : undefined));
</script>

<template>
  <div class="media-page flex h-full w-full flex-col overflow-hidden">
    <MNavBar title="歌单详情" />
    <div class="min-h-0 flex-1 overflow-y-auto">
      <ContentState v-if="!playlist && failed" title="歌单加载失败" error action="重新加载" @action="$emit('retry')" />
      <MediaSkeleton v-else-if="!playlist" kind="song" label="正在加载歌单" />
      <main v-else class="playlist media-reveal">
        <DetailHeader
          square icon="music-o" :title="playlist.name" :intro="playlist.desc"
          :cover="playlist.picUrl || songs[0]?.picUrl" :headers="playlist.picHeaders || songs[0]?.picHeaders"
        >
          <p v-if="playlist.creator?.name" class="truncate">
            {{ playlist.creator.name }}
          </p>
          <p class="truncate">
            {{ [sourceName, count != null ? `${count} 首` : ''].filter(Boolean).join(' · ') }}
          </p>
          <template #actions>
            <van-button size="small" type="primary" icon="play-circle-o" :disabled="!songs.length" @click="playAll(playlist)">
              播放全部
            </van-button>
            <van-button
              size="small" class="min-w-[6em]"
              @click="inShelf ? router.push({ name: 'SongShelf' }) : addToShelf(playlist)"
            >
              <template #icon>
                <Transition name="media-icon">
                  <van-icon :key="Number(inShelf)" :name="inShelf ? 'success' : 'star-o'" />
                </Transition>
              </template>
              {{ inShelf ? '已收藏' : '收藏' }}
            </van-button>
            <van-button size="small" :disabled="!songs.length" @click="downloadAll(playlist)">
              下载
            </van-button>
          </template>
        </DetailHeader>
        <div class="my-4 flex min-h-9 items-center justify-between gap-2">
          <h2 class="media-title">
            歌曲 <span class="media-count ml-1">{{ pages > 1 ? '本页 ' : '' }}{{ songs.length }} 首</span>
          </h2>
          <van-loading v-if="loading" size="16">
            正在加载歌曲
          </van-loading>
          <MPagination v-else-if="pages > 1" :page-no="pageNo" :page-count="pages" :to-page="n => toPage(playlist!, n)" />
        </div>
        <MediaGrid v-if="songs.length" kind="song">
          <template v-for="(song, i) in songs" :key="`${song.sourceId}/${song.id}/${i}`">
            <MSongCard
              v-if="display.isAppView" class="media-card" :cover-size="42" :song="song"
              :is-playing="player.isPlaying" :is-playing-song="sameMedia(song, player.playingSong)"
              :play="() => player.setPlayingList(songs, song)" :pause="player.onPause"
            />
            <WSongCard
              v-else class="media-card" :cover-size="42" :song="song"
              :is-playing="player.isPlaying" :is-playing-song="sameMedia(song, player.playingSong)"
              :play="() => player.setPlayingList(songs, song)" :pause="player.onPause"
              :in-like-shelf="shelves.songInLikeShelf(song)"
              :add-to-like-shelf="shelves.addSongToShelf" :remove-from-like-shelf="shelves.removeSongFromShelf"
              :show-more-options="item => showMoreOptions?.(playlist!, item)"
            />
          </template>
        </MediaGrid>
        <ContentState v-else icon="music-o" title="歌单中没有歌曲" action="重新加载" @action="$emit('retry')" />
      </main>
    </div>
    <MSongBar v-if="display.isAppView" />
    <WSongBar v-else />
  </div>
</template>

<style scoped>
.playlist { max-width: 1120px; margin: auto; padding: var(--media-gap) var(--media-gutter); }
</style>
