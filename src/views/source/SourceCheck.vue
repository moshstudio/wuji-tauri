<script setup lang="ts">
import type { BatchState } from '@/utils/sourceBatch';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import ContentState from '@/components/ContentState.vue';
import ManagementPage from '@/components/ManagementPage.vue';
import { useDiscovery } from '@/hooks/useDiscovery';
import { mediaKinds } from '@/utils/discovery';
import { checkResults, checkTabs, isFailure } from '@/utils/sourceBatch';

const router = useRouter();
const { jobs, groups, error, busy, finished, run, stop } = useDiscovery('check');
const labels: Record<BatchState, string> = {
  idle: '待检测',
  waiting: '排队中',
  loading: '检测中',
  unavailable: '未返回数据',
  matches: '有内容',
  empty: '返回空列表',
  timeout: '超时',
  stopped: '已停止',
};
const tested = ref(false);
const filter = ref<keyof typeof checkTabs>('all');
const query = ref('');
const slowFirst = ref(false);
const results = computed(() => checkResults(jobs.value, query.value, slowFirst.value));
const rows = computed(() => results.value[filter.value]);
const interrupted = computed(() => rows.value.filter(job => job.state === 'stopped' || isFailure(job.state)));
const progress = computed(() => jobs.value.length ? Math.round(finished.value * 100 / jobs.value.length) : 0);
function reset() {
  filter.value = 'all';
  query.value = '';
}
function testAll() {
  tested.value = true;
  reset();
  void run();
}
</script>

<template>
  <ManagementPage
    title="订阅源检测" right-text="管理订阅源" :reset-on="JSON.stringify([filter, query, slowFirst])"
    @action="router.push({ name: 'SourceManage' })"
  >
    <template #tools>
      <div class="flex items-center gap-3 pt-3">
        <h2 class="media-title mr-auto" role="status">
          {{ jobs.length ? `已检测 ${finished} / ${jobs.length} 组` : `可检测 ${groups.length} 组` }}
        </h2>
        <van-button v-if="busy" plain size="small" @click="stop">
          停止检测
        </van-button>
        <van-button v-else type="primary" size="small" @click="testAll">
          {{ tested ? '重新检测' : '开始检测' }}
        </van-button>
      </div>
      <template v-if="jobs.length">
        <van-progress class="mt-3" :percentage="progress" :show-pivot="false" />
        <van-tabs v-model:active="filter" class="mt-1" shrink :ellipsis="false">
          <van-tab v-for="(name, id) in checkTabs" :key="id" :name="id">
            <template #title>
              {{ name }} <span class="media-count">{{ results[id].length }}</span>
            </template>
          </van-tab>
        </van-tabs>
        <div class="mt-[--media-space] flex items-center gap-3">
          <van-search v-model="query" placeholder="搜索源名称" aria-label="搜索源名称" class="flex-1" />
          <button class="media-action" :aria-pressed="slowFirst" @click="slowFirst = !slowFirst">
            <van-icon :name="slowFirst ? 'descending' : 'sort'" />{{ slowFirst ? '耗时降序' : '默认排序' }}
          </button>
        </div>
      </template>
    </template>
    <ContentState v-if="error" :title="error" error action="重试" @action="testAll" />
    <ContentState v-else-if="busy && !jobs.length" title="正在加载来源" loading />
    <ContentState
      v-else-if="tested && !jobs.length && !groups.length" title="还没有已启用的来源"
      action="浏览订阅源市场" @action="router.push({ name: 'SourceMarket' })"
    />
    <section v-else-if="!jobs.length" class="max-w-xl text-sm leading-6 text-[--van-text-color-2]">
      <h2 class="media-title mb-2 text-[--van-text-color]">
        检测说明
      </h2>
      <p>仅读取已启用来源的推荐列表，歌曲和歌单分别检测。每组最多等待 15 秒。</p>
      <p class="mt-2">
        检测不会修改列表或停用来源。返回空列表的来源会单独显示。
      </p>
    </section>
    <template v-else>
      <div class="mb-2 flex min-h-8 items-center gap-2 text-xs text-[--van-text-color-2]">
        <span class="mr-auto">{{ filter === 'slow' ? '耗时 ≥ 3 秒' : checkTabs[filter] }} · {{ rows.length }} 组</span>
        <button v-if="!busy && interrupted.length" class="media-action" @click="run('', interrupted)">
          重试未完成项 ({{ interrupted.length }})
        </button>
      </div>
      <ContentState v-if="!rows.length" title="没有符合条件的检测结果" action="显示全部" @action="reset" />
      <div v-else class="checks">
        <article v-for="job in rows" :key="job.kind + job.source.id" class="flex items-center gap-3 border-b border-[--van-border-color] py-3 text-sm">
          <van-icon :name="mediaKinds[job.kind].icon" size="20" color="var(--van-text-color-2)" />
          <div class="min-w-0 flex-1">
            <h3 class="media-item-title truncate" :title="job.source.name">
              {{ job.source.name }}
            </h3>
            <p class="mt-1 text-xs text-[--van-text-color-2]">
              {{ mediaKinds[job.kind].label }}<span v-if="job.elapsed != null"> · {{ job.elapsed }} ms</span>
            </p>
          </div>
          <span class="shrink-0 text-xs" :class="isFailure(job.state) ? 'text-[--van-danger-color]' : job.state === 'matches' ? 'text-[--van-success-color]' : 'text-[--van-text-color-2]'">
            {{ labels[job.state] }}
          </span>
          <button v-if="!busy" class="media-action" @click="run('', [job])">
            复测
          </button>
        </article>
      </div>
    </template>
  </ManagementPage>
</template>

<style scoped>
.checks { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%,330px),1fr)); column-gap:32px; }
</style>
