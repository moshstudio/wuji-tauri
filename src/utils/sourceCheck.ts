import type { Extension, SubscribeItem, SubscribeSource } from '@wuji-tauri/source-extension';
import type { Kind } from './discovery';
import type { BatchState } from './sourceBatch';
import type { SearchOutcome } from './sourceListRequest';

export interface CheckEntry {
  key: string;
  pack: SubscribeSource;
  packName: string;
  source: SubscribeItem;
  kind: Kind;
  disabled: boolean;
  code?: string;
  url: string;
  version: number;
}

export interface CheckJob extends CheckEntry {
  state: BatchState;
  elapsed?: number;
  reason?: string;
  pending?: CheckTask;
}

export interface CheckTask {
  job: CheckJob;
  state: BatchState;
  elapsed?: number;
  controller: AbortController;
  cancelSignal: AbortSignal;
}

const methods = {
  book: 'getRecommendBooks',
  comic: 'getRecommendComics',
  video: 'getRecommendVideos',
  song: 'getRecommendSongs',
  playlist: 'getRecommendPlaylists',
  photo: 'getRecommendList',
};

export function checkEntries(packs: SubscribeSource[]) {
  const entries = new Map<string, CheckEntry>();
  for (const pack of packs) {
    const { id, name, urls, version } = pack.detail;
    for (const source of urls) {
      const type = source.type.toLowerCase();
      if (!Object.prototype.hasOwnProperty.call(methods, type) || type === 'playlist')
        continue;
      const kinds: Kind[] = type === 'song' ? ['song', 'playlist'] : [type as Kind];
      for (const kind of kinds) {
        const key = JSON.stringify([id, source.id, kind]);
        entries.set(key, {
          key,
          pack,
          packName: name || id,
          source,
          kind,
          disabled: !!(pack.disable || source.disable),
          code: source.code,
          url: source.url,
          version,
        });
      }
    }
  }
  return entries;
}

// 不能比较两个响应式对象的当前值，编辑器会直接修改原对象。
export function sameCheckSource(a: CheckEntry, b: CheckEntry) {
  return a.key === b.key && a.code === b.code && a.url === b.url && a.version === b.version;
}

interface Outcome {
  state: SearchOutcome;
  reason?: string;
}

function meaningful(item: unknown) {
  if (!item || typeof item !== 'object')
    return false;
  const row = item as Record<string, unknown>;
  return ['title', 'name', 'url', 'playUrl', 'cover'].some((field) => {
    const value = row[field];
    if (typeof value === 'string')
      return !!value.trim();
    return Array.isArray(value) && value.some(v => typeof v === 'string' && v.trim());
  });
}

export function checkOutcome(data: unknown): Outcome {
  if (data == null)
    return { state: 'unavailable', reason: '未返回数据' };
  const groups = Array.isArray(data) ? data : [data];
  let empty = !groups.length;
  let invalid = false;
  for (const group of groups) {
    if (!Array.isArray(group?.list)) {
      invalid = true;
      continue;
    }
    if (group.list.some(meaningful))
      return { state: 'matches' };
    if (group.list.length)
      invalid = true;
    else
      empty = true;
  }
  return empty && !invalid ? { state: 'empty' } : { state: 'unavailable', reason: '列表格式异常' };
}

export function checkFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const status = message.match(/(?:^|HTTP\s+|status[=: ]+)([45]\d\d)\b/i)?.[1];
  if (status)
    return status === '401' || status === '403' ? `访问受限 ${status}` : `HTTP ${status}`;
  if (/网络|network|fetch failed|failed to fetch|offline|^0$|ENOTFOUND/i.test(message))
    return '网络异常';
  if (/登录|权限|专属源|unauthorized|forbidden/i.test(message))
    return '访问受限';
  if (/不支持|not (?:implemented|supported)/i.test(message))
    return '不支持推荐';
  if (error instanceof SyntaxError || /parse|JSON|解析/i.test(message))
    return '解析失败';
  return '脚本执行失败';
}

// 使用独立实例的原始推荐接口，避免展示层补空列表或吞掉异常。
export async function checkRecommendation(
  job: CheckEntry,
  load: (item: SubscribeItem, signal: AbortSignal) => Promise<Extension | undefined>,
  signal: AbortSignal,
): Promise<Outcome> {
  let failure = '';
  try {
    const extension = await load(job.source, signal);
    if (!extension || signal.aborted)
      return { state: 'unavailable', reason: '脚本加载失败' };
    const method = Reflect.get(extension, methods[job.kind]);
    if (typeof method !== 'function')
      return { state: 'unavailable', reason: '不支持推荐' };
    const request = extension.fetch;
    extension.fetch = async (input, init) => {
      if (signal.aborted)
        throw new DOMException('Aborted', 'AbortError');
      const supplied = init?.signal;
      const combined = supplied && AbortSignal.any ? AbortSignal.any([signal, supplied]) : supplied || signal;
      const response = await request.call(extension, input, { ...init, signal: combined });
      failure = response.ok ? '' : checkFailure(response.status);
      return response;
    };
    const outcome = checkOutcome(await method.call(extension, 1));
    if (failure && outcome.state !== 'matches')
      return { state: 'unavailable', reason: failure };
    return outcome;
  }
  catch (error) {
    return { state: 'unavailable', reason: failure || checkFailure(error) };
  }
}
