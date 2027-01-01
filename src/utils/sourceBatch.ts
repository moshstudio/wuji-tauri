import { beginListRequest, LIST_REQUEST_CONCURRENCY } from './sourceListRequest';

export type BatchState = 'idle' | 'waiting' | 'loading' | 'matches' | 'empty' | 'unavailable' | 'timeout' | 'stopped';

export function isFailure(state: BatchState) {
  return state === 'unavailable' || state === 'timeout';
}

interface Job {
  state: BatchState;
  elapsed?: number;
  cancelSignal?: AbortSignal;
}

export const checkTabs = { all: '全部', failed: '异常', empty: '空列表', stopped: '已停止', matches: '有内容', slow: '慢响应', partial: '部分异常', stale: '待复测', disabled: '已禁用' };

export function failedCheckSources<T extends { name: string; disable?: boolean }>(
  jobs: (Job & { source: T; disabled?: boolean })[],
  all: (Job & { source: T })[] = jobs,
) {
  const failures = new Set(jobs.filter(job => !job.disabled && !job.source.disable && isFailure(job.state)).map(job => job.source));
  // 同一个音乐源只要有一个频道正常或未完成，就不参与批量禁用。
  for (const job of all) {
    if (!isFailure(job.state))
      failures.delete(job.source);
  }
  return failures;
}

export function checkResults<T extends Job & { source: { name: string }; disabled?: boolean; packName?: string }>(jobs: T[], text: string, slowFirst: boolean) {
  const otherResults = new Set(jobs.filter(job => !isFailure(job.state)).map(job => job.source));
  const keyword = text.trim().toLowerCase();
  const all = jobs.filter(job => !keyword || job.source.name.toLowerCase().includes(keyword) || job.packName?.toLowerCase().includes(keyword));
  if (slowFirst)
    all.sort((a, b) => (b.elapsed ?? -1) - (a.elapsed ?? -1));
  return {
    all,
    failed: all.filter(job => isFailure(job.state)),
    empty: all.filter(job => job.state === 'empty'),
    stopped: all.filter(job => job.state === 'stopped'),
    matches: all.filter(job => job.state === 'matches'),
    disabled: all.filter(job => job.disabled),
    partial: all.filter(job => isFailure(job.state) && otherResults.has(job.source)),
    stale: all.filter(job => job.state === 'idle'),
    slow: all.filter(job => (job.elapsed ?? 0) >= 3000),
  };
}

export async function runSourceBatch<T extends Job, V>(
  jobs: T[],
  signal: AbortSignal,
  fetch: (job: T, current: () => boolean, signal: AbortSignal) => Promise<V | undefined | null>,
  receive: (job: T, result: V | undefined | null) => void,
  timeout = 15000,
) {
  if (signal.aborted)
    return;
  for (const job of jobs) {
    job.state = 'waiting';
    job.elapsed = undefined;
  }

  let index = 0;
  async function worker() {
    while (index < jobs.length && !signal.aborted) {
      const job = jobs[index++];
      if (job.cancelSignal?.aborted)
        continue;
      const request = beginListRequest(job, 'list', signal);
      await request.run(async () => {
        if (job.cancelSignal?.aborted)
          return;
        const controller = new AbortController();
        const abort = () => controller.abort();
        signal.addEventListener('abort', abort, { once: true });
        job.cancelSignal?.addEventListener('abort', abort, { once: true });
        job.state = 'loading';
        const start = Date.now();
        let timedOut = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let result: V | undefined | null;
        try {
          result = await Promise.race([
            new Promise<undefined>((resolve) => {
              controller.signal.addEventListener('abort', () => resolve(undefined), { once: true });
              timer = setTimeout(() => {
                timedOut = true;
                abort();
              }, timeout);
            }),
            fetch(job, () => !controller.signal.aborted && request.current(), controller.signal),
          ]);
        }
        catch {
          result = undefined;
        }
        finally {
          clearTimeout(timer);
          signal.removeEventListener('abort', abort);
          job.cancelSignal?.removeEventListener('abort', abort);
        }
        if (!request.current() || job.cancelSignal?.aborted)
          return;
        job.elapsed = Math.max(0, Date.now() - start);
        job.state = timedOut ? 'timeout' : result == null ? 'unavailable' : 'matches';
        receive(job, result);
      });
    }
  }
  await Promise.all(Array.from({ length: Math.min(jobs.length, LIST_REQUEST_CONCURRENCY) }, worker));
}
