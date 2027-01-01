import { createSharedComposable, useEventListener } from '@vueuse/core';
import { onScopeDispose } from 'vue';

let host: HTMLDivElement | undefined;

// 函数式弹窗只在打开时读取 teleport，因此和选集面板共用同一个挂载节点。
export function videoOverlayTarget() {
  return host ?? 'body';
}

export const useVideoOverlayTarget = createSharedComposable(() => {
  const target = document.createElement('div');
  // 不占用播放器网格，也不创建额外的层叠上下文。
  target.style.display = 'contents';
  host = target;

  function sync() {
    const fullscreen = document.fullscreenElement;
    const parent = fullscreen?.matches('.xgplayer-container') ? fullscreen : document.body;
    if (target.parentElement !== parent)
      parent.appendChild(target);
  }

  sync();
  useEventListener(document, 'fullscreenchange', sync);
  onScopeDispose(() => {
    target.remove();
    host = undefined;
  });
  return target;
});
