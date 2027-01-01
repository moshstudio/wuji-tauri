<script setup lang="ts">
import type { DownloadTask } from '@/store/download/types';
import { computed, inject } from 'vue';
import { DownloadManagerKey } from '@/composables/useDownloadManager';
import { downloadState } from '@/store/download/progress';
import { vSwap } from '@/utils/motion';

const props = defineProps<{ task: DownloadTask }>();
const {
  getCategoryTheme,
  getProgress,
  getTaskError,
  getTaskTotalText,
  getTaskProgressText,
  getRemainingTime,
  acting,
  retrying,
  handleAction,
  confirmRemoveTask,
  isCollectionTask,
  openFolder,
  downloadStore,
} = inject(DownloadManagerKey)!;
const theme = computed(() => getCategoryTheme(props.task.category));
const state = computed(() => downloadState(props.task.status));
const status = computed(() => ({
  pending: '等待中',
  downloading: '下载中',
  paused: '已暂停',
  failed: '失败',
  completed: '已完成',
  unknown: '未知状态',
})[state.value]);
const issue = computed(() => state.value === 'paused' || state.value === 'failed'
  ? downloadStore.getVideoResumeIssue(props.task)
  : undefined);
const action = computed(() => {
  if (state.value === 'downloading' || state.value === 'pending')
    return { icon: 'pause', label: '暂停' };
  if (issue.value?.kind === 'disabled' || issue.value?.kind === 'incomplete')
    return undefined;
  if (state.value === 'failed')
    return { icon: 'replay', label: '重试' };
  if (state.value === 'paused')
    return { icon: 'play', label: '继续' };
  return undefined;
});
const busy = computed(() => acting.value.has(props.task.id) || retrying.value);
const percent = computed(() => getProgress(props.task));
const remaining = computed(() => state.value === 'downloading' ? getRemainingTime(props.task) : '');
const detail = computed(() => {
  const task = props.task;
  return [theme.value.label, getTaskTotalText(task), state.value === 'downloading' && task.speed].filter(Boolean).join(' · ');
});
</script>

<template>
  <article class="min-w-0 py-3 text-[13px] text-[--van-text-color-2]" :data-state="state" @dblclick="openFolder(task.id)">
    <div class="summary flex items-center gap-3">
      <van-icon class="category" :name="theme.icon" size="20" />
      <div class="min-w-0 flex-1">
        <h2 class="media-item-title truncate text-[--van-text-color]" :title="task.title">
          {{ task.title }}
        </h2>
        <p class="mt-1 break-words">
          {{ detail }}
        </p>
      </div>
      <div class="commands flex shrink-0" @dblclick.stop>
        <button v-if="action" class="media-action" :title="action.label" :aria-label="action.label" :disabled="busy" @click="handleAction(task)">
          <van-icon :name="action.icon" size="18" />
        </button>
        <button class="media-action remove" aria-label="移除任务" title="移除任务" :disabled="busy" @click="confirmRemoveTask(task.id)">
          <van-icon name="delete-o" size="18" />
        </button>
      </div>
    </div>
    <div v-swap="state" class="progress flex flex-wrap items-center gap-2 text-[13px] tabular-nums">
      <span class="shrink-0 text-[--status]">{{ status }}</span>
      <span class="min-w-0 flex-1 truncate">{{ state === 'completed' ? '' : getTaskProgressText(task) }}</span>
      <span v-if="remaining" class="shrink-0">剩余{{ remaining }}</span>
      <template v-if="state === 'completed'">
        <button
          v-if="!isCollectionTask(task) || task.category === 'Book' || task.totalChunks === 1"
          class="media-action" @dblclick.stop @click="downloadStore.showInFolder(task.id, true)"
        >
          打开文件
        </button>
        <button class="media-action" @dblclick.stop @click="openFolder(task.id)">
          打开目录
        </button>
      </template>
      <span v-else class="tabular-nums">{{ percent }}%</span>
    </div>
    <Transition name="media-float">
      <van-progress v-if="state !== 'completed'" class="mt-2" :percentage="percent" :show-pivot="false" color="var(--status)" track-color="var(--van-border-color)" />
    </Transition>
    <div v-if="issue" class="resume-issue mt-2 flex flex-wrap items-center gap-x-3 gap-y-1" @dblclick.stop>
      <span class="min-w-0 break-all">{{ issue.message }}</span>
      <button
        v-if="issue.kind === 'disabled'" class="media-action text-[--van-primary-color]"
        :disabled="busy" @click="handleAction(task, issue.sourceId)"
      >
        启用并继续下载
      </button>
    </div>
    <details v-else-if="state === 'failed'" class="mt-2" @dblclick.stop>
      <summary class="-ml-2 w-fit cursor-pointer rounded-lg px-2 py-1.5 text-[13px]">
        失败原因
      </summary>
      <p class="mt-1 break-all select-text">
        {{ getTaskError(task.status) }}
      </p>
    </details>
  </article>
</template>

<style scoped>
article { --status: var(--van-primary-color); border-bottom: 1px solid var(--van-border-color); }
.progress { margin-top: 12px; }
@container (min-width: 700px) {
  article {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(260px, 36%) 80px;
    align-items: center;
    column-gap: 28px;
  }
  .summary { display: contents; }
  .summary > .category { display: none; }
  .summary > div:not(.commands) { grid-area: 1 / 1 / 3; }
  .commands { grid-area: 1 / 3 / 3; justify-self: end; }
  .progress { grid-area: 1 / 2; margin: 0; }
  .van-progress { grid-area: 2 / 2; }
  details, .resume-issue { grid-column: 1 / -1; }
  article[data-state="completed"] .progress { grid-row: 1 / 3; }
}
article[data-state="completed"] { --status: var(--van-success-color); }
article[data-state="failed"] { --status: var(--van-danger-color); }
article:is([data-state="paused"], [data-state="unknown"]) { --status: var(--van-text-color-2); }
.category { color: var(--van-text-color-2); }
.remove { color: var(--van-text-color-2); }
button:disabled { opacity: .45; }
</style>
