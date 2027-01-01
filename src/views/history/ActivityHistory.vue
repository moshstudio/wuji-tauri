<script setup lang="ts">
import type { Activity, ActivityKind } from '@/utils/recentActivity';
import { showConfirmDialog } from 'vant';
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import ContentState from '@/components/ContentState.vue';
import MediaGrid from '@/components/grid/MediaGrid.vue';
import ManagementPage from '@/components/ManagementPage.vue';
import MediaCover from '@/components/MediaCover.vue';
import ShelfSourceLine from '@/components/shelf/ShelfSourceLine.vue';
import { useResumeActivity } from '@/hooks/useResumeActivity';
import { useBookShelfStore, useComicShelfStore, useSettingStore, useSubscribeSourceStore, useVideoShelfStore } from '@/store';
import { useSongActivity } from '@/store/songActivity';
import { pinLeavingRow, vSwap } from '@/utils/motion';
import { activityHistory } from '@/utils/recentActivity';
import { createShelfSourceLookup } from '@/utils/shelf';

const router = useRouter();
const resume = useResumeActivity();
const settings = useSettingStore();
const subscriptions = useSubscribeSourceStore();
const books = useBookShelfStore();
const comics = useComicShelfStore();
const videos = useVideoShelfStore();
const songs = useSongActivity();
const labels = { all: '全部', book: '书籍', comic: '漫画', video: '影视', song: '音乐' };
const kind = ref<keyof typeof labels>('all');
watch(() => router.currentRoute.value, (route) => {
  if (route.name === 'ActivityHistory')
    kind.value = route.query.kind === 'song' ? 'song' : 'all';
}, { immediate: true });
const query = ref('');
const limit = ref(30);
const all = computed(() => settings.showViewHistory
  ? activityHistory(books.bookHistory, comics.comicHistory, videos.videoHistory, songs.history)
  : []);
function lookup(type: ActivityKind) {
  return createShelfSourceLookup(type, subscriptions.subscribeSources, subscriptions.isLoaded);
}
const sources = computed(() => ({ book: lookup('book'), comic: lookup('comic'), video: lookup('video'), song: lookup('song') }));
const matches = computed(() => {
  const text = query.value.trim().toLowerCase();
  return all.value.filter(row => !text || [row.title, row.detail, sources.value[row.kind](row.sourceId).name].some(s => s?.toLowerCase().includes(text)));
});
const results = computed(() => ({
  all: matches.value,
  book: matches.value.filter(row => row.kind === 'book'),
  comic: matches.value.filter(row => row.kind === 'comic'),
  song: matches.value.filter(row => row.kind === 'song'),
  video: matches.value.filter(row => row.kind === 'video'),
}));
const rows = computed(() => results.value[kind.value]);
const date = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
watch([kind, query], () => limit.value = 30);
function reset() {
  kind.value = 'all';
  query.value = '';
}

async function remove(row?: Activity) {
  const scope = row?.kind ?? kind.value;
  if (!settings.showViewHistory || (row ? !row.id || !row.sourceId : query.value.trim() || !rows.value.length))
    return;
  const target = row ? `「${row.title}」的记录` : `${labels[scope]}历史（${rows.value.length} 条）`;
  const confirmed = await showConfirmDialog({
    title: row ? '移除历史记录' : '清空历史记录',
    message: `确定移除${target}？收藏进度、音乐播放进度和队列会保留。已开启历史同步时，其他设备也会移除相应记录。`,
    confirmButtonText: '移除',
    confirmButtonColor: 'var(--van-danger-color)',
  }).catch(() => false);
  if (!confirmed)
    return;
  if (scope === 'all' || scope === 'book')
    books.clearBookHistory(row?.id, row?.sourceId);
  if (scope === 'all' || scope === 'comic')
    comics.clearComicHistory(row?.id, row?.sourceId);
  if (scope === 'all' || scope === 'song')
    songs.clearHistory(row?.id, row?.sourceId);
  if (scope === 'all' || scope === 'video')
    videos.clearVideoHistory(row?.id, row?.sourceId);
}
</script>

<template>
  <ManagementPage
    title="浏览历史" :right-text="rows.length && !query.trim() ? '清空' : ''"
    :reset-on="JSON.stringify([kind, query])" @action="remove()"
  >
    <template v-if="all.length" #tools>
      <van-tabs v-model:active="kind" shrink :ellipsis="false">
        <van-tab v-for="(label, key) in labels" :key="key" :name="key">
          <template #title>
            {{ label }} <span class="media-count">{{ results[key].length }}</span>
          </template>
        </van-tab>
      </van-tabs>
      <div class="mt-3">
        <van-search v-model="query" placeholder="搜索作品、章节或来源" aria-label="搜索浏览历史" />
      </div>
    </template>
    <ContentState
      v-if="!settings.showViewHistory" icon="closed-eye" title="已隐藏浏览历史"
      action="前往设置" @action="router.push({ name: 'Setting' })"
    />
    <template v-else>
      <p v-if="!settings.recordHistory" class="mb-3 text-sm text-[--van-text-color-2]">
        已暂停记录新的阅读、观看和播放历史
      </p>
      <ContentState v-if="!all.length" icon="clock-o" title="暂无浏览历史" />
      <ContentState v-else-if="!rows.length" title="没有匹配的历史记录" action="查看全部" @action="reset" />
      <MediaGrid v-else v-swap="kind" kind="list" class="relative">
        <TransitionGroup :key="kind" name="media-rows" @before-leave="pinLeavingRow">
          <article v-for="row in rows.slice(0, limit)" :key="JSON.stringify([row.kind, row.sourceId, row.id])" class="media-card relative min-w-0">
            <button class="flex h-full w-full items-center gap-3 py-3 text-left lg:gap-4" @click="resume(row)">
              <MediaCover class="cover" :kind="row.kind" :title="row.title" :src="row.cover" :headers="row.headers" />
              <span class="flex min-w-0 flex-1 flex-col gap-2 text-xs">
                <span class="media-card-title truncate pr-8" :data-kind="row.kind" :title="row.title">{{ row.title }}</span>
                <ShelfSourceLine :source="sources[row.kind](row.sourceId)" :details="[labels[row.kind]]" />
                <span class="truncate text-[--van-primary-color]">{{ row.detail || row.label }}</span>
                <span v-if="row.lastReadTime" class="truncate text-[--van-text-color-2]">{{ date.format(row.lastReadTime) }}</span>
              </span>
            </button>
            <button class="remove" :aria-label="`移除 ${row.title} 的记录`" @click="remove(row)">
              <van-icon name="cross" size="15" />
            </button>
          </article>
        </TransitionGroup>
      </MediaGrid>
      <van-button v-if="rows.length > limit" block plain class="mt-3" @click="limit += 30">
        显示更多 · 剩余 {{ rows.length - limit }} 条
      </van-button>
    </template>
  </ManagementPage>
</template>

<style scoped>
.cover { width: var(--media-book-width); height: var(--media-book-height); }
.remove { position:absolute; right:4px; top:8px; width:36px; height:36px; color:var(--van-text-color-2); }
</style>
