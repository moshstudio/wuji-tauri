import type { MarketSource, PagedMarketSource } from '@wuji-tauri/source-extension';

export const marketCategories = [
  { text: '全部类型', value: '' },
  { text: '书籍', value: 'book' },
  { text: '漫画', value: 'comic' },
  { text: '影视', value: 'video' },
  { text: '音乐', value: 'song' },
  { text: '图片', value: 'photo' },
];
export const importOptions = [
  { text: '全部状态', value: 'all' },
  { text: '未导入', value: 'new' },
  { text: '已导入', value: 'imported' },
];

export function filterMarketPage(
  data: MarketSource[],
  keyword: string,
  category: string,
  state: string,
  isImported: (s: MarketSource) => boolean,
) {
  const query = keyword.trim().toLowerCase();
  return data.filter((source) => {
    if (state !== 'all' && isImported(source) !== (state === 'imported'))
      return false;
    const byPackage = !query || source.name.toLowerCase().includes(query);
    return (!category && byPackage) || source.sourceContents?.some(item =>
      (!category || item.type === category) && (byPackage || item.name.toLowerCase().includes(query)));
  });
}

export type MarketPage = PagedMarketSource & { supportsFilters?: boolean };
export type MarketSort = 'createdAt' | 'thumbsUp';
export interface MarketQuery {
  keyword: string;
  category: string;
  sort: MarketSort;
  state: 'all' | 'new' | 'imported';
}
interface MarketApi {
  getMarketSource: (params: URLSearchParams, signal: AbortSignal) => Promise<MarketPage | undefined>;
  getMarketSourceIds: (params: URLSearchParams, signal: AbortSignal) => Promise<string[] | undefined>;
}

const pageSize = 10;

export function createMarketLoader(api: MarketApi) {
  let index: { key: string; ids: string[] } | undefined;
  let legacy = false;

  return async function load(
    query: MarketQuery,
    page: number,
    imported: ReadonlySet<string>,
    signal: AbortSignal,
    refresh = false,
  ): Promise<MarketPage | undefined> {
    const params = new URLSearchParams({ sortBy: query.sort, includeEmpty: 'false' });
    const keyword = query.keyword.trim();
    if (keyword)
      params.set('keyword', keyword);
    if (query.category)
      params.set('type', query.category);
    const key = params.toString();
    if (refresh || index?.key !== key) {
      index = undefined;
      if (refresh)
        legacy = false;
    }

    // 仅按本机导入状态筛选时获取公开 ID。每次只取当前页的完整订阅包。
    if (query.state !== 'all' && !legacy) {
      if (!index) {
        const ids = await api.getMarketSourceIds(params, signal);
        if (signal.aborted)
          return;
        if (ids)
          index = { key, ids };
      }
      if (index) {
        const filtered = index.ids.filter(id => imported.has(id) === (query.state === 'imported'));
        const total = filtered.length;
        const totalPages = Math.ceil(total / pageSize);
        const current = Math.max(1, Math.min(page, totalPages));
        const ids = filtered.slice((current - 1) * pageSize, current * pageSize);
        const meta = { total, totalPages, page: current, limit: pageSize, supportsFilters: true };
        if (!ids.length)
          return { ...meta, data: [] };
        const result = await api.getMarketSource(new URLSearchParams({ ids: ids.join(','), limit: String(pageSize) }), signal);
        if (signal.aborted || !result?.supportsFilters)
          return;
        const sources = new Map(result.data.map(source => [source._id, source]));
        const data = ids.flatMap(id => sources.get(id) || []);
        // 查询期间若有订阅包下架，重新获取公开 ID，防止出现虚假的空页。
        if (data.length !== ids.length)
          return refresh ? undefined : load(query, page, imported, signal, true);
        return { ...meta, data };
      }
    }

    params.set('page', String(page));
    params.set('limit', String(pageSize));
    const result = await api.getMarketSource(params, signal);
    if (!result || signal.aborted)
      return;
    legacy = !result.supportsFilters;
    if (!legacy && query.state !== 'all')
      return;
    return result;
  };
}
