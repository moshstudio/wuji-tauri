import pLimit from 'p-limit';

// 同一来源的搜索、推荐和翻页会写入同一个列表。不同音乐频道互不覆盖。
const requests = new WeakMap<object, Map<string, symbol>>();
export const LIST_REQUEST_CONCURRENCY = 8;
const limit = pLimit(LIST_REQUEST_CONCURRENCY);

export function beginListRequest(
  source: object,
  channel: 'list' | 'playlist' | 'songList',
  signal?: AbortSignal,
  section?: string,
) {
  const active = requests.get(source) ?? new Map<string, symbol>();
  requests.set(source, active);
  const key = section ? `${channel}:${section}` : channel;
  if (channel === 'list' && !section)
    active.clear();
  if (section)
    active.delete(channel);
  const version = Symbol(key);
  active.set(key, version);
  const current = () => active.get(key) === version && !signal?.aborted;
  return {
    current,
    run: <T>(fn: () => Promise<T> | undefined) => limit(async () => current() ? fn() : undefined),
  };
}

// UI 重复操作只撤销旧请求的提交权限，避免向事件处理器抛出未捕获的 AbortError。
export function listAction<Args extends unknown[]>(
  fn: (signal: AbortSignal, ...args: Args) => Promise<void>,
) {
  let active: AbortController | undefined;
  return (...args: Args) => {
    active?.abort();
    active = new AbortController();
    return fn(active.signal, ...args);
  };
}

export type SearchOutcome = 'matches' | 'empty' | 'unavailable';

export function searchOutcome(result?: unknown): SearchOutcome {
  const groups = Array.isArray(result) ? result : [result];
  if (!groups.length)
    return 'empty';
  let hasList = false;
  for (const group of groups) {
    if (!Array.isArray(group?.list))
      continue;
    if (group.list.length)
      return 'matches';
    hasList = true;
  }
  return hasList ? 'empty' : 'unavailable';
}
