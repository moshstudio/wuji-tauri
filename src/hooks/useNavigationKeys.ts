import { useEventListener } from '@vueuse/core';
import { useRouter } from 'vue-router';
import { useBackStore, useDisplayStore } from '@/store';
import { tryDismissOverlay } from '@/utils/overlayBack';

export function useNavigationKeys() {
  const router = useRouter();
  const back = useBackStore();
  const display = useDisplayStore();
  useEventListener(window, 'keydown', (event) => {
    if (event.defaultPrevented || event.repeat || event.isComposing || display.fullScreenMode)
      return;
    const page = router.currentRoute.value.name;
    if (event.key === 'Escape' && ['GlobalSearch', 'SourceCheck', 'OfflineBooks'].includes(String(page))) {
      event.preventDefault();
      if (!tryDismissOverlay())
        void back.back();
      return;
    }
    if (event.target instanceof Element && event.target.closest('textarea, input, select, [contenteditable=true], .monaco-editor'))
      return;
    if (event.shiftKey || document.querySelector('.van-overlay:not([style*="display: none"])'))
      return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (page === 'GlobalSearch')
        document.querySelector<HTMLInputElement>('[data-global-search] input')?.focus();
      else
        void router.push({ name: 'GlobalSearch' });
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && /^[1-6]$/.test(event.key)) {
      const tab = display.tabBarPages.filter(item => item.enable)[Number(event.key) - 1];
      if (tab) {
        event.preventDefault();
        void router.push({ name: tab.name });
      }
    }
  });
}
