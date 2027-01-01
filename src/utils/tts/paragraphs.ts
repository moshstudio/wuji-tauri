export function hasSpeech(text: string) {
  return /[\p{L}\p{N}]/u.test(text);
}

// 只检查尚未读到的部分，保留原段号和全文，供翻页、滚动和逐词高亮定位。
export function findSpeechParagraph(textAt: (index: number) => string | undefined, index: number, offset = 0) {
  for (let i = index; ; i++) {
    const content = textAt(i);
    if (content === undefined)
      return;
    const start = i === index ? offset : 0;
    if (hasSpeech(content.slice(start)))
      return { index: i, content, offset: start };
  }
}
