export const gestureDefaults = {
  seekSeconds: 10,
  holdRate: 2,
  sensitivity: 1,
  brightness: true,
  volume: true,
  swipeEpisodes: false,
  showLock: true,
};

export type GestureOptions = typeof gestureDefaults;
export type GestureAxis = 'seek' | 'brightness' | 'volume' | 'episode' | 'ignore';

export function clamp(value: number, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

// 仅在越过阈值时判定一次，后续移动始终沿原方向处理。
export function gestureAxis(dx: number, dy: number, fraction: number, options: GestureOptions): GestureAxis | undefined {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 12)
    return;
  if (Math.abs(dx) >= Math.abs(dy))
    return 'seek';
  if (fraction < 1 / 3)
    return options.brightness ? 'brightness' : 'ignore';
  if (fraction > 2 / 3)
    return options.volume ? 'volume' : 'ignore';
  return options.swipeEpisodes ? 'episode' : 'ignore';
}

// 按每段位移累加，停下来不会回跳，反方向慢滑可微调。
export function seekDelta(dx: number, elapsedMs: number, width: number, duration: number, sensitivity: number) {
  const speed = Math.abs(dx) / Math.max(8, elapsedMs);
  const span = Math.min(duration, (35 + 115 * clamp((speed - 0.15) / 1.1)) * sensitivity);
  return dx / Math.max(1, width) * span;
}

export function seekTarget(start: number, offset: number, duration: number) {
  return clamp(start + clamp(offset, -180, 180), 0, duration);
}

export function gestureTime(seconds: number) {
  const parts = [Math.floor(seconds / 60) % 60, Math.floor(seconds % 60)];
  if (seconds >= 3600)
    parts.unshift(Math.floor(seconds / 3600));
  return parts.map(value => String(value).padStart(2, '0')).join(':');
}

// 长按是临时覆盖，播放器的 ratechange 事件不能把它写入用户的常用倍速。
const temporaryRates = new WeakMap<object, number>();
export function beginHold(player: { playbackRate: number }, rate: number) {
  temporaryRates.set(player, player.playbackRate);
  player.playbackRate = rate;
}
export function endHold(player: { playbackRate: number }) {
  const original = temporaryRates.get(player);
  if (original !== undefined) {
    player.playbackRate = original;
    temporaryRates.delete(player);
  }
}
export function isHolding(player: object) {
  return temporaryRates.has(player);
}
