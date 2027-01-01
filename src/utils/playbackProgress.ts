// 播放位置在内存里实时更新，定期写入书架和历史。切集前同步提交，不留下延时回调。
export function playbackProgress(save: (time: number) => void, now = Date.now, interval = 5000) {
  let lastWrite = now();
  let saved: number | undefined;
  let pending: number | undefined;

  function flush() {
    if (pending === undefined || pending === saved)
      return;
    lastWrite = now();
    saved = pending;
    save(saved);
  }

  function update(time: number) {
    if (!Number.isFinite(time) || time < 0)
      return;
    pending = time;
    if (now() - lastWrite >= interval)
      flush();
  }

  function end() {
    pending = 0;
    flush();
  }

  // 应用其他设备的进度时丢弃旧播放器尚未提交的位置，不触发本机保存。
  function restore(position: number) {
    pending = undefined;
    saved = position;
    lastWrite = now();
  }

  return { update, flush, end, restore };
}
