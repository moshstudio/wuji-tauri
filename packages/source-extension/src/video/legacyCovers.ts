import type { VideosList } from './index';

const sourceId = 'M9lvHSvkNaU0eYIM7901z';
const oldLimit = 12;

// 51吃瓜 1.3.1 只处理前 12 个节点。保留脚本自己的并发限制和封面解析。
export function restoreLegacyCovers(source: { id: string; version: string; _coverLimit?: number }) {
  if (source.id === sourceId && source.version === '1.3.1' && source._coverLimit === oldLimit)
    source._coverLimit = Infinity;
}

export function hasTruncatedCovers(id: string, cached?: VideosList | null) {
  if (id !== sourceId || !cached)
    return false;
  const rows = (Array.isArray(cached) ? cached[0] : cached)?.list;
  return !!rows && rows.length > oldLimit && rows.slice(oldLimit).every(item => !item.cover);
}
