<script setup lang="ts">
import type { HotSource } from '@wuji-tauri/hot-api';
import { openUrl } from '@tauri-apps/plugin-opener';
import { hotSources } from '@wuji-tauri/hot-api';
import { showFailToast } from 'vant';
import { ref, watch } from 'vue';
import ContentState from '@/components/ContentState.vue';
import { useHotTopicsStore } from '@/store/hotTopicsStore';

const hot = useHotTopicsStore();
const showSources = ref(false);
const sourceGrid = ref<HTMLElement>();
const moreButton = ref<HTMLButtonElement>();
const brokenCovers = ref(new Set<string>());

watch(() => hot.active, () => hot.load(), { immediate: true });
watch(() => hot.current?.items, () => brokenCovers.value.clear());

function selectSource(id: HotSource) {
  hot.active = id;
  showSources.value = false;
}

function focusSelectedSource() {
  sourceGrid.value?.querySelector<HTMLButtonElement>('button[aria-pressed=true]')?.focus();
}

async function openInBrowser(url: string) {
  try {
    await openUrl(url);
  }
  catch (error) {
    console.error('Failed to open link:', error);
    showFailToast('打开失败，请检查默认浏览器');
  }
}
</script>

<template>
  <section class="topics relative" aria-label="热点榜单">
    <button
      ref="moreButton" class="all-sources media-tool" aria-label="全部热点来源" aria-haspopup="dialog"
      :aria-expanded="showSources" @click="showSources = true"
    >
      全部 <van-icon name="arrow-down" size="13" />
    </button>
    <van-tabs v-model:active="hot.active" swipeable :ellipsis="false" :duration="0.2">
      <van-tab v-for="source in hotSources" :key="source.id" :name="source.id" :title="source.title">
        <template v-if="hot.active === source.id">
          <ol
            v-if="hot.current?.items.length" :class="{ 'long-list': hot.current.items.length >= 100 }"
            :aria-label="`${source.title}热点`" :aria-busy="hot.current.loading"
          >
            <li v-for="(item, index) in hot.current.items" :key="item.url">
              <button class="topic-row media-card" :title="item.title" @click="openInBrowser(item.url)">
                <span class="topic-copy">
                  <span class="rank" aria-hidden="true">{{ index + 1 }}</span>
                  <span class="media-item-title line-clamp-2">{{ item.title }}</span>
                  <span v-if="item.desc && item.desc !== item.title" class="summary mt-1 block truncate">{{ item.desc }}</span>
                </span>
                <img
                  v-if="item.cover && !brokenCovers.has(item.cover)" class="thumbnail" :src="item.cover" alt=""
                  loading="lazy" decoding="async" referrerpolicy="no-referrer" @error="brokenCovers.add(item.cover)"
                >
              </button>
            </li>
          </ol>
          <div v-else-if="!hot.current || hot.current.loading" class="topic-loading" role="status" aria-busy="true">
            <span class="sr-only">正在加载热点</span>
            <div v-for="n in 6" :key="n" class="loading-row" aria-hidden="true">
              <span class="rank">{{ n }}</span>
              <span class="placeholder" :style="{ width: n % 2 ? '72%' : '58%' }" />
            </div>
          </div>
          <ContentState
            v-else :error="hot.current.failed" :title="hot.current.failed ? '热点加载失败' : '暂无热点'"
            action="重新加载" @action="hot.load(true)"
          />
        </template>
      </van-tab>
    </van-tabs>
    <van-action-sheet
      v-model:show="showSources" title="全部来源" class="media-sheet" teleport="body" close-on-popstate
      @opened="focusSelectedSource"
      @closed="moreButton?.focus({ preventScroll: true })" @keydown.esc="showSources = false"
    >
      <div ref="sourceGrid" class="source-grid">
        <button
          v-for="source in hotSources" :key="source.id" class="media-tool"
          :aria-pressed="source.id === hot.active" @click="selectSource(source.id)"
        >
          {{ source.title }}
        </button>
      </div>
    </van-action-sheet>
  </section>
</template>

<style scoped>
.topics {
  --van-tabs-line-height: 44px;
  --van-tabs-bottom-bar-height: 0;
  --van-tab-font-size: var(--media-control-size);
  --van-tab-active-text-color: var(--van-primary-color);
  --topic-gap: 10px;
  --rank-width: 20px;
}
.loading-row { display: flex; align-items: center; gap: var(--topic-gap); height: 60px; }
.topic-loading .rank { width: var(--rank-width); }
.placeholder { height: 12px; border-radius: 4px; background: var(--media-field); }
@media (prefers-reduced-motion: no-preference) {
  .topic-loading { animation: reveal-loading 120ms 150ms backwards; }
  @keyframes reveal-loading {
    from { opacity: 0; }
  }
}
.long-list { --rank-width: 28px; }
.all-sources {
  position: absolute;
  z-index: 1;
  top: 0;
  right: -8px;
  height: var(--van-tabs-line-height);
  color: var(--van-text-color-2);
}
.topics :deep(.van-tabs__wrap) {
  margin-right: 50px;
  margin-bottom: 2px;
  mask-image: linear-gradient(to left, transparent, black 12px);
}
.topics :deep(.van-tabs__nav--line) { padding-inline: 0 12px; gap: 2px; }
.topics :deep(.van-tab) { padding-inline: 0; min-width: 44px; flex: none; }
.topics :deep(.van-tab__text) { padding: 5px 10px; border-radius: 6px; }
.topics :deep(.van-tab--active .van-tab__text) { background: var(--media-selected); }
.source-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  padding: 0 var(--media-gutter) var(--media-space);
}
.source-grid button { min-height: 44px; padding-inline: 2px; overflow-wrap: anywhere; }
.source-grid [aria-pressed="true"] { color: var(--van-primary-color); font-weight: 600; background: var(--media-selected); }
.topic-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--topic-gap);
  width: 100%;
  min-height: 50px;
  padding-block: 12px;
  text-align: left;
  overflow-wrap: anywhere;
}
li + li .topic-row::before {
  content: '';
  position: absolute;
  inset: 0 0 auto calc(var(--rank-width) + var(--topic-gap));
  height: 1px;
  background: color-mix(in srgb, var(--van-border-color) 70%, transparent);
}
.topic-copy {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: var(--rank-width) minmax(0, 1fr);
  column-gap: var(--topic-gap);
}
.topic-copy .media-item-title { text-wrap: balance; }
.rank {
  font-size: 15px;
  line-height: 22px;
  font-variant-numeric: tabular-nums;
  text-align: center;
  color: var(--van-text-color-3);
}
li:nth-child(-n+3) .rank { font-weight: 600; color: var(--van-primary-color); }
.summary { grid-column: 2; font-size: var(--media-label-size); line-height: 20px; color: var(--van-text-color-3); }
.thumbnail {
  flex: none;
  width: 72px;
  aspect-ratio: 4 / 3;
  object-fit: cover;
  border-radius: var(--media-cover-radius);
  background: var(--media-field);
}
@container (max-width: 359px) {
  .topics { --topic-gap: 8px; }
  .thumbnail { width: 60px; }
}
@container (max-width: 319px) {
  .thumbnail { display: none; }
}
@container (min-width: 800px) {
  .topics { --topic-gap: 14px; }
  .thumbnail { width: 96px; aspect-ratio: 16 / 10; }
}
</style>
