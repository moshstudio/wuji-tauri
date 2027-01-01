import { getSourceTypeTheme } from '@wuji-tauri/components/utils/source.ts';
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { tabLocation } from '@/hooks/useBackHistory';
import { useDisplayStore } from '@/store';

// 两端共享分类顺序、图标和上次停留的位置。
export function useTabPages() {
  const display = useDisplayStore();
  const router = useRouter();
  return computed(() => {
    const destinations = {
      Home: { selectedIcon: 'wap-home', to: '/home' },
      Photo: { selectedIcon: 'photo', to: display.photoPath },
      Song: { selectedIcon: 'music', to: display.songPath },
      Book: { selectedIcon: 'bookmark', to: display.bookPath },
      Comic: { selectedIcon: 'comment-circle', to: display.comicPath },
      Video: { selectedIcon: 'video', to: display.videoPath },
    };
    return display.tabBarPages.filter(page => page.enable).flatMap(({ name }) => {
      const destination = destinations[name as keyof typeof destinations];
      if (!destination)
        return [];
      return [{
        name,
        selectedIcon: destination.selectedIcon,
        to: tabLocation(router, destination.to),
        icon: `${destination.selectedIcon}-o`,
        theme: getSourceTypeTheme(name),
      }];
    });
  });
}
