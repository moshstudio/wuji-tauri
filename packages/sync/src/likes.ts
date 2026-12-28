// 兼容旧服务端的整张歌单接口。正数表示添加时间，负数表示移除时间。
type Times = Record<string, number>;
const key = (song: any) => JSON.stringify([song.sourceId || '', song.id]);
const songs = (shelf: any): any[] => shelf?.playlist?.list?.list || [];

export function recordLikes(shelf: any, changed: any[], add: boolean, now: number) {
  shelf.playlist.id = 'like';
  const times: Times = shelf._likeTimes ||= {};
  for (const song of changed) {
    const id = key(song);
    times[id] = (add ? 1 : -1) * Math.max(now, Math.abs(times[id] || 0) + 1);
  }
  // 旧版歌单中没有修改记录的歌曲以最低优先级参与合并。
  for (const song of songs(shelf))
    times[key(song)] ??= 1;
}

function latest(a: number, b: number) {
  if (Math.abs(a) === Math.abs(b))
    return Math.min(a, b);
  return Math.abs(a) > Math.abs(b) ? a : b;
}

export function mergeLikes(local: any, incoming: any, timestamp: number, entityId: string) {
  if (!incoming?.playlist)
    return local;
  const incomingWins = timestamp > (local?._likeAt || 0)
    || (timestamp === local?._likeAt && entityId >= (local?._likeId || ''));
  const base = incomingWins ? incoming : local;
  const result = {
    ...base,
    playlist: { ...base.playlist, id: 'like' },
    _likeAt: incomingWins ? timestamp : local._likeAt,
    _likeId: incomingWins ? entityId : local._likeId,
  };
  if (!incoming._likeTimes && !local?._likeTimes)
    return result;
  const times: Times = { ...local?._likeTimes };
  for (const [id, value] of Object.entries<number>(incoming._likeTimes || {}))
    times[id] = latest(times[id] || 0, value);
  const items = new Map<string, any>();
  for (const song of [...songs(base), ...songs(incomingWins ? local : incoming)]) {
    const id = key(song);
    times[id] ??= 1;
    if (times[id] > 0 && !items.has(id))
      items.set(id, song);
  }
  result._likeTimes = times;
  result.playlist.list = { ...base.playlist.list, list: [...items.values()] };
  return result;
}

export function hasNewLikes(merged: any, remote: any) {
  return Object.entries(merged?._likeTimes || {}).some(([id, time]) => remote?._likeTimes?.[id] !== time);
}
