import type { SearchOutcome } from './sourceListRequest';
import { shallowReactive } from 'vue';

// 只在当前会话保留每个源各项操作的最近结果，不保存关键词、标题或播放地址。
type Operation = 'list' | 'playlist' | 'songList' | 'play' | 'resolve' | 'check' | 'checkPlaylist';
const labels = { list: '搜索', playlist: '歌单搜索', songList: '歌曲搜索', play: '播放', resolve: '地址解析', check: '推荐检测', checkPlaylist: '歌单检测' };
const results = { matches: '有结果', empty: '无匹配', unavailable: '未返回可用数据', playing: '成功', resolved: '成功', error: '失败', timeout: '超时' };
type Result = SearchOutcome | 'playing' | 'resolved' | 'error' | 'timeout';
interface Status {
  outcome: Result;
  at: number;
  elapsed?: number;
}
const history = shallowReactive(new Map<string, Partial<Record<Operation, Status>>>());

function historyKey(id: string, packId?: string) {
  return packId ? JSON.stringify([packId, id]) : id;
}

export function forgetSourceCheck(id: string, packId: string) {
  history.delete(historyKey(id, packId));
}

export function recordSourceResult(id: string, op: Operation, outcome: Result, elapsed?: number, packId?: string) {
  const key = historyKey(id, packId);
  if (id)
    history.set(key, { ...history.get(key), [op]: { outcome, at: Date.now(), elapsed } });
}

export function sourceStatus(id: string, packId?: string) {
  const entries = { ...history.get(id), ...history.get(historyKey(id, packId)) };
  return (Object.keys(entries) as Operation[]).map((key) => {
    const { outcome, at, elapsed } = entries[key]!;
    const time = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const duration = elapsed === undefined ? '' : ` · ${elapsed} ms`;
    return {
      key,
      failed: outcome === 'unavailable' || outcome === 'error' || outcome === 'timeout',
      text: `上次${labels[key]}${results[outcome]}${duration} · ${time}`,
    };
  });
}
