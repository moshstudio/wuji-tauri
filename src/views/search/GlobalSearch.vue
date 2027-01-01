<script setup lang="ts">
import type { PhotoItem, PlaylistInfo, VideoItem } from '@wuji-tauri/source-extension';
import type { Kind } from '@/utils/discovery';
import { showConfirmDialog } from 'vant';
import { computed, nextTick, onActivated, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import CompactDropdown from '@/components/CompactDropdown.vue';
import ContentState from '@/components/ContentState.vue';
import MediaGrid from '@/components/grid/MediaGrid.vue';
import MediaSkeleton from '@/components/grid/MediaSkeleton.vue';
import PosterCard from '@/components/grid/PosterCard.vue';
import MNavBar from '@/components/header/MNavBar.vue';
import MediaTile from '@/components/MediaTile.vue';
import MotionCollapse from '@/components/MotionCollapse.vue';
import { useDiscovery } from '@/hooks/useDiscovery';
import { useHorizontalSwipe } from '@/hooks/useHorizontalSwipe';
import { useDisplayStore } from '@/store';
import { filterMedia, mediaKinds } from '@/utils/discovery';
import { vSwap } from '@/utils/motion';
import { isFailure } from '@/utils/sourceBatch';

const router = useRouter();
const display = useDisplayStore();
const { jobs, visible, query, busy, failed, finished, error, run, stop, open } = useDiscovery('search');
const draft = ref('');
const kind = ref<Kind | 'all'>('all');
const sourceId = ref('');
const filter = ref('');
const filtersOpen = ref(false);
const gridKind = computed(() => kind.value === 'all' || kind.value === 'book' || kind.value === 'comic' ? 'list' : kind.value);
const limit = ref(30);
const input = ref<{ focus: () => void }>();
const results = ref<HTMLElement>();
const rows = computed(() => jobs.value.flatMap(job => job.rows));
const subset = computed(() => filterMedia(rows.value, kind.value, sourceId.value, filter.value));
const sources = computed(() => new Map(jobs.value
  .filter(job => kind.value === 'all' || job.kind === kind.value)
  .map(job => [job.source.id, job.source.name])));
const sourceOptions = computed(() => [
  { text: '所有来源', value: '' },
  ...Array.from(sources.value, ([value, text]) => ({ text, value })),
]);
const tabs = computed(() => {
  const available = new Set(jobs.value.map(job => job.kind));
  return (Object.keys(mediaKinds) as Kind[]).filter(k => available.has(k));
});
const counts = computed(() => {
  const counts = new Map<Kind, number>();
  for (const row of rows.value)
    counts.set(row.kind, (counts.get(row.kind) || 0) + 1);
  return counts;
});
const incomplete = computed(() => jobs.value.filter(job => job.state === 'stopped' || isFailure(job.state)));

function resetFilters() {
  kind.value = 'all';
  sourceId.value = '';
  filter.value = '';
  filtersOpen.value = false;
}

function submit(text = draft.value) {
  const keyword = text.trim();
  draft.value = keyword;
  resetFilters();
  if (keyword) {
    display.searchHistories = [keyword, ...display.searchHistories.filter(item => item !== keyword)].slice(0, 100);
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
  }
  void run(keyword);
}

function deleteHistory(word: string) {
  display.searchHistories = display.searchHistories.filter(item => item !== word);
}

async function clearHistory() {
  const confirmed = await showConfirmDialog({
    title: '清空搜索记录',
    message: `确定清空全部 ${display.searchHistories.length} 条搜索记录吗？`,
    confirmButtonText: '清空',
    confirmButtonColor: 'var(--van-danger-color)',
  }).catch(() => false);
  if (confirmed)
    display.searchHistories = [];
}

watch(jobs, () => {
  if (kind.value !== 'all' && !tabs.value.includes(kind.value))
    kind.value = 'all';
});
watch(sources, (available) => {
  if (sourceId.value && !available.has(sourceId.value))
    sourceId.value = '';
});
watch([query, sourceId, filter, kind], () => {
  limit.value = 30;
  if (results.value)
    results.value.scrollTop = 0;
});
useHorizontalSwipe(results, (step) => {
  const choices = ['all' as const, ...tabs.value];
  const next = choices[choices.indexOf(kind.value) + step];
  if (next)
    kind.value = next;
});
onActivated(async () => {
  await nextTick();
  const initial = history.state?.searchText;
  if (typeof initial === 'string' && initial.trim() && initial.trim() !== query.value)
    submit(initial);
  else if (!query.value)
    input.value?.focus();
});
</script>

<template>
  <div class="media-page search-page flex h-full flex-col overflow-hidden">
    <MNavBar title="全局搜索" right-text="检测源" :click-right="() => router.push({ name: 'SourceCheck' })" />
    <div class="shrink-0 bg-[--van-background-2]">
      <div class="search-width py-[--media-space]" data-global-search>
        <van-search
          ref="input" v-model="draft" show-action
          placeholder="输入作品名或关键词" aria-label="全局搜索" autocomplete="off"
          @search="submit()" @clear="submit('')"
        >
          <template #action>
            <button class="media-action" @click="submit()">
              搜索
            </button>
          </template>
        </van-search>
        <MotionCollapse :show="!!query && jobs.length > 0">
          <div class="mt-2 flex items-center gap-2">
            <van-tabs v-model:active="kind" class="min-w-0 flex-1" shrink :ellipsis="false">
              <van-tab name="all">
                <template #title>
                  全部 <span class="media-count">{{ rows.length }}</span>
                </template>
              </van-tab>
              <van-tab v-for="k in tabs" :key="k" :name="k">
                <template #title>
                  {{ mediaKinds[k].label }} <span class="media-count">{{ counts.get(k) || 0 }}</span>
                </template>
              </van-tab>
            </van-tabs>
            <button
              class="media-action" :aria-expanded="filtersOpen" aria-controls="result-filters"
              @click="filtersOpen = !filtersOpen"
            >
              <van-icon name="filter-o" />筛选{{ sourceId || filter ? ' ·' : '' }}
            </button>
          </div>
          <MotionCollapse :show="filtersOpen">
            <div id="result-filters" class="mt-2 flex items-center gap-2 text-sm">
              <CompactDropdown v-model="sourceId" label="按来源筛选" :options="sourceOptions" class="h-9 w-2/5 max-w-52 bg-[--media-field]" />
              <input v-model="filter" aria-label="过滤结果" type="search" placeholder="在结果中筛选" class="h-9 min-w-0 flex-1 rounded-lg bg-[--media-field] px-3">
            </div>
          </MotionCollapse>
          <MotionCollapse :show="!!(sourceId || filter)">
            <div class="mt-2 flex min-w-0 items-center gap-2 text-xs text-[--van-text-color-2]">
              <span class="min-w-0 flex-1 truncate">{{ [sources.get(sourceId), filter].filter(Boolean).join(' · ') }}</span>
              <button class="media-action" @click="sourceId = filter = ''">
                清除筛选
              </button>
            </div>
          </MotionCollapse>
        </MotionCollapse>
        <div v-if="busy || jobs.length" class="mt-2 flex min-h-9 items-center gap-2 text-xs tabular-nums text-[--van-text-color-2]">
          <div role="status" class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <van-loading v-if="busy" size="14" text-size="12" color="var(--van-primary-color)" text-color="var(--van-primary-color)">
              搜索中
            </van-loading>
            <span v-if="jobs.length">{{ busy ? '' : '已返回 ' }}{{ finished }}/{{ jobs.length }} 组 · 匹配 {{ subset.length }} 条</span>
            <span v-if="failed.length">{{ failed.length }} 组异常</span>
          </div>
          <button v-if="busy" class="media-action ml-auto" @click="stop">
            停止搜索
          </button>
          <button v-else-if="incomplete.length" class="media-action ml-auto" @click="run(query, incomplete)">
            重试未完成项 ({{ incomplete.length }})
          </button>
        </div>
      </div>
    </div>
    <div ref="results" class="min-h-0 flex-1 touch-pan-y overflow-y-auto">
      <div class="search-width py-[--media-gap]">
        <template v-if="!query">
          <div v-if="display.searchHistories.length" class="recent-queries media-reveal">
            <div class="col-span-full flex items-center justify-between">
              <h2 class="media-title">
                最近搜索
              </h2>
              <button type="button" class="media-action" aria-label="清空搜索记录" @click="clearHistory">
                <van-icon name="delete-o" />清空
              </button>
            </div>
            <div v-for="word in display.searchHistories" :key="word" class="recent-query flex min-w-0 items-center border-b border-[--van-border-color]">
              <button type="button" class="media-card flex min-w-0 flex-1 items-center gap-3 py-3 text-left text-sm" @click="submit(word)">
                <van-icon name="clock-o" size="16" color="var(--van-text-color-3)" />
                <span class="truncate">{{ word }}</span>
              </button>
              <button type="button" class="media-tool remove text-[--van-text-color-2]" :aria-label="`删除搜索记录 ${word}`" @click="deleteHistory(word)">
                <van-icon name="cross" size="15" />
              </button>
            </div>
          </div>
          <ContentState v-else title="输入关键词，搜索已启用的订阅源" />
        </template>
        <ContentState v-else-if="error" :title="error" error action="重新搜索" @action="run(query)" />
        <ContentState v-else-if="!jobs.length && !busy && visible.length" title="搜索已停止或来源已更新" action="重新搜索" @action="run(query)" />
        <ContentState v-else-if="!jobs.length && !busy" title="没有可搜索的来源" action="管理订阅源" @action="router.push({ name: 'SourceManage' })" />
        <MediaSkeleton v-else-if="busy && !subset.length" :label="jobs.length ? '等待匹配结果' : '正在加载订阅源'" />
        <ContentState v-else-if="!rows.length && incomplete.length === jobs.length" title="搜索未完成" error hint="可以重试未完成项，或检测来源的可用性。" />
        <ContentState v-else-if="!rows.length" title="没有找到匹配内容" hint="试试更短的关键词。" />
        <ContentState v-else-if="!subset.length" title="没有符合筛选条件的结果" action="清除筛选" @action="resetFilters" />
        <template v-else>
          <MediaGrid v-swap="kind" :kind="gridKind" class="search-results">
            <template v-for="row in subset.slice(0, limit)" :key="row.key">
              <PosterCard v-if="gridKind === 'video'" kind="video" :item="row.data as VideoItem" @click="open(row)">
                <span class="truncate">{{ row.sourceName }}</span>
                <span v-if="row.subtitle" class="truncate">{{ row.subtitle }}</span>
              </PosterCard>
              <PosterCard v-else-if="gridKind === 'photo'" kind="photo" :item="row.data as PhotoItem" @click="open(row)">
                <span class="truncate">{{ row.sourceName }}</span>
              </PosterCard>
              <PosterCard v-else-if="gridKind === 'playlist'" kind="playlist" :item="row.data as PlaylistInfo" @click="open(row)">
                <span class="truncate">{{ row.sourceName }}</span>
              </PosterCard>
              <MediaTile v-else :row="row" :compact="gridKind === 'song'" @click="open(row)" />
            </template>
          </MediaGrid>
          <van-button v-if="subset.length > limit" block plain round class="mt-3" @click="limit += 30">
            显示更多 · 剩余 {{ subset.length - limit }} 条
          </van-button>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.search-page { background: var(--van-background-2); }
/* 来源分批返回时只淡入新卡片，保留已显示的结果和滚动位置。 */
.search-results { animation: none; }
@media (prefers-reduced-motion: no-preference) {
  .search-results :deep(> .media-card) { animation: media-reveal 180ms ease-out; }
}
.recent-queries {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
  column-gap: var(--media-gap);
}
@media (hover: hover) and (pointer: fine) {
  .recent-query:not(:hover, :focus-within) .remove {
    opacity: 0;
    pointer-events: none;
  }
}
.search-width { max-width: 1120px; margin: auto; padding-inline: var(--media-gutter); }
.search-width :deep(.van-tabs__nav--line) { padding-inline: 0; }
.search-width :deep(.van-search__action) { padding-right: 0; }
</style>
