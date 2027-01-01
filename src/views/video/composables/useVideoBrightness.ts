import { get_brightness, get_system_brightness, set_brightness } from 'tauri-plugin-commands-api';
import { onDeactivated, onScopeDispose, ref } from 'vue';
import { clamp } from '@/utils/videoGestures';

export function useVideoBrightness(android: boolean) {
  const dim = ref(0);
  let original: number | undefined;
  let level: number | undefined;
  let native = android;
  let session = 0;
  let pending: number | undefined;
  let writing = false;

  // 每次只发一个原生请求，拖动过程中合并中间值，退出时最后一次写入恢复值。
  async function write(value: number) {
    pending = value;
    if (writing)
      return;
    writing = true;
    while (pending !== undefined) {
      const next = pending;
      pending = undefined;
      try {
        await set_brightness(next);
      }
      catch {
        if (level !== undefined) {
          native = false;
          dim.value = 1 - level;
        }
      }
    }
    writing = false;
  }

  async function read() {
    if (level !== undefined)
      return level;
    const current = session;
    if (native) {
      try {
        const windowLevel = await get_brightness();
        const initial = windowLevel < 0 ? (await get_system_brightness()) / 255 : windowLevel;
        if (current !== session)
          return;
        if (Number.isFinite(initial) && initial >= 0) {
          original = windowLevel;
          return clamp(initial);
        }
      }
      catch { /* WebView 不支持时仅调暗画面 */ }
      if (current !== session)
        return;
      native = false;
    }
    return 1;
  }

  function set(value: number) {
    level = clamp(value, 0.05);
    if (native)
      void write(level);
    else
      dim.value = 1 - level;
    return level;
  }

  function restore() {
    session++;
    if (original !== undefined && level !== undefined)
      void write(original);
    original = level = undefined;
    dim.value = 0;
    native = android;
  }
  onDeactivated(restore);
  onScopeDispose(restore);
  return { read, set, dim };
}
