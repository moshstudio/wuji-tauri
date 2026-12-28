import type { Ref } from 'vue';
import { useEventListener } from '@vueuse/core';

export function useHorizontalSwipe(container: Ref<HTMLElement | undefined>, move: (step: number) => void) {
  let start: Touch | undefined;
  useEventListener(container, 'touchstart', (event) => {
    start = event.touches.length === 1 ? event.touches[0] : undefined;
  }, { passive: true });
  useEventListener(container, 'touchcancel', () => {
    start = undefined;
  });
  useEventListener(container, 'touchend', (event) => {
    const from = start;
    start = undefined;
    if (!from || event.touches.length || !event.changedTouches.length || window.getSelection()?.toString())
      return;
    const end = event.changedTouches[0];
    const dx = end.clientX - from.clientX;
    const dy = end.clientY - from.clientY;
    if (Math.abs(dx) >= 65 && Math.abs(dx) > Math.abs(dy) * 2)
      move(dx < 0 ? 1 : -1);
  }, { passive: true });
}
