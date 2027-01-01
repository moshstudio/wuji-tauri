// Android WebView 把不同图站的请求都发到同一个本地 HTTP 代理。
// 给详情图留一个连接，慢站也不能占满剩余的连接。
const maxActive = 5;
const maxPerHost = 3;
const newBatchMs = 250;

interface Pending {
  host: string;
  queuedAt: number;
  retry: boolean;
  start: () => void;
}

function checkCancelled(signal: AbortSignal) {
  if (signal.aborted)
    throw signal.reason ?? new DOMException('Cancelled', 'AbortError');
}

export function createPosterQueue(now = Date.now) {
  const waiting: Pending[] = [];
  const active = new Set<Pending>();

  function drain() {
    while (active.size < maxActive) {
      const index = waiting.findIndex((job) => {
        const same = [...active].filter(other => other.host === job.host);
        if (same.length < maxPerHost)
          return true;
        // 滚动后仍有旧行可见时，新一批卡片可借用一个空位，避免整屏排在慢图后面。
        return !job.retry && same.length === maxPerHost
          && same.some(other => job.queuedAt - other.queuedAt >= newBatchMs);
      });
      if (index < 0)
        return;
      const [job] = waiting.splice(index, 1);
      active.add(job);
      job.start();
    }
  }

  return async function schedule<T>(host: string, signal: AbortSignal, run: () => Promise<T>, retry = false) {
    const current = await new Promise<Pending>((resolve, reject) => {
      checkCancelled(signal);
      const job: Pending = {
        host,
        queuedAt: now(),
        retry,
        start() {
          signal.removeEventListener('abort', cancel);
          resolve(job);
        },
      };
      function cancel() {
        waiting.splice(waiting.indexOf(job), 1);
        reject(signal.reason);
      }
      signal.addEventListener('abort', cancel, { once: true });
      const firstRetry = retry ? -1 : waiting.findIndex(other => other.retry);
      if (firstRetry < 0)
        waiting.push(job);
      else
        waiting.splice(firstRetry, 0, job);
      drain();
    });
    try {
      checkCancelled(signal);
      return await run();
    }
    finally {
      active.delete(current);
      drain();
    }
  };
}

const schedule = createPosterQueue();

export async function fetchPoster(url: string, proxy: string, signal: AbortSignal) {
  const host = new URL(url).hostname;
  // 排队不计入超时。第一次慢请求让出连接，重试排在正在等待的封面之后。
  for (const retry of [false, true]) {
    const result = await schedule(host, signal, async () => {
      const request = new AbortController();
      const abort = () => request.abort();
      // 首轮只给等待响应头较短的时间。已经开始传输的高清封面另计读超时。
      let timer = setTimeout(abort, retry ? 10000 : 2500);
      signal.addEventListener('abort', abort, { once: true });
      try {
        const response = await fetch(proxy, {
          signal: request.signal,
          headers: { Accept: 'image/avif,image/webp,image/*,*/*;q=0.8' },
        });
        const type = response.headers.get('content-type') || '';
        if (!response.ok || /^(?:text\/html|application\/json)/i.test(type)) {
          void response.body?.cancel().catch(() => {});
          return response.status === 408 || response.status >= 500 ? undefined : null;
        }
        clearTimeout(timer);
        timer = setTimeout(abort, retry ? 15000 : 4500);
        const blob = await response.blob();
        return blob.size ? blob : undefined;
      }
      catch {
        checkCancelled(signal);
        return undefined;
      }
      finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
      }
    }, retry);
    if (result !== undefined)
      return result;
  }
  return null;
}
