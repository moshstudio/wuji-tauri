import type { downloadState } from './progress';
import { shallowRef } from 'vue';

type Conflict = ReturnType<typeof downloadState> | 'occupied';
type Choice = 'resume' | 'restart' | 'copy' | 'view' | 'cancel';
interface Action { name: string; value: Choice; subname?: string }

export function downloadOptions(state: Conflict) {
  const view: Action = { name: '查看下载任务', value: 'view' };
  const actions: Action[] = [];
  switch (state) {
    case 'occupied':
      actions.push({ name: '另存一份', value: 'copy', subname: '下载路径已占用，将自动添加序号' });
      break;
    case 'paused':
    case 'failed':
      actions.push(
        { name: state === 'paused' ? '继续下载' : '重试下载', value: 'resume' },
        view,
        { name: '重新开始', value: 'restart', subname: '重置任务进度，保留已有文件' },
      );
      break;
    case 'completed':
      actions.push(view, { name: '重新下载', value: 'restart', subname: '保留已有文件，重名时自动添加序号' });
      break;
    default:
      actions.push(view);
  }
  const titles = {
    occupied: '下载路径已占用',
    paused: '任务已暂停',
    failed: '下载失败',
    completed: '下载已完成',
    pending: '任务已在队列中',
    downloading: '正在下载',
    unknown: '下载任务已存在',
  };
  return { title: titles[state], actions };
}

export const downloadPrompt = shallowRef<ReturnType<typeof downloadOptions> & {
  name: string;
  resolve: (choice: Choice) => void;
}>();

export function askDownloadChoice(state: Conflict, name: string): Promise<Choice> {
  if (downloadPrompt.value)
    return Promise.resolve('cancel');
  return new Promise((resolve) => {
    downloadPrompt.value = { ...downloadOptions(state), name, resolve };
  });
}

export function finishDownloadChoice(choice: Choice = 'cancel') {
  const prompt = downloadPrompt.value;
  if (!prompt)
    return;
  downloadPrompt.value = undefined;
  prompt.resolve(prompt.actions.some(item => item.value === choice) ? choice : 'cancel');
}
