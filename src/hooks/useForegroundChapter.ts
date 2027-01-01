import type { BookChapter } from '@wuji-tauri/source-extension';
import { computed, watch } from 'vue';

interface ReadingPosition {
  lastReadTime?: number;
  lastReadChapter?: BookChapter;
}

interface ForegroundOptions {
  visible: () => boolean;
  reader: () => string | undefined;
  displayedAt: () => number;
  refresh: () => Promise<boolean>;
}

export function useForegroundChapter<Content>(options: ForegroundOptions & {
  chapterId: () => string | undefined;
  position: () => ReadingPosition | undefined;
  load: (chapter: BookChapter) => Promise<Content | undefined>;
  display: (chapter: BookChapter, content: Content, time: number) => void;
}) {
  return useForegroundProgress({
    ...options,
    reader: () => options.chapterId() ? options.reader() : undefined,
    target() {
      const record = options.position();
      const chapter = record?.lastReadChapter;
      if (chapter && chapter.id !== options.chapterId())
        return { key: chapter.id, time: record?.lastReadTime ?? 0, value: chapter };
    },
  });
}

// 只跟随切回前台时的同步，不在正常阅读或播放中被定时同步打断。
export function useForegroundProgress<T, Content>(options: ForegroundOptions & {
  target: () => { key: string; time: number; value: T } | undefined;
  load: (target: T, signal: AbortSignal) => Promise<Content | undefined>;
  display: (target: T, content: Content, time: number) => void;
}) {
  let cancel = () => {};

  watch(options.visible, (visible, _, onCleanup) => {
    if (!visible)
      return;
    const reader = options.reader();
    if (!reader)
      return;

    const current = () => options.visible() && options.reader() === reader;
    const target = computed(() => current() ? options.target() : undefined);
    let active = true;
    let loading = false;
    // 首次前台拉取可能早于电脑上传，稍后再检查一次。相同章节的翻页不触发跳转。
    const timer = setTimeout(async () => {
      if (current() && !loading)
        await options.refresh();
      if (active && !loading)
        cancel();
    }, 2500);
    const stop = watch(
      [() => target.value?.time, () => target.value?.key],
      async (_, __, invalidate) => {
        const saved = target.value;
        if (!current() || !saved || saved.time <= options.displayedAt())
          return;
        const controller = new AbortController();
        loading = true;
        invalidate(() => {
          controller.abort();
          loading = false;
        });
        const content = await options.load(saved.value, controller.signal).catch(() => undefined);
        if (controller.signal.aborted)
          return;
        cancel();
        if (content && current() && saved.time > options.displayedAt())
          options.display(saved.value, content, saved.time);
      },
      { immediate: true },
    );
    cancel = () => {
      active = false;
      clearTimeout(timer);
      stop();
    };
    onCleanup(cancel);
  }, { flush: 'sync' });

  return () => cancel();
}
