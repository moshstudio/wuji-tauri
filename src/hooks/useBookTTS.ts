import { onMountedOrActivated } from '@vant/use';
import { onBeforeUnmount, watch, watchPostEffect } from 'vue';
import { useTTSStore } from '@/store';

// 使用原有文本节点标记当前词，不拆分段落或触发整页重新排版。
export function useSpeakingWord(target: () => HTMLElement | undefined | null, start = () => 0) {
  if (typeof Highlight === 'undefined' || !CSS.highlights)
    return;
  const tts = useTTSStore();
  const key = 'wuji-speaking-word';
  watchPostEffect((cleanup) => {
    const from = tts.speakingCharIndex;
    const to = tts.speakingCharEnd;
    if (!tts.speakingParagraph || from < 0 || to <= from)
      return;
    const base = start();
    const text = target()?.firstChild;
    if (!(text instanceof Text) || from < base || from - base >= text.length)
      return;
    const range = new Range();
    range.setStart(text, from - base);
    range.setEnd(text, Math.min(text.length, to - base));
    const highlight = new Highlight(range);
    CSS.highlights.set(key, highlight);
    cleanup(() => {
      if (CSS.highlights.get(key) === highlight)
        CSS.highlights.delete(key);
    });
  });
}

// 两种阅读模式共用同一个朗读队列，文字位置始终相对于完整段落。
export function useBookTTS(options: {
  chapterId: () => string | undefined;
  title: () => string | undefined;
  chapterContent: () => string | undefined;
  textAt: (index: number) => string | undefined;
  nextChapter: () => void;
  prevChapter: () => void;
}) {
  const tts = useTTSStore();

  function playParagraph(index: number, offset = 0) {
    const chapterId = options.chapterId();
    const content = options.textAt(index);
    if (!chapterId || !content)
      return;
    void tts.playVoice({ chapterId, title: options.title(), index, content }, offset);
    for (let i = index + 1; i <= index + 2; i++) {
      const next = options.textAt(i);
      if (next)
        void tts.generateVoice(next);
    }
  }

  watch([options.chapterId, options.chapterContent], ([id, content]) => {
    if (!id || !content || !tts.isReading)
      return;
    const playing = tts.speakingParagraph;
    if (playing?.chapterId === id && playing.content === options.textAt(playing.index))
      return;
    playParagraph(0);
  }, { flush: 'post', immediate: true });

  let unregister: (() => void) | undefined;
  onMountedOrActivated(() => {
    unregister = tts.registerReader({
      next: options.nextChapter,
      prev() {
        if ((tts.speakingParagraph?.index ?? 0) > 0)
          playParagraph(0);
        else
          options.prevChapter();
      },
      ended(paragraph) {
        if (paragraph.chapterId !== options.chapterId())
          return;
        const next = paragraph.index + 1;
        if (options.textAt(next))
          playParagraph(next);
        else
          options.nextChapter();
      },
    });
  });
  onBeforeUnmount(() => unregister?.());

  return playParagraph;
}
