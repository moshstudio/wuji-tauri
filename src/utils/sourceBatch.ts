import { beginListRequest, LIST_REQUEST_CONCURRENCY } from './sourceListRequest';

export type BatchState = 'idle' | 'waiting' | 'loading' | 'matches' | 'empty' | 'unavailable' | 'timeout' | 'stopped';

export function isFailure(state: BatchState) {
  return state === 'unavailable' || state === 'timeout';
}

interface Job {
  state: BatchState;
  elapsed?: number;
}

export const checkTabs = { all: '全部', failed: '异常', empty: '空列表', stopped: '已停止', matches: '有内容', slow: '慢响应' };

export function checkResults<T extends Job & { source: { name: string } }>(jobs: T[], text: string, slowFirst: boolean) {
  const keyword = text.trim().toLowerCase();
  const all = jobs.filter(job => !keyword || job.source.name.toLowerCase().includes(keyword));
  if (slowFirst)
    all.sort((a, b) => (b.elapsed ?? -1) - (a.elapsed ?? -1));
  return {
    all,
    failed: all.filter(job => isFailure(job.state)),
    empty: all.filter(job => job.state === 'empty'),
    stopped: all.filter(job => job.state === 'stopped'),
    matches: all.filter(job => job.state === 'matches'),
    slow: all.filter(job => (job.elapsed ?? 0) >= 3000),
  };
}

export async function runSourceBatch<T extends Job, V>(
  jobs: T[],
  signal: AbortSignal,
  fetch: (job: T, current: () => boolean) => Promise<V | undefined | null>,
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
      const request = beginListRequest(job, 'list', signal);
      await request.run(async () => {
        job.state = 'loading';
        const start = Date.now();
        let timedOut = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let result: V | undefined | null;
        try {
          result = await Promise.race([
            fetch(job, () => !timedOut && request.current()),
            new Promise<undefined>((resolve) => {
              timer = setTimeout(() => {
                timedOut = true;
                resolve(undefined);
              }, timeout);
            }),
          ]);
        }
        catch {
          result = undefined;
        }
        finally {
          clearTimeout(timer);
        }
        if (!request.current())
          return;
        job.elapsed = Math.max(0, Date.now() - start);
        job.state = timedOut ? 'timeout' : result == null ? 'unavailable' : 'matches';
        receive(job, result);
      });
    }
  }
  await Promise.all(Array.from({ length: Math.min(jobs.length, LIST_REQUEST_CONCURRENCY) }, worker));
}
