<script setup lang="ts">
import { computed, inject, onDeactivated, ref } from 'vue';
import ContentState from '@/components/ContentState.vue';
import ManagementPage from '@/components/ManagementPage.vue';
import { DownloadManagerKey } from '@/composables/useDownloadManager';
import DownloadFilters from '@/layouts/download/DownloadFilters.vue';
import DownloadRow from '@/layouts/download/DownloadRow.vue';
import { downloadTabs } from '@/store/download/progress';
import { pinLeavingRow, vSwap } from '@/utils/motion';

const {
  activeTab,
  groups,
  keyword,
  category,
  visibleTasks,
  filteredTasks,
  showSettings,
  acting,
  retrying,
  showMore,
  pauseAll,
  resumeAll,
  retryFailed,
  clearCompleted,
} = inject(DownloadManagerKey)!;

const showBatch = ref(false);
const actions = [
  { tab: 'downloading', label: '全部暂停', run: pauseAll },
  { tab: 'paused', label: '全部继续', run: resumeAll },
  { tab: 'failed', label: '重试失败项', run: retryFailed },
  { tab: 'completed', label: '清理已完成', run: clearCompleted, color: 'var(--van-danger-color)' },
] as const;
const available = computed(() => actions.flatMap((action) => {
  const count = groups.value[action.tab].length;
  if (!count || (activeTab.value !== 'all' && activeTab.value !== action.tab))
    return [];
  return [{ ...action, name: `${action.label}（${count}）` }];
}));
function reset() {
  keyword.value = '';
  category.value = '';
  activeTab.value = 'all';
}
onDeactivated(() => showBatch.value = false);
</script>

<template>
  <ManagementPage title="下载管理" right-text="设置" :reset-on="JSON.stringify([activeTab, keyword, category])" @action="showSettings = true">
    <template #tools>
      <van-tabs v-model:active="activeTab" class="download-tabs" shrink :ellipsis="false">
        <van-tab v-for="(label, name) in downloadTabs" :key="name" :name="name">
          <template #title>
            {{ label }} <span class="media-count">{{ groups[name].length }}</span>
          </template>
        </van-tab>
      </van-tabs>
      <div class="mt-3 flex items-center gap-3">
        <DownloadFilters />
        <button class="media-action" :disabled="!available.length || retrying || !!acting.size" @click="showBatch = true">
          批量
        </button>
      </div>
    </template>
    <ContentState
      v-if="!filteredTasks.length" icon="down"
      :title="keyword || category ? '没有匹配的任务' : activeTab === 'all' ? '暂无下载任务' : `暂无${downloadTabs[activeTab]}的任务`"
      :action="keyword || category || activeTab !== 'all' ? '查看全部' : ''" @action="reset"
    />
    <div v-else v-swap="[activeTab, category]" class="tasks relative">
      <TransitionGroup :key="[activeTab, category].join()" name="media-rows" @before-leave="pinLeavingRow">
        <DownloadRow v-for="task in visibleTasks" :key="task.id" :task="task" />
      </TransitionGroup>
    </div>
    <van-button v-if="visibleTasks.length < filteredTasks.length" class="my-4" block plain @click="showMore">
      显示更多 · 剩余 {{ filteredTasks.length - visibleTasks.length }} 个任务
    </van-button>
    <van-action-sheet
      v-model:show="showBatch" :actions="available" cancel-text="取消" close-on-click-action
      class="media-sheet" teleport="body"
      :description="`当前筛选范围内的全部 ${filteredTasks.length} 个任务，包含未展开的任务`"
      @select="item => item.run()"
    />
  </ManagementPage>
</template>

<style scoped>
.tasks { container-type: inline-size; }
@media (max-width: 359px) {
  .download-tabs :deep(.van-tab--shrink) { padding-inline: 5px; }
}
</style>
