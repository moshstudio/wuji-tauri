import type { Ref } from 'vue';
import { onActivated, onDeactivated, watch } from 'vue';
import { useDisplayStore } from '@/store';

export function useBookReaderMenu(showMenu: Ref<boolean>) {
  const display = useDisplayStore();
  function sync() {
    display.showTabBar = showMenu.value;
  }

  watch(showMenu, sync, { immediate: true });
  onActivated(sync);
  onDeactivated(() => {
    if (!display.isAppView)
      display.showTabBar = true;
  });
}
