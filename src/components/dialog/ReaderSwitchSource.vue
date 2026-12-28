<script setup lang="ts" generic="T extends ReaderItem">
import type { BookChapter } from '@wuji-tauri/source-extension';
import type { ReaderItem, ReaderKind } from '@/utils/readerSources';
import { showToast } from 'vant';
import { computed } from 'vue';
import ContentState from '@/components/ContentState.vue';
import { useStore } from '@/store';
import { resolveSwitchChapter } from '@/utils/bookSourceAccess';
import { mediaRows, rememberMedia } from '@/utils/discovery';
import { matchComicChapter, readerAuthor } from '@/utils/readerSources';

const props = defineProps<{
  kind: ReaderKind;
  item?: T;
  searchResult: T[];
  searching: boolean;
  searchProgress: { done: number; total: number; failed: number; catalogFailed: number };
  currentChapter?: BookChapter;
  search: (item?: T) => void;
  select: (item: T) => void;
}>();
const show = defineModel<boolean>('show', { required: true });
const store = useStore();
const comic = computed(() => props.kind === 'comic');
const unit = computed(() => comic.value ? '话' : '章');

const author = computed(() => props.item && readerAuthor(props.item, props.kind));

function sourceOf(item: T) {
  return (comic.value ? store.getComicSource(item.sourceId) : store.getBookSource(item.sourceId))?.item;
}

function match(item: T) {
  const current = props.currentChapter;
  if (!current || !item.chapters?.length)
    return;
  if (comic.value)
    return matchComicChapter(item.chapters, current, props.item?.chapters);
  return resolveSwitchChapter(item.chapters, current, current.id, props.item?.chapters);
}

const results = computed(() => props.searchResult.map((item) => {
  const latest = typeof item.latestChapter === 'string' ? item.latestChapter : item.latestChapter?.title;
  const count = item.chapters?.length || 0;
  const summary = [`共 ${count} ${unit.value}`, latest && `最新 ${latest}`, readerAuthor(item, props.kind)].filter(Boolean).join(' · ');
  return { item, count, summary, matched: match(item) };
}).sort((a, b) => Number(!!b.matched?.exact) - Number(!!a.matched?.exact) || b.count - a.count));

const emptyTitle = computed(() => {
  const { total, failed, catalogFailed } = props.searchProgress;
  if (!total)
    return '没有其他已启用的来源';
  if (catalogFailed)
    return '已找到同名作品，但未能获取章节目录';
  if (total === failed)
    return '搜索失败，请稍后重试';
  return '未找到可用的同名作品';
});

function choose(item: T) {
  const source = sourceOf(item);
  if (!source || source.disable) {
    showToast('该来源已停用或移除，请重新搜索');
    return;
  }
  const [row] = mediaRows(props.kind, source, { list: [item] });
  if (!row)
    return;
  rememberMedia(row);
  props.select(item);
}
</script>

<template>
  <van-dialog
    v-model:show="show" class="media-form-dialog reader-switch" width="min(460px, calc(100% - 32px))" teleport="body" close-on-click-overlay
    show-cancel-button cancel-button-text="关闭" :show-confirm-button="false"
  >
    <template #title>
      <div class="flex items-start gap-2 px-5 pb-2 text-left">
        <div class="min-w-0 flex-1">
          <h2 class="media-title">
            换源搜索
          </h2>
          <p class="mt-1 truncate text-sm font-normal" :title="item?.title">
            {{ item?.title }}
          </p>
          <p v-if="author" class="truncate text-xs font-normal text-[--van-text-color-2]">
            {{ author }}
          </p>
          <p v-if="currentChapter?.title" class="mt-1 truncate text-xs font-normal text-[--van-text-color-2]">
            {{ comic ? '当前话' : '当前章节' }} · {{ currentChapter.title }}
          </p>
        </div>
        <button class="media-action" :disabled="searching" aria-label="重新搜索" title="重新搜索" @click="search(item)">
          <van-loading v-if="searching" size="18" />
          <van-icon v-else name="replay" size="18" />
        </button>
      </div>
      <p v-if="searching || results.length || searchProgress.failed || searchProgress.catalogFailed" role="status" class="px-5 pb-2 text-left text-xs font-normal text-[--van-text-color-2]">
        {{ searching ? `搜索中 ${searchProgress.done} / ${searchProgress.total}` : `可用来源 ${results.length} 个` }}
        <span v-if="searchProgress.failed"> · {{ searchProgress.failed }} 个搜索失败</span>
        <span v-if="searchProgress.catalogFailed"> · {{ searchProgress.catalogFailed }} 个目录不可用</span>
      </p>
    </template>
    <ContentState v-if="!searching && !results.length" :title="emptyTitle" action="重新搜索" @action="search(item)" />
    <van-cell
      v-for="{ item: result, summary, matched } in results" :key="JSON.stringify([result.sourceId, result.id])"
      center is-link @click="choose(result)"
    >
      <template #title>
        <div class="flex items-center gap-2">
          <strong class="media-item-title truncate">{{ sourceOf(result)?.name || result.sourceId }}</strong>
          <van-tag v-if="matched?.exact" plain type="success" class="shrink-0">
            含本{{ unit }}
          </van-tag>
        </div>
        <p class="truncate text-xs leading-5 text-[--van-text-color-2]" :title="summary">
          {{ summary }}
        </p>
        <p v-if="matched" class="truncate text-xs leading-5" :class="matched.exact ? 'text-[--van-success-color]' : 'text-[--van-text-color-2]'">
          {{ matched.exact ? '匹配' : '预计跳转' }} · {{ matched.chapter.title }}
        </p>
        <p v-else-if="comic && currentChapter" class="text-xs leading-5 text-[--van-text-color-2]">
          未匹配本话 · 前往目录选话
        </p>
      </template>
    </van-cell>
  </van-dialog>
</template>

<style scoped>
:global(.reader-switch .van-dialog__content) { max-height: min(55dvh, max(72px, 95dvh - 210px)); }
:global(.reader-switch .van-cell__title) { min-width: 0; }
</style>
