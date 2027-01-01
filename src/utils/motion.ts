import type { ObjectDirective } from 'vue';
import { nextTick } from 'vue';

export function reduceMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

export function scrollToCenter(target?: Element | null, smooth = true) {
  target?.scrollIntoView({ block: 'center', behavior: smooth && !reduceMotion() ? 'smooth' : 'instant' });
}

// 只响应指定的视图变化，保留图片、虚拟列表及其滚动容器。
type ViewKey = string | number | boolean | undefined;
type View = ViewKey | ViewKey[];

function unchanged(value: View, oldValue: View | null) {
  return value === oldValue || (Array.isArray(value) && Array.isArray(oldValue)
    && value.length === oldValue.length && value.every((item, i) => item === oldValue[i]));
}

const fades = new WeakMap<HTMLElement, Animation>();
export const vSwap: ObjectDirective<HTMLElement, View> = {
  updated(el, { value, oldValue }) {
    if (unchanged(value, oldValue) || !el.animate || reduceMotion())
      return;
    const last = fades.get(el);
    if (last?.playState === 'running')
      return;
    fades.set(el, el.animate([{ opacity: 0.45 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' }));
  },
};

// 布局切换时页面会回到顶部。只测量开头少量卡片，不在滚动或分页时扫描列表。
const positions = new WeakMap<HTMLElement, Map<Element, DOMRect>>();
export const vReflow: ObjectDirective<HTMLElement, View> = {
  beforeUpdate(el, { value, oldValue }) {
    if (unchanged(value, oldValue) || !el.animate || reduceMotion())
      return;
    const first = new Map<Element, DOMRect>();
    let child = el.firstElementChild;
    while (child && first.size < 18) {
      const rect = child.getBoundingClientRect();
      if (rect.top >= window.innerHeight)
        break;
      first.set(child, rect);
      child = child.nextElementSibling;
    }
    positions.set(el, first);
  },
  updated(el) {
    const first = positions.get(el);
    if (!first)
      return;
    positions.delete(el);
    const last = new Map<Element, DOMRect>();
    for (const child of first.keys()) {
      if (child.parentElement === el)
        last.set(child, child.getBoundingClientRect());
    }
    for (const [child, rect] of last) {
      const prev = first.get(child)!;
      if (!rect.width || !prev.width || rect.top >= window.innerHeight)
        continue;
      const x = prev.left - rect.left;
      const y = prev.top - rect.top;
      const scale = Math.max(0.8, Math.min(1.2, prev.width / rect.width));
      child.animate([
        { opacity: 0.4, transform: `translate(${x}px, ${y}px) scale(${scale})`, transformOrigin: 'top left' },
        { opacity: 1, transform: 'none', transformOrigin: 'top left' },
      ], { duration: 240, easing: 'cubic-bezier(.22, .75, .25, 1)' });
    }
  },
};

// 使用标签在滚动容器内的位置，切换到屏幕外的分组时也能跟随滚动。
function tabCenter(el: HTMLElement) {
  const active = el.querySelector<HTMLElement>('.media-tab[aria-pressed="true"]');
  return active && active.offsetLeft + active.offsetWidth / 2;
}
const centers = new WeakMap<HTMLElement, number>();
export const vTabSlide: ObjectDirective<HTMLElement, unknown> = {
  beforeUpdate(el, { value, oldValue }) {
    if (value !== oldValue)
      centers.set(el, tabCenter(el) ?? 0);
  },
  updated(el, { value, oldValue }) {
    if (value === oldValue || reduceMotion())
      return;
    const start = centers.get(el);
    const end = tabCenter(el);
    if (start && end)
      el.style.setProperty('--tab-offset', `${start - end}px`);
  },
};

// 脱离文档流前保留被移除行的位置，让其余行可以立即补位。
export function pinLeavingRow(node: Element) {
  if (!(node instanceof HTMLElement) || reduceMotion())
    return;
  const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = node;
  Object.assign(node.style, {
    position: 'absolute',
    left: `${offsetLeft}px`,
    top: `${offsetTop}px`,
    width: `${offsetWidth}px`,
    height: `${offsetHeight}px`,
  });
}

// 只在用户实际移除后调用。此时数据已写入，Vue 还没有替换旧的可见行。
export async function animateRemoval(grid?: HTMLElement) {
  const viewport = grid?.parentElement;
  if (!grid || !viewport || !grid.animate || reduceMotion())
    return;
  const bounds = viewport.getBoundingClientRect();
  const before = new Map<HTMLElement, DOMRect>();
  for (const node of grid.children) {
    if (!(node instanceof HTMLElement))
      continue;
    const rect = node.getBoundingClientRect();
    if (rect.bottom > bounds.top && rect.top < bounds.bottom)
      before.set(node, rect);
  }
  await nextTick();
  if (!grid.isConnected || !before.size)
    return;
  const after = new Map<HTMLElement, DOMRect>();
  for (const node of before.keys()) {
    if (node.parentElement === grid)
      after.set(node, node.getBoundingClientRect());
  }
  // 将已卸载的行短暂放在独立的裁剪层，避免撑高列表或再次请求封面。
  const layer = document.createElement('div');
  layer.inert = true;
  layer.style.cssText = 'position:absolute;inset-inline:0;height:100%;overflow:hidden;pointer-events:none';
  layer.style.top = `${viewport.scrollTop}px`;
  for (const [node, rect] of before) {
    const current = after.get(node);
    if (current) {
      const x = rect.left - current.left;
      const y = rect.top - current.top;
      if (x || y) {
        node.animate([
          { transform: `translate(${x}px, ${y}px)` },
          { transform: 'none' },
        ], { duration: 220, easing: 'cubic-bezier(.22, .75, .25, 1)' });
      }
    }
    else if (!node.isConnected) {
      Object.assign(node.style, {
        position: 'absolute',
        left: `${rect.left - bounds.left}px`,
        top: `${rect.top - bounds.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      });
      layer.append(node);
    }
  }
  if (layer.childElementCount) {
    viewport.append(layer);
    const fade = layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: 'ease-out' });
    fade.onfinish = fade.oncancel = () => layer.remove();
  }
}
