import type { Lyric } from './lyric';

// 部分歌词把同一句的多处时间戳写在一起，按播放时间排序后再定位。
export function orderedLyrics(lines?: Lyric) {
  return (lines ?? []).filter(line => Number.isFinite(line.position) && line.lyric.trim()).sort((a, b) => a.position - b.position);
}

export function lyricIndex(lines: Lyric, seconds: number) {
  const time = seconds * 1000 + 200;
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (lines[middle].position <= time)
      low = middle + 1;
    else
      high = middle;
  }
  return low - 1;
}
