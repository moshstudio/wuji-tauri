/// <reference lib="es2022.intl" />
import type { LineData, ReaderOptions, ReaderResult } from './types';
import { buildParagraphs, paginateLines } from '../readerContent';

const closing = new Set('，。；：、？！）》」』】〕〉’”…,.:;!?%)]}');
const opening = new Set('（《「『【〔〈‘“([{');
const word = /\w/;
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined;

// 普通中英文直接用字符串下标。复杂文本的断点仍保存为 UTF-16 偏移，与语音时间轴一致。
function boundaries(text: string) {
  if (/^[\u0020-\u007E\u3000-\u303F\u3400-\u9FFF\uFF01-\uFF60\u2010-\u2027]+$/.test(text))
    return;
  const points: number[] = [];
  if (segmenter) {
    for (const part of segmenter.segment(text))
      points.push(part.index);
  }
  else {
    // 较旧的 WebView 也应保留代理对、组合音标、旗帜和连字表情。
    const groups = /\p{Regional_Indicator}{2}|.[\p{Mark}\p{Emoji_Modifier}]*(?:\u200D.[\p{Mark}\p{Emoji_Modifier}]*)*/gu;
    for (const part of text.matchAll(groups))
      points.push(part.index!);
  }
  points.push(text.length);
  return points;
}

// 从一个全角字宽的估计值开始，先扩展再二分。即使容器窄于一个字也必须前进。
function fitCount(count: number, estimate: number, fits: (end: number) => boolean) {
  let lo = Math.min(count, Math.max(1, estimate));
  let hi = lo;
  if (fits(lo)) {
    while (lo < count) {
      hi = Math.min(count, lo + 1);
      if (!fits(hi))
        return lo;
      lo = hi;
      hi = Math.min(count, lo * 2);
      if (!fits(hi))
        break;
      lo = hi;
    }
  }
  else {
    lo = 1;
  }
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid))
      lo = mid;
    else
      hi = mid;
  }
  return lo;
}

export function wrapParagraph(text: string, pIndex: number, isTitle: boolean, width: number, size: number, indent: number, measure: (text: string) => number) {
  const points = boundaries(text);
  const count = points ? points.length - 1 : text.length;
  const offset = (i: number) => points ? points[i] : i;
  const lines: LineData[] = [];
  let start = 0;
  while (start < count) {
    const pFirst = !isTitle && start === 0;
    const available = width - (pFirst ? indent * size : 0);
    const textIndex = offset(start);
    const length = fitCount(count - start, Math.floor(available / size), n => measure(text.slice(textIndex, offset(start + n))) <= available);
    let end = start + length;
    if (end < count) {
      // 避免行首闭标点、行尾开标点及半个英文单词。超长单词允许在字形边界换行。
      let candidate = end;
      while (candidate > start) {
        const left = text[offset(candidate - 1)];
        const right = text[offset(candidate)];
        if (!opening.has(left) && !closing.has(right) && !(word.test(left) && word.test(right)))
          break;
        candidate--;
      }
      if (candidate > start)
        end = candidate;
      // 行末空格保留在原段内，避免下一行产生额外缩进。
      if (text[offset(end)] === ' ')
        end++;
    }
    lines.push({
      isTitle,
      center: end < count && end >= start + length - 1,
      pFirst,
      pLast: end === count,
      pIndex,
      lineIndex: lines.length + 1,
      textIndex,
      text: text.slice(textIndex, offset(end)),
    });
    start = end;
  }
  return lines;
}

function measureWith(ctx: CanvasRenderingContext2D, font: string) {
  ctx.font = font;
  // 仅在本次排版中复用测量结果，不跨字体、字号或章节保留。
  const cache = new Map<string, number>();
  return (text: string) => {
    const cached = cache.get(text);
    if (cached !== undefined)
      return cached;
    const width = ctx.measureText(text).width;
    if (cache.size < 2048)
      cache.set(text, width);
    return width;
  };
}

export default function Reader(content: string, options: ReaderOptions): ReaderResult {
  const { width, height, fontSize, fontWeight = 400, lineHeight = 1.4, pIndent = 0, pGap = 0, title, titleSize = fontSize, titleHeight = lineHeight, titleGap = 0, titleWeight = fontWeight } = options;
  if (!content || !(width > 0 && height > 0 && fontSize > 0))
    return [];
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx)
    return [];
  const family = options.fontFamily || getComputedStyle(document.documentElement).fontFamily;
  const paragraphs = buildParagraphs(title, content);
  const lines: LineData[] = [];
  let measureBody: ReturnType<typeof measureWith> | undefined;
  for (const [index, text] of paragraphs.entries()) {
    const isTitle = !!title && index === 0;
    const measure = isTitle
      ? measureWith(ctx, `${titleWeight} ${titleSize}px ${family}`)
      : (measureBody ??= measureWith(ctx, `${fontWeight} ${fontSize}px ${family}`));
    for (const line of wrapParagraph(text, index, isTitle, width, isTitle ? titleSize : fontSize, pIndent, measure))
      lines.push(line);
  }
  return paginateLines(lines, { height, fontSize, lineHeight, titleSize, titleHeight, titleGap, pGap });
}
