import { onMountedOrActivated } from '@vant/use';
import { onBeforeUnmount, watch, watchPostEffect } from 'vue';
import { useTTSStore } from '@/store';
import { findSpeechParagraph } from '@/utils/tts/paragraphs';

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
    if (!chapterId || !options.chapterContent())
      return;
    const current = findSpeechParagraph(options.textAt, index, offset);
    if (!current) {
      // 从章末分隔线开始听时，也要让下一章加载后的监听器接着读。
      tts.isReading = true;
      options.nextChapter();
      return;
    }
    void tts.playVoice({ chapterId, title: options.title(), index: current.index, content: current.content }, current.offset);
    let cursor = current.index + 1;
    for (let i = 0; i < 2; i++) {
      const next = findSpeechParagraph(options.textAt, cursor);
      if (!next)
        break;
      void tts.generateVoice(next.content);
      cursor = next.index + 1;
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
        const first = findSpeechParagraph(options.textAt, 0);
        if (first && (tts.speakingParagraph?.index ?? 0) > first.index)
          playParagraph(0);
        else
          options.prevChapter();
      },
      ended(paragraph) {
        if (paragraph.chapterId !== options.chapterId())
          return;
        playParagraph(paragraph.index + 1);
      },
    });
  });
  onBeforeUnmount(() => unregister?.());

  return playParagraph;
}
