import pLimit from 'p-limit';

function retryDelay(headers: Headers, attempt: number, now: number) {
  // NestJS 的多个限流窗口可能同时生效，取最长的等待时间。
  const delays: number[] = [];
  headers.forEach((value, key) => {
    if (key !== 'retry-after' && !key.startsWith('retry-after-'))
      return;
    const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
    if (ms > 0)
      delays.push(ms);
  });
  return delays.length ? Math.max(...delays) : 1000 * 2 ** attempt;
}

export function createMarketRequestQueue(
  now = Date.now,
  wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
) {
  let nextStart = 0;
  const inFlight = pLimit(3);
  const start = pLimit(1);

  async function run(request: () => Promise<Response | undefined>, current: () => boolean) {
    for (let attempt = 0; ; attempt++) {
      // 仅串行分配起始时间。等待期间其他请求可能收到 429，需重新检查冷却期限。
      const pending = await start(async () => {
        while (current()) {
          const remaining = nextStart - now();
          if (remaining <= 0) {
            nextStart = now() + 100;
            return { response: request() };
          }
          await wait(remaining);
        }
      });
      if (!pending)
        return;
      const response = await pending.response;
      if (response?.status !== 429)
        return response;

      const delay = retryDelay(response.headers, attempt, now());
      nextStart = Math.max(nextStart, now() + delay);
      if (attempt >= 2)
        return response;
      await response.text().catch(() => {});
    }
  }

  return (request: () => Promise<Response | undefined>, current: () => boolean) =>
    inFlight(() => run(request, current));
}
