<script setup lang="ts">
import type { Interest, MediaRow } from '@/utils/discovery';
import { computed, defineAsyncComponent, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import logo from '@/assets/wuji.png';
import ContentState from '@/components/ContentState.vue';
import MediaTile from '@/components/MediaTile.vue';
import RecentActivity from '@/components/RecentActivity.vue';
import { RECOMMENDATION_LIMIT, useDiscovery } from '@/hooks/useDiscovery';
import { useBookShelfStore, useComicShelfStore, useDisplayStore, useSettingStore, useSongStore, useSubscribeSourceStore, useVideoShelfStore } from '@/store';
import { useHotTopicsStore } from '@/store/hotTopicsStore';
import { useSongActivity } from '@/store/songActivity';
import { mediaKinds, mediaRows, rankRecommendations } from '@/utils/discovery';
import { vTabSlide } from '@/utils/motion';
import { songResumePlan, songTime } from '@/utils/songResume';

const HotTopics = defineAsyncComponent(() => import('./HotTopics.vue'));
const router = useRouter();
const display = useDisplayStore();
const settings = useSettingStore();
const subscriptions = useSubscribeSourceStore();
const books = useBookShelfStore();
const comics = useComicShelfStore();
const videos = useVideoShelfStore();
const songs = useSongStore();
const music = useSongActivity();
const resume = computed(() => songResumePlan(music.progress[0], music.queue[0]));
const { visible, jobs, busy, error, failed, finished, run, stop, open } = useDiscovery('recommend');
const page = ref(0);
const topic = ref(false);
const hot = useHotTopicsStore();
const links = [
  { name: 'OfflineBooks', icon: 'bookmark-o', label: '离线书库' },
  { name: 'SourceCheck', icon: 'passed', label: '源检测' },
  { name: 'SourceMarket', icon: 'shop-o', label: '订阅市场' },
  { name: 'DownloadManager', icon: 'down', label: '下载管理' },
];

const interests = computed<Interest[]>(() => {
  if (!settings.showViewHistory || !settings.recordHistory)
    return [];
  return [
    ...books.bookHistory.map(h => ({ kind: 'book' as const, item: h.book, time: h.lastReadTime })),
    ...comics.comicHistory.map(h => ({ kind: 'comic' as const, item: h.comic, time: h.lastReadTime })),
    ...videos.videoHistory.map(h => ({ kind: 'video' as const, item: h.video, time: h.lastReadTime })),
  ];
});
const suggestions = computed(() => {
  const candidates: MediaRow[] = [];
  const refreshed = new Map(jobs.value.map(job => [job.kind + job.source.id, job]));
  for (const { kind, item, list } of visible.value) {
    const job = refreshed.get(kind + item.id);
    const rows = job && job.source === item && job.rows.length ? job.rows : mediaRows(kind, item, list, RECOMMENDATION_LIMIT);
    candidates.push(...rows);
  }
  return rankRecommendations(candidates, interests.value);
});
const shown = computed(() => suggestions.value.slice(page.value * 6, page.value * 6 + 6));
const commonSource = computed(() => {
  const [first, ...rest] = shown.value;
  if (!first || !rest.length || rest.some(row => row.sourceId !== first.sourceId || row.kind !== first.kind))
    return '';
  return `${mediaKinds[first.kind].label} · ${first.sourceName}`;
});
watch(suggestions, (rows) => {
  if (page.value * 6 >= rows.length)
    page.value = 0;
});

function refresh() {
  page.value = 0;
  void run();
}
</script>

<template>
  <div class="dashboard media-page h-full overflow-y-auto">
    <main class="mx-auto max-w-[1120px] px-[--media-gutter]">
      <header class="masthead">
        <div class="flex shrink-0 items-center gap-2">
          <slot />
          <img v-if="!display.isAppView" :src="logo" width="30" height="30" alt="">
          <h1 class="media-page-title tracking-wider">
            无极<span class="sr-only">首页</span>
          </h1>
        </div>
        <button class="media-search-link flex min-w-0 items-center gap-2 bg-[--media-field] px-3 text-sm text-[--van-text-color-2]" aria-label="全局搜索" @click="router.push({ name: 'GlobalSearch' })">
          <van-icon name="search" size="19" />
          <span class="truncate">搜索作品</span>
          <kbd v-if="!display.isAppView" class="ml-auto shrink-0 font-sans text-xs">Ctrl K</kbd>
        </button>
        <nav class="toolbar" aria-label="常用工具">
          <button v-for="link in links" :key="link.name" @click="router.push({ name: link.name })">
            <van-icon :name="link.icon" size="19" />
            {{ link.label }}
          </button>
        </nav>
      </header>
      <RecentActivity />
      <div v-if="settings.showViewHistory && (music.history.length || (resume && !songs.isPlaying))" class="mt-4 flex items-center gap-3">
        <button
          v-if="resume && !songs.isPlaying" class="media-card flex min-w-0 flex-1 items-center gap-3 py-2 text-sm"
          :disabled="songs.preparingSong" @click="songs.resumeSong()"
        >
          <van-icon name="play-circle-o" color="var(--van-primary-color)" size="22" />
          <span class="shrink-0">接着听</span>
          <span class="media-card-title truncate">{{ resume.song.name || '未知歌曲' }}</span>
          <span class="ml-auto shrink-0 text-xs text-[--van-text-color-2]">{{ songTime(resume.position) }} · {{ resume.songs.length }} 首</span>
        </button>
        <button v-if="music.history.length" class="media-action shrink-0" @click="router.push({ name: 'ActivityHistory', query: { kind: 'song' } })">
          播放历史
        </button>
      </div>
      <button
        v-if="settings.showViewHistory && songs.playingSong?.id && (songs.isPlaying || !resume)" class="media-card mt-4 flex w-full items-center gap-3 py-2 text-sm"
        @click="router.push({ name: 'SongPlayView' })"
      >
        <van-icon name="music-o" color="var(--van-primary-color)" size="21" />
        <span class="shrink-0 text-[--van-text-color-2]">{{ songs.isPlaying ? '正在播放' : '上次播放' }}</span>
        <span class="media-card-title truncate">{{ songs.playingSong.name }}</span>
        <van-icon class="ml-auto" name="arrow" />
      </button>
      <div v-tab-slide="topic" class="discovery-tabs relative -mx-2 mt-[--media-gap] flex flex-wrap items-center gap-1" :class="topic ? 'mb-1.5' : 'mb-4'">
        <button class="media-tab" :title="interests.length ? '按本机近期阅读和观看记录排序' : undefined" :aria-pressed="!topic" @click="topic = false">
          {{ interests.length ? '为你推荐' : '发现' }}
        </button>
        <button class="media-tab" :aria-pressed="topic" @click="topic = true">
          热点
        </button>
        <div v-if="topic && hot.current?.items.length" class="ml-auto flex items-center gap-1">
          <span class="text-xs text-[--van-text-color-3]" role="status">
            {{ hot.updateLabel }}
          </span>
          <button class="media-action" :disabled="hot.current.loading" @click="hot.load(true)">
            <van-icon name="replay" /> 刷新
          </button>
        </div>
        <div v-else-if="!topic && visible.length" class="ml-auto flex items-center gap-1">
          <button v-if="busy" class="media-action" @click="stop">
            停止 ({{ finished }}/{{ jobs.length }})
          </button>
          <template v-else>
            <button v-if="suggestions.length > 6" class="media-action" @click="page = (page + 1) % Math.ceil(suggestions.length / 6)">
              换一批
            </button>
            <button v-if="suggestions.length" class="media-action" @click="refresh">
              <van-icon name="replay" /> 刷新
            </button>
          </template>
        </div>
      </div>
      <div class="discovery-content">
        <Transition name="discovery">
          <div v-if="topic" class="topic-panel pb-12">
            <HotTopics />
          </div>
          <section v-else class="pb-12">
            <p v-if="commonSource" class="mb-3 truncate text-[13px] text-[--van-text-color-2]">
              {{ commonSource }}
            </p>
            <div v-if="shown.length" class="discovery-content">
              <Transition name="discovery" appear>
                <div :key="page" class="recommendations">
                  <MediaTile v-for="row in shown" :key="row.key" :row="row" poster :hide-source="!!commonSource" @click="open(row)" />
                </div>
              </Transition>
            </div>
            <div v-else>
              <div v-if="busy || !subscriptions.isLoaded" class="recommendations" role="status" aria-label="正在加载推荐" aria-busy="true">
                <div v-for="n in 6" :key="n" class="aspect-[4/5] rounded-[--media-cover-radius] bg-[--media-field]" />
              </div>
              <ContentState v-else-if="error || (failed.length && failed.length === jobs.length)" error title="推荐加载失败" action="重新加载" @action="refresh" />
              <ContentState
                v-else
                :title="!visible.length ? '暂无可用的订阅源' : jobs.length ? '暂时没有新作品' : '从订阅源获取推荐'"
                :action="!visible.length ? '管理订阅源' : '加载推荐'"
                @action="!visible.length ? router.push({ name: 'SourceManage' }) : refresh()"
              >
                <template #icon>
                  <svg aria-hidden="true" viewBox="0 0 120 72" width="108" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
                    <path d="M4 64h112M15 64V14h13v50m0-42h11v42M18 22h7m-7 33h7" />
                    <circle cx="82" cy="41" r="23" />
                    <circle cx="82" cy="41" r="7" fill="var(--media-selected)" />
                    <path d="M67 41a15 15 0 0 1 15-15m15 15a15 15 0 0 1-15 15" />
                    <path d="m39 12 13-3 12 52-13 3z" stroke="var(--van-primary-color)" fill="var(--media-selected)" />
                    <path d="m42 23 12-3M50 55l12-3" stroke="var(--van-primary-color)" />
                  </svg>
                </template>
                <van-button v-if="!visible.length" size="small" type="primary" @click="router.push({ name: 'SourceMarket' })">
                  浏览订阅市场
                </van-button>
              </ContentState>
            </div>
            <button v-if="!busy && failed.length && shown.length" class="media-action mt-2" @click="run('', failed)">
              {{ failed.length }} 组推荐未返回，点击重试
            </button>
          </section>
        </Transition>
      </div>
    </main>
  </div>
</template>

<style scoped>
.discovery-content { display: grid; grid-template-columns: minmax(0, 1fr); align-items: start; }
.discovery-content > * { grid-area: 1 / 1; min-width: 0; }
/* 切源时让热点区至少撑满首页滚动容器，避免加载中或短榜单把滚动位置挤回顶部。 */
.topic-panel { min-height: 100cqh; overflow-anchor: none; }
.discovery-leave-active { pointer-events: none; }
@media (prefers-reduced-motion: no-preference) {
  .discovery-enter-active, .discovery-leave-active { transition: opacity 180ms; }
  .discovery-enter-from, .discovery-leave-to { opacity: 0; }
}
.dashboard {
  container-type: size;
  background: var(--van-background-2);
}
.masthead {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px var(--media-gap);
  padding-block: var(--media-gap) 14px;
  border-bottom: 1px solid var(--van-border-color);
}
.media-search-link { flex: 1; height: var(--media-control-height); }
.mobile-layout .media-search-link {
  position: relative;
}
.mobile-layout .media-search-link::after {
  position: absolute;
  inset: -4px 0;
  content: '';
}
.toolbar {
  display: flex;
  width: 100%;
  justify-content: space-between;
  gap: 4px;
}
.toolbar button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 40px;
  color: var(--van-text-color-2);
  font-size: 14px;
}
.discovery-tabs {
  --van-tab-font-size: var(--media-title-size);
  --van-tabs-bottom-bar-height: 2px;
}
.recommendations {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--media-gap) var(--media-space);
}
@container (max-width: 459px) {
  .toolbar button { flex: 1; flex-direction: column; font-size: 13px; }
}
@container (min-width: 800px) {
  .masthead { flex-wrap: nowrap; padding-block: 24px; }
  .toolbar { width: auto; margin-left: auto; gap: var(--media-gap); }
  .media-search-link { max-width: 360px; }
  .recommendations { grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 20px; }
}
</style>
