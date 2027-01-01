import type { DownloadTask } from './types';
import type { ShelfSource } from '@/utils/shelf';
import { TASK_PREFIX } from './utils';

export function videoResumeIssue(
  task: Pick<DownloadTask, 'id' | 'sourceId' | 'extra'>,
  lookup: (id: string) => ShelfSource,
  available: (id: string) => boolean,
) {
  const { id, extra, sourceId } = task;
  if (!id.startsWith(TASK_PREFIX.VIDEO) || id.includes('_sub_'))
    return;
  // 旧版合集没有选集快照，仍需原视频源。无选集的单文件直接使用已保存的下载地址。
  if (!id.startsWith(TASK_PREFIX.VIDEO_COLL) && (!extra?.episodeId || extra.cacheFile))
    return;
  if (!sourceId || !extra?.videoId)
    return { kind: 'incomplete', message: '视频任务缺少来源或视频 ID，请从详情页重新创建下载任务' } as const;

  const { name, issue } = lookup(sourceId);
  // 冷启动时缓存的运行时列表可能比账号订阅旧，禁用状态以订阅为准。
  if (issue === 'disabled')
    return { kind: 'disabled', message: `视频源「${name}」已禁用`, sourceId } as const;
  if (available(sourceId))
    return;
  if (issue === 'missing')
    return { kind: 'missing', message: '当前账号未找到原视频源，可能已删除。请恢复原订阅或切换账号后重试' } as const;
  return { kind: 'unavailable', message: name ? `视频源「${name}」暂不可用，请检查订阅后重试` : '视频源尚未加载，请稍后重试' } as const;
}
