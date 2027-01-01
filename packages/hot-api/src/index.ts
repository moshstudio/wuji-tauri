import { fetch } from '@wuji-tauri/fetch';

export interface HotItem {
  code: number;
  name: string;
  title: string;
  type: string;
  params: {
    type: {
      name: string;
      type: {
        [key: string]: string;
      };
    };
  };
  link: string;
  total: number;
  updateTime: string;
  fromCache: boolean;
  data: Array<{
    id: number | string;
    title: string;
    desc?: string;
    cover?: string;
    author: string;
    timestamp: number;
    hot: number;
    url: string;
    mobileUrl: string;
  }>;
}

export const hotSources = [
  { id: 'zhihu', title: '知乎' },
  { id: 'juejin', title: '掘金' },
  { id: '36kr', title: '36氪' },
  { id: 'qq-news', title: '腾讯新闻' },
  { id: 'thepaper', title: '澎湃新闻' },
  { id: 'netease-news', title: '网易新闻' },
  { id: 'toutiao', title: '今日头条' },
  { id: 'ithome', title: 'IT之家' },
  { id: 'bilibili', title: '哔哩哔哩' },
  { id: 'douyin', title: '抖音' },
  { id: 'weibo', title: '微博' },
  { id: 'baidu', title: '百度' },
  { id: 'sspai', title: '少数派' },
  { id: 'tieba', title: '百度贴吧' },
  { id: 'zhihu-daily', title: '知乎日报' },
  { id: 'hellogithub', title: 'HelloGitHub' },
  { id: 'jianshu', title: '简书' },
  { id: 'weread', title: '微信读书' },
  { id: 'ngabbs', title: 'NGA' },
  { id: 'genshin', title: '原神' },
  { id: 'starrail', title: '星穹铁道' },
  { id: 'lol', title: '英雄联盟' },
] as const;

export type HotSource = typeof hotSources[number]['id'];

export async function fetchHotSource(source: HotSource, refresh = false): Promise<HotItem> {
  const url = `http://47.103.115.255:6688/${source}?cache=${!refresh}`;
  const res = await fetch(url);
  if (!res.ok)
    throw new Error(`热点请求失败 (${res.status})`);
  const board: HotItem = await res.json();
  if (board?.code !== 200 || !Array.isArray(board.data))
    throw new Error('热点数据格式错误');

  const seen = new Set<string>();
  const proxyCover = ['ithome', 'bilibili', 'thepaper', 'tieba', 'jianshu'].includes(source);
  board.data = board.data.filter((item) => {
    if (typeof item?.title !== 'string' || !item.title.trim() || !/^https?:\/\//i.test(item.url) || seen.has(item.url))
      return false;
    seen.add(item.url);
    return true;
  });
  for (const item of board.data) {
    if (source === 'sspai')
      item.cover = undefined;
    else if (item.cover && proxyCover)
      item.cover = `https://images.weserv.nl/?url=${encodeURIComponent(item.cover)}`;
  }
  return board;
}

export async function fetchHotApi(): Promise<HotItem[]> {
  const results = await Promise.all(hotSources.map(({ id }) => fetchHotSource(id).catch(() => null)));
  return results.filter(item => item !== null);
}

export default fetchHotApi;
