<script setup lang="ts">
import type { OfflineBook } from '@/utils/offlineBooks';
import { showConfirmDialog, showFailToast, showSuccessToast } from 'vant';
import { computed, onActivated, onDeactivated, onUnmounted, ref, shallowRef } from 'vue';
import { useRouter } from 'vue-router';
import ContentState from '@/components/ContentState.vue';
import MNavBar from '@/components/header/MNavBar.vue';
import { useBookResume } from '@/hooks/useBookResume';
import { useBookChapterStore } from '@/store';
import { extractChapterNumber } from '@/utils/bookSourceAccess';
import { offlineBooks } from '@/utils/offlineBooks';

const router = useRouter();
const cache = useBookChapterStore();
const { resumeCached } = useBookResume();
const entries = shallowRef<OfflineBook[]>([]);
const loading = ref(false);
const error = ref(false);
const deleting = ref('');
const keyword = ref('');
const books = computed(() => entries.value.filter(book => book.title.toLowerCase().includes(keyword.value.trim().toLowerCase())));
const count = computed(() => entries.value.reduce((sum, item) => sum + item.chapters.length, 0));
let version = 0;

async function refresh() {
  const ticket = ++version;
  loading.value = true;
  error.value = false;
  try {
    const records = await cache.listCachedChapters();
    if (ticket === version)
      entries.value = offlineBooks(records, extractChapterNumber);
  }
  catch {
    if (ticket === version)
      error.value = true;
  }
  finally {
    if (ticket === version)
      loading.value = false;
  }
}

async function remove(item: OfflineBook) {
  if (deleting.value)
    return;
  const ok = await showConfirmDialog({
    title: '清除此书缓存？',
    message: `将移除《${item.title}》的 ${item.chapters.length} 个缓存章节，保留书架、阅读历史和下载文件。`,
    confirmButtonText: '确认清除',
    confirmButtonColor: 'var(--van-danger-color)',
  }).then(() => true, () => false);
  if (!ok)
    return;
  deleting.value = item.cacheId;
  try {
    if (await cache.removeBookCache(item, true)) {
      showSuccessToast('此书缓存已清除');
      await refresh();
    }
    else {
      showFailToast('清除失败，请稍后重试');
    }
  }
  catch {
    showFailToast('缓存索引更新失败，请重新加载');
  }
  finally {
    deleting.value = '';
  }
}

onActivated(refresh);
function leave() {
  version++;
  entries.value = [];
}
onDeactivated(leave);
onUnmounted(leave);
</script>

<template>
  <div class="media-page flex h-full flex-col">
    <MNavBar title="离线书库" right-text="刷新" :click-right="refresh" />
    <div class="min-h-0 flex-1 overflow-y-auto">
      <main class="mx-auto max-w-3xl px-[--media-gutter] py-[--media-gap]">
        <div v-if="entries.length" class="mb-3">
          <van-search v-model="keyword" placeholder="搜索已缓存的书名" />
        </div>
        <p v-if="entries.length" class="mb-3 text-[13px] leading-5 text-[--van-text-color-2]">
          本机缓存 {{ entries.length }} 本，共 {{ count }} 章。阅读进度与书架共用，未缓存的章节需要联网。
        </p>
        <ContentState v-if="loading" title="正在读取缓存索引" loading />
        <ContentState v-else-if="error" title="缓存索引读取失败" error action="重新加载" @action="refresh" />
        <ContentState v-else-if="!entries.length" icon="bookmark-o" title="还没有缓存章节" hint="联网阅读时会自动缓存正文和后续章节。" action="浏览书籍" @action="router.push({ name: 'Book' })" />
        <ContentState v-else-if="!books.length" title="没有匹配的书籍" action="清除筛选" @action="keyword = ''" />
        <div v-for="item in books" v-else :key="item.cacheId" class="flex items-center gap-3 border-b border-[--van-border-color]">
          <button class="flex min-w-0 flex-1 items-center gap-3 py-4 text-left" :disabled="!!deleting" @click="resumeCached(item, item)">
            <van-icon name="bookmark-o" size="24" color="var(--van-primary-color)" />
            <span class="min-w-0 flex-1">
              <span class="media-card-title block truncate" data-kind="book">{{ item.title }}</span>
              <span class="mt-1 block truncate text-xs text-[--van-text-color-2]">{{ item.chapters.length }} 章 · {{ item.chapters[0]?.title }}</span>
            </span>
          </button>
          <button class="media-tool remove text-[--van-text-color-2]" :disabled="!!deleting" @click="remove(item)">
            清除
          </button>
        </div>
      </main>
    </div>
  </div>
</template>
