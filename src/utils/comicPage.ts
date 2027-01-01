export function comicPage(page: number | undefined, count: number) {
  if (page === undefined || !Number.isInteger(page) || page < 0 || !count)
    return 0;
  return Math.min(page, count - 1);
}

// 取视口靠上处正在阅读的图片。用二分查找避免长章节滚动时测量每张图片。
export function visibleComicPage(count: number, top: (index: number) => number, line: number) {
  let start = 0;
  let end = count;
  while (start + 1 < end) {
    const mid = Math.floor((start + end) / 2);
    if (top(mid) <= line)
      start = mid;
    else
      end = mid;
  }
  return start;
}
