import type { SongInfo, SongUrlMap } from '@wuji-tauri/source-extension';

export type Trial = '试听' | '疑似试听';
export interface PlaybackSource {
  song: SongInfo;
  duration: number;
  trial?: Trial;
  mode: 'original' | 'auto' | 'manual';
}
export interface PreparedSong {
  song: SongInfo;
  duration: number;
  trial?: Trial;
  blob: Blob;
  cached: boolean;
}

// 旧音源有的用秒，有的用毫秒。播放器实测时间始终为秒。
export function songSeconds(value?: number) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0)
    return 0;
  return seconds >= 10000 ? seconds / 1000 : seconds;
}

export function markedTrial(item?: SongInfo | SongUrlMap | string | null) {
  if (!item || typeof item === 'string')
    return false;
  return item.isTrial === true || ('freeTrialInfo' in item && !!item.freeTrialInfo)
    || ('isPreview' in item && item.isPreview === true);
}

export function classifyTrial(original: SongInfo, candidate: SongInfo, actual: number): Trial | undefined {
  if (markedTrial(candidate) || markedTrial(candidate.playUrl))
    return '试听';
  const expected = songSeconds(original.duration) || songSeconds(candidate.duration);
  if (!actual || !Number.isFinite(actual))
    return;
  if (expected && actual <= 95 && actual < expected * 0.72 && expected - actual >= 20)
    return '疑似试听';
  // 没有参考时长时，只对常见的定长片段作弱提示，正常短曲仍可播放。
  if (!expected && [30, 60, 90].some(seconds => Math.abs(actual - seconds) < 0.6))
    return '疑似试听';
}

function normalize(value?: string) {
  return String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function artistKey(item: SongInfo) {
  return (item.artists ?? []).map(artist => normalize(typeof artist === 'string' ? artist : artist?.name)).filter(Boolean).sort().join(',');
}

export function matchSong(original: SongInfo, songs: SongInfo[], preferredId?: string) {
  const name = normalize(original.name);
  const artists = artistKey(original);
  const expected = songSeconds(original.duration);
  if (!name)
    return;
  const matches = songs.filter(item => item.id && normalize(item.name) === name && artistKey(item) === artists);
  const score = (item: SongInfo) => {
    const seconds = songSeconds(item.duration);
    if (markedTrial(item) || markedTrial(item.playUrl))
      return Infinity;
    if (preferredId && item.id === preferredId)
      return -1;
    return seconds ? (expected ? Math.abs(expected - seconds) : 0) : 10000;
  };
  return matches.sort((a, b) => score(a) - score(b))[0];
}

export function sourceOrder(original: string, enabled: string[], preferred: string | undefined, automatic: boolean) {
  const ids = new Set<string>();
  if (preferred && enabled.includes(preferred))
    ids.add(preferred);
  ids.add(original);
  if (automatic)
    enabled.forEach(id => ids.add(id));
  return [...ids];
}

// 每次只持有一个时长不匹配的候选，找到更接近原曲的音频时优先使用。
export async function trySongSources(
  original: SongInfo,
  ids: string[],
  prepare: (id: string) => Promise<PreparedSong | undefined>,
  play: (item: PreparedSong) => Promise<boolean>,
  current: () => boolean,
  skipTrials: boolean,
  preferredId?: string,
) {
  const expected = songSeconds(original.duration);
  let fallback: PreparedSong | undefined;
  let skipped = false;
  for (const id of ids) {
    if (!current())
      return 'cancelled';
    const item = await prepare(id);
    if (!current())
      return 'cancelled';
    if (!item)
      continue;
    if (item.trial && skipTrials) {
      skipped = true;
      continue;
    }
    if (id !== original.sourceId && id !== preferredId && !item.trial && expected && Math.abs(item.duration - expected) > Math.max(8, expected * 0.08)) {
      if (!fallback || Math.abs(item.duration - expected) < Math.abs(fallback.duration - expected))
        fallback = item;
      continue;
    }
    if (await play(item))
      return 'playing';
  }
  if (!current())
    return 'cancelled';
  if (fallback && await play(fallback))
    return 'playing';
  return skipped ? 'trial' : 'failed';
}

export function probeAudio(blob: Blob, signal: AbortSignal): Promise<number> {
  return new Promise((resolve, reject) => {
    if (signal.aborted)
      return reject(signal.reason);
    const audio = new Audio();
    const url = URL.createObjectURL(blob);
    const timer = window.setTimeout(fail, 8000);
    function finish() {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', fail);
      audio.oncanplay = audio.onerror = null;
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
    }
    function fail() {
      finish();
      reject(new Error('音频加载失败'));
    }
    signal.addEventListener('abort', fail, { once: true });
    audio.onerror = fail;
    audio.oncanplay = () => {
      const duration = audio.duration;
      if (!Number.isFinite(duration) || duration <= 0)
        return fail();
      finish();
      resolve(duration);
    };
    audio.preload = 'auto';
    audio.src = url;
  });
}
