import type { downloadTabs } from '@/store/download/progress';
import type { DownloadTask } from '@/store/download/types';
import { open } from '@tauri-apps/plugin-dialog';
import { getSourceTypeTheme } from '@wuji-tauri/components';
import { showToast } from 'vant';
import { computed, onMounted, ref, watch } from 'vue';
import { useDownloadStore, useSubscribeSourceStore } from '@/store';
import { downloadPercent, downloadState, groupDownloads, matchesDownload, remainingTime } from '@/store/download/progress';
import { SourceType } from '@/types';
import { bytesToSize } from '@/utils';

export function useDownloadManager() {
  const downloadStore = useDownloadStore();

  // 1. 响应式状态 (UI 状态)
  const activeTab = ref<keyof typeof downloadTabs>('all');
  const showSettings = ref(false);
  const showDeleteDialog = ref(false);
  const deleteTargets = ref<{ id: string; createdAt: number }[]>([]);
  const alsoDeleteFile = ref(false);
  const isClearingCompleted = ref(false);

  // 2. 状态监听
  onMounted(() => {
    void downloadStore.setupListener().catch(() => showToast('下载管理初始化失败，请重试'));
  });

  // 3. 基础解析辅助函数
  const getTaskError = (status: DownloadTask['status'] | { Error: string }) => {
    if (status && typeof status === 'object') {
      if ('error' in status || 'Error' in status) {
        return ('error' in status ? status.error : status.Error) || '下载失败';
      }
    }
    return '';
  };

  const isCollectionTask = (task: DownloadTask) => {
    if (task.extra?.taskKind)
      return task.extra.taskKind === 'collection';
    if (task.totalChunks && task.totalChunks > 0) {
      if (['Image', 'Comic', 'Book'].includes(task.category))
        return true;
      if (
        task.id.startsWith('music_playlist_')
        || task.id.startsWith('video_collection_')
        || task.id.startsWith('video_coll_')
        || task.id.startsWith('photo_album_')
      ) {
        return true;
      }
      // 只要指定了总片数，且属于视频/音乐类别，均视为按片计量的任务
      if (['Video', 'Music'].includes(task.category))
        return true;
    }
    return false;
  };

  const getProgress = (task: DownloadTask) => downloadState(task.status) === 'completed'
    ? 100
    : downloadPercent(task, isCollectionTask(task));

  const keyword = ref('');
  const category = ref('');
  const pageSize = 40;
  const limit = ref(pageSize);
  const retrying = ref(false);
  const acting = ref(new Set<string>());
  const ordered = computed(() => downloadStore.tasks.filter(t => !t.id.includes('_sub_')).sort((a, b) => b.createdAt - a.createdAt));
  const scoped = computed(() => {
    const text = keyword.value.trim().toLowerCase();
    return ordered.value.filter(t => matchesDownload(t, category.value, text));
  });
  const groups = computed(() => groupDownloads(scoped.value));
  const filteredTasks = computed(() => groups.value[activeTab.value]);
  const visibleTasks = computed(() => filteredTasks.value.slice(0, limit.value));
  watch([keyword, category, activeTab], () => {
    limit.value = pageSize;
  });
  function showMore() {
    limit.value += pageSize;
  }
  const getRemainingTime = (task: DownloadTask) => remainingTime(task, isCollectionTask(task));

  async function handleAction(task: DownloadTask, enableSourceId?: string) {
    if (acting.value.has(task.id) || retrying.value)
      return;
    acting.value.add(task.id);
    try {
      const status = downloadState(task.status);
      if (status === 'downloading' || status === 'pending') {
        await downloadStore.pauseTask(task.id);
      }
      else if (status === 'paused' || status === 'failed') {
        const issue = downloadStore.getVideoResumeIssue(task);
        if (issue?.kind === 'disabled' && enableSourceId === issue.sourceId) {
          // 只响应明确的启用操作。订阅管理负责权限提示、同步开关并重新加载该源。
          if (!useSubscribeSourceStore().enableSubscribeItemById(issue.sourceId, SourceType.Video))
            return;
        }
        const submitted = await downloadStore.resumeTask(task.id);
        showToast(submitted ? '任务已提交' : downloadStore.getVideoResumeIssue(task)?.message || '暂时无法继续，请稍后重试');
      }
    }
    catch {
      showToast('任务操作失败，请稍后重试');
    }
    finally {
      acting.value.delete(task.id);
    }
  }

  const chooseDirectory = async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      defaultPath: downloadStore.downloadPath,
    });
    if (selected && typeof selected === 'string') {
      await downloadStore.updateDownloadPath(selected);
      showToast('下载路径已更新');
    }
  };

  // 6. 删除任务流程 (整合弹窗状态)
  function confirmRemoval(tasks: DownloadTask[], clearing: boolean) {
    if (!tasks.length || retrying.value)
      return;
    // 冻结确认时的范围，避免把弹窗打开后才完成的任务也删掉。
    deleteTargets.value = tasks.map(({ id, createdAt }) => ({ id, createdAt }));
    isClearingCompleted.value = clearing;
    alsoDeleteFile.value = false;
    showDeleteDialog.value = true;
  }

  function confirmRemoveTask(id: string) {
    confirmRemoval(ordered.value.filter(task => task.id === id), false);
  }

  function clearCompleted() {
    if (!groups.value.completed.length) {
      showToast('当前范围没有已完成的任务');
      return;
    }
    confirmRemoval(groups.value.completed, true);
  }

  async function executeDelete() {
    if (retrying.value)
      return;
    retrying.value = true;
    try {
      const current = new Map(ordered.value.map(task => [task.id, task]));
      const ids = deleteTargets.value.filter(({ id, createdAt }) => {
        const task = current.get(id);
        return task && task.createdAt === createdAt && (!isClearingCompleted.value || downloadState(task.status) === 'completed');
      }).map(target => target.id);
      const count = await downloadStore.removeTasks(ids, alsoDeleteFile.value);
      showToast(`已移除 ${count}/${deleteTargets.value.length} 个任务${alsoDeleteFile.value ? '' : '，保留本地文件'}`);
    }
    catch {
      showToast('移除失败，请重试');
    }
    finally {
      retrying.value = false;
      showDeleteDialog.value = false;
      deleteTargets.value = [];
      isClearingCompleted.value = false;
    }
  }

  async function runBatch(action: 'pause' | 'resume' | 'retry') {
    if (retrying.value || acting.value.size)
      return;
    const targets = groups.value[action === 'pause' ? 'downloading' : action === 'retry' ? 'failed' : 'paused'];
    if (!targets.length) {
      showToast('当前范围没有可操作的任务');
      return;
    }
    retrying.value = true;
    try {
      let count = 0;
      let disabled = 0;
      for (const task of targets) {
        try {
          if (action === 'pause') {
            await downloadStore.pauseTask(task.id);
            count++;
          }
          else if (downloadStore.getVideoResumeIssue(task)?.kind === 'disabled') {
            disabled++;
          }
          else if (await downloadStore.resumeTask(task.id)) {
            count++;
          }
        }
        catch {
          // 单个任务失败时继续处理后续项。
        }
      }
      const summary = `${action === 'pause' ? '已暂停' : '已提交'} ${count}/${targets.length} 个任务`;
      showToast(disabled ? `${summary}，${disabled} 个任务的原视频源已禁用，请单独启用` : summary);
    }
    finally {
      retrying.value = false;
    }
  }

  const pauseAll = () => runBatch('pause');
  const resumeAll = () => runBatch('resume');
  const retryFailed = () => runBatch('retry');

  const getCategoryTheme = (category: string) => getSourceTypeTheme(category);

  const getTaskProgressText = (task: DownloadTask) => {
    if (isCollectionTask(task)) {
      const total = task.totalChunks || 0;
      if (total && getTaskError(task.status)) {
        const done = new Set(task.completedChunks.filter((i: number) => i >= 0 && i < total)).size;
        const unit = task.category === 'Video' ? '集' : task.category === 'Book' ? '章' : task.category === 'Comic' ? '话' : '项';
        return done < total ? `${total - done} ${unit}待重试` : '待重新合并';
      }
      return total ? `${task.completedChunks.length} / ${total}` : '';
    }
    if (task.totalSize > 0) {
      return bytesToSize(task.downloadedSize);
    }
    return task.totalChunks ? `${task.completedChunks.length} / ${task.totalChunks}` : '';
  };

  const getTaskTotalText = (task: DownloadTask) => {
    if (!isCollectionTask(task) && task.totalSize > 0)
      return bytesToSize(task.totalSize);
    return task.totalChunks ? `${task.totalChunks} ${getCategoryTheme(task.category).unit}` : '';
  };

  const openFolder = (id: string) => downloadStore.showInFolder(id);

  return {
    // 状态
    downloadStore,
    activeTab,
    showSettings,
    showDeleteDialog,
    keyword,
    category,
    visibleTasks,
    acting,
    showMore,
    deleteTargets,
    getRemainingTime,
    alsoDeleteFile,
    isClearingCompleted,
    groups,
    filteredTasks,
    // 绘图相关
    getCategoryTheme,
    // 进度与状态
    getProgress,
    getTaskProgressText,
    getTaskTotalText,
    getTaskError,
    // 单项操作
    handleAction,
    confirmRemoveTask,
    executeDelete,
    openFolder,
    // 目录操作
    chooseDirectory,
    // 批量操作
    pauseAll,
    resumeAll,
    retryFailed,
    retrying,
    clearCompleted,
    // 辅助
    bytesToSize,
    isCollectionTask,
  };
}

export const DownloadManagerKey = Symbol('DownloadManager') as import('vue').InjectionKey<
  ReturnType<typeof useDownloadManager>
>;
