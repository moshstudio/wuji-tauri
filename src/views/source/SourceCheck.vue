<script setup lang="ts">
import type { BatchState } from '@/utils/sourceBatch';
import type { CheckJob } from '@/utils/sourceCheck';
import { showConfirmDialog, showSuccessToast, showToast } from 'vant';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import ContentState from '@/components/ContentState.vue';
import ManagementPage from '@/components/ManagementPage.vue';
import MotionCollapse from '@/components/MotionCollapse.vue';
import { useSourceCheck } from '@/hooks/useSourceCheck';
import { useSubscribeSourceStore } from '@/store';
import { mediaKinds } from '@/utils/discovery';
import { vSwap } from '@/utils/motion';
import { checkResults, checkTabs, failedCheckSources, isFailure } from '@/utils/sourceBatch';
import { sameCheckSource } from '@/utils/sourceCheck';

const router = useRouter();
const subscriptions = useSubscribeSourceStore();
const hasSubscriptions = computed(() => subscriptions.subscribeSources.length > 0);
const { jobs, enabled, entries, error, busy, finished, run, stop } = useSourceCheck();
const labels: Record<BatchState, string> = {
  idle: '待复测',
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
const failedSources = computed(() => failedCheckSources(rows.value, jobs.value));
const partial = computed(() => new Set(results.value.partial));
const interrupted = computed(() => rows.value.filter(job => !job.disabled && (job.state === 'idle' || job.state === 'stopped' || isFailure(job.state))));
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

function resultLabel(job: CheckJob) {
  if (job.pending)
    return job.pending.state === 'waiting' ? '排队中' : job.elapsed == null ? '检测中' : '复测中';
  return job.reason || labels[job.state];
}

async function disableFailed(job?: CheckJob) {
  const targets = job ? [job] : jobs.value.filter(row => failedSources.value.has(row.source));
  const sources = new Set(targets.map(row => row.source));
  if (busy.value || !sources.size)
    return;
  const first = targets[0];
  const subject = sources.size === 1 ? `「${first.packName} / ${first.source.name}」` : `当前结果中的 ${sources.size} 个异常源`;
  const music = targets.some(row => row.kind === 'song' || row.kind === 'playlist');
  const warning = job && partial.value.has(job)
    ? '该音乐源仅部分异常，禁用会同时停用歌曲和歌单。'
    : music ? '音乐源的歌曲和歌单会同时禁用。' : '';
  const confirmed = await showConfirmDialog({
    title: '禁用异常源',
    message: [`确定禁用${subject}吗？`, warning, '本轮结果会保留，可直接重新启用。'].filter(Boolean).join('\n'),
    confirmButtonText: '禁用',
    confirmButtonColor: 'var(--van-danger-color)',
  }).catch(() => false);
  if (!confirmed || busy.value)
    return;
  // 确认期间可能发生同步，按检测时的订阅包、脚本和结果重新核对。
  const current = new Set(jobs.value);
  const eligible = failedCheckSources(jobs.value);
  const valid = new Set(targets.flatMap((row) => {
    const entry = entries.value.get(row.key);
    if (!current.has(row) || !entry || entry.disabled || !sameCheckSource(row, entry) || !isFailure(row.state))
      return [];
    return job || eligible.has(row.source) ? [entry.source] : [];
  }));
  const changed = subscriptions.disableSubscribeItems(valid);
  if (changed === sources.size)
    showSuccessToast(`已禁用 ${changed} 个源`);
  else
    showToast(`已禁用 ${changed} 个源，${sources.size - changed} 个来源已变更，已跳过`);
}

function enableSource(job: CheckJob) {
  const entry = entries.value.get(job.key);
  if (busy.value || !entry?.disabled || !sameCheckSource(job, entry))
    return;
  if (subscriptions.setSubscribeItemDisabled(entry.pack, entry.source, false)) {
    subscriptions.loadSubscribeSources();
    showSuccessToast('已启用');
  }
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
          {{ jobs.length ? `已检测 ${finished} / ${jobs.length} 组` : `可检测 ${enabled.length} 组` }}
        </h2>
        <van-button v-if="busy" plain size="small" @click="stop">
          停止检测
        </van-button>
        <van-button v-else type="primary" size="small" @click="testAll">
          {{ tested ? '重新检测' : '开始检测' }}
        </van-button>
      </div>
      <MotionCollapse :show="jobs.length > 0">
        <van-progress class="mt-3" :percentage="progress" :show-pivot="false" />
        <van-tabs v-model:active="filter" class="mt-1" shrink :ellipsis="false">
          <van-tab v-for="(name, id) in checkTabs" :key="id" :name="id">
            <template #title>
              {{ name }} <span class="media-count">{{ results[id].length }}</span>
            </template>
          </van-tab>
        </van-tabs>
        <div class="mt-[--media-space] flex items-center gap-3">
          <van-search v-model="query" placeholder="搜索源名称或订阅包" aria-label="搜索源名称或订阅包" class="flex-1" />
          <button class="media-action" :aria-pressed="slowFirst" @click="slowFirst = !slowFirst">
            <van-icon :name="slowFirst ? 'descending' : 'sort'" />{{ slowFirst ? '耗时降序' : '默认排序' }}
          </button>
        </div>
      </MotionCollapse>
    </template>
    <ContentState v-if="error && !jobs.length" :title="error" error action="重试" @action="testAll" />
    <ContentState v-else-if="busy && !jobs.length" title="正在加载来源" loading />
    <ContentState
      v-else-if="tested && !jobs.length && !enabled.length" title="还没有已启用的来源"
      :action="hasSubscriptions ? '管理订阅源' : '浏览订阅源市场'"
      @action="router.push({ name: hasSubscriptions ? 'SourceManage' : 'SourceMarket' })"
    />
    <section v-else-if="!jobs.length" class="max-w-xl text-sm leading-6 text-[--van-text-color-2]">
      <h2 class="media-title mb-2 text-[--van-text-color]">
        检测说明
      </h2>
      <p>仅读取已启用来源的推荐列表，歌曲和歌单分别检测。每组开始请求后最多等待 15 秒。</p>
      <p class="mt-2">
        空列表不算异常。歌曲和歌单只有一项异常时，批量禁用会跳过该音乐源。
      </p>
    </section>
    <template v-else>
      <p v-if="error" role="alert" class="mb-2 text-sm text-[--van-danger-color]">
        {{ error }}，已保留本轮记录。
      </p>
      <div class="mb-2 flex min-h-9 flex-wrap items-center gap-x-2 text-xs text-[--van-text-color-2]">
        <span class="mr-auto">{{ filter === 'slow' ? '耗时 ≥ 3 秒' : checkTabs[filter] }} · {{ rows.length }} 组</span>
        <button v-if="!busy && interrupted.length" class="media-action" title="重试未完成项" @click="run(interrupted)">
          <span>重试<span class="hidden sm:inline">未完成项</span> ({{ interrupted.length }})</span>
        </button>
        <button v-if="!busy && failedSources.size" class="media-action disable" @click="disableFailed()">
          禁用异常源 ({{ failedSources.size }})
        </button>
      </div>
      <ContentState v-if="!rows.length" title="没有符合条件的检测结果" action="显示全部" @action="reset" />
      <div v-else v-swap="[filter, slowFirst]" class="checks media-reveal">
        <article v-for="job in rows" :key="job.key" class="flex items-center gap-2 border-b border-[--van-border-color] py-3 text-sm">
          <van-icon :name="mediaKinds[job.kind].icon" size="20" color="var(--van-text-color-2)" />
          <div class="min-w-0 flex-1">
            <h3 class="media-item-title truncate" :title="job.source.name">
              {{ job.source.name }}
            </h3>
            <p class="mt-1 break-all text-xs text-[--van-text-color-2]">
              {{ mediaKinds[job.kind].label }} · {{ job.packName }}
            </p>
          </div>
          <div class="flex shrink-0 flex-col items-end">
            <span
              v-swap="job.elapsed != null" class="check-result shrink-0 text-xs"
              :class="job.pending ? 'text-[--van-primary-color]' : isFailure(job.state) ? 'text-[--van-danger-color]' : job.state === 'matches' ? 'text-[--van-success-color]' : 'text-[--van-text-color-2]'"
            >
              {{ resultLabel(job) }}
            </span>
            <span v-if="partial.has(job) && !job.pending" class="text-xs text-[--van-warning-color]">部分异常</span>
            <span v-if="job.elapsed != null" class="mt-1 text-xs text-[--van-text-color-2]">
              <template v-if="job.pending">上次{{ job.reason || labels[job.state] }} · </template>{{ job.elapsed }} ms
            </span>
          </div>
          <div v-if="job.disabled" class="flex shrink-0 items-center gap-1">
            <span class="text-xs text-[--van-text-color-2]">已禁用</span>
            <button class="media-action" :disabled="busy" :aria-label="`启用${job.source.name}`" @click="enableSource(job)">
              启用
            </button>
          </div>
          <div v-else class="flex" :class="{ invisible: busy }">
            <button class="media-action" :disabled="busy" @click="run([job])">
              复测
            </button>
            <button
              v-if="isFailure(job.state)" class="media-action disable" :disabled="busy"
              :aria-label="`禁用${job.source.name}`" @click="disableFailed(job)"
            >
              禁用
            </button>
          </div>
        </article>
      </div>
    </template>
  </ManagementPage>
</template>

<style scoped>
.checks { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%,330px),1fr)); column-gap:32px; }
.check-result { min-width: 5em; text-align: right; }
.disable { color: var(--van-danger-color); }
@media (prefers-reduced-motion: no-preference) {
  .check-result { transition: color 150ms ease; }
}
</style>
