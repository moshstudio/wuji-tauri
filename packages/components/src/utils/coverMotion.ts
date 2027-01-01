// 虚拟列表回滚会重建卡片，只记住最近展示过的封面地址，不持有图片。
const shown = new Set<string>();

export function shouldRevealCover(src: string, elapsed: number, cached: boolean) {
  if (!src || src.startsWith('data:') || shown.has(src))
    return false;
  shown.add(src);
  if (shown.size > 512)
    shown.delete(shown.values().next().value!);
  return !cached && elapsed >= 80;
}
