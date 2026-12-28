// 首页和收藏页都按容器的内容宽度排版，虚拟列表也使用同一行高。
const mediaSizes = {
  list: { minWidth: 300, height: 124, ratio: 0 },
  song: { minWidth: 285, height: 66, ratio: 0 },
  photo: { minWidth: 136, height: 72, ratio: 1 },
  video: { minWidth: 136, height: 82, ratio: 4 / 3 },
  playlist: { minWidth: 136, height: 60, ratio: 1 },
  book: { minWidth: 140, height: 104, ratio: 5 / 4 },
  comic: { minWidth: 140, height: 104, ratio: 5 / 4 },
};
export type MediaGridKind = keyof typeof mediaSizes;

export function mediaGrid(kind: MediaGridKind, width: number, large = false) {
  const { minWidth, height, ratio } = mediaSizes[kind];
  // 280px 仍可排下三张 88px 的封面。虚拟列表与普通网格共用实际间距。
  const gap = width >= 720 ? 16 : width < 288 ? 8 : 12;
  const fit = (min: number) => Math.floor((width + gap) / (min + gap));
  // 窄屏允许三列小封面，宽屏为标题留出更多空间。
  const compact = kind === 'photo' || kind === 'video' || kind === 'playlist';
  const normalColumns = Math.max(fit(minWidth), compact ? Math.min(3, fit(88)) : 0);
  const columns = Math.max(1, large ? fit(182) : normalColumns);
  const cardWidth = Math.max(0, (width + gap) / columns - gap);
  const coverHeight = Math.round(cardWidth * ratio);
  return { gap, columns, cardWidth, coverHeight, captionHeight: height, cardHeight: height + coverHeight };
}
