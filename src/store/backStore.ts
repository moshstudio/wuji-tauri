import type Fullscreen from 'xgplayer/es/plugins/fullscreen';
import { defineStore } from 'pinia';
import { useRoute } from 'vue-router';
import { useBackHistory } from '@/hooks/useBackHistory';
import { router } from '@/router';
import { tryDismissOverlay } from '@/utils/overlayBack';
import { useDisplayStore } from './displayStore';

export const useBackStore = defineStore('back', () => {
  const displayStore = useDisplayStore();
  const route = useRoute();
  const navigateBack = useBackHistory(router);
  const back = async (buttonClick = false): Promise<boolean> => {
    if (displayStore.isAndroid && tryDismissOverlay())
      return true;

    if (displayStore.showLeftPopup) {
      if (
        ['Home', 'Photo', 'Song', 'Book', 'Comic', 'Video'].includes(
          route.name as string,
        )
      ) {
        displayStore.showLeftPopup = false;
        return true;
      }
    }

    if (route.name === 'VideoDetail') {
      if (!buttonClick && displayStore.showVideoPlaylist) {
        displayStore.showVideoPlaylist = false;
        return true;
      }
      else {
        if (displayStore.fullScreenMode) {
          if (displayStore.videoPlayer) {
            if (displayStore.isAndroid) {
              displayStore.fullScreenMode = false;
              const plugin = displayStore.videoPlayer.getPlugin(
                'fullscreen',
              ) as Fullscreen;
              plugin.animate(false);
            }
            else {
              displayStore.videoPlayer.exitFullscreen();
            }
          }
          else {
            displayStore.fullScreenMode = false;
          }
          return true;
        }
      }
    }

    // if (displayStore.fullScreenMode) {
    //   displayStore.fullScreenMode = false;
    //   return;
    // }
    // if (route.name === 'VideoDetail') {
    //   if (buttonClick) {
    //     displayStore.fullScreenMode = false;
    //   }
    // }
    // if (!path) {
    //   if (displayStore.fullScreenMode) {
    //     displayStore.fullScreenMode = false;
    //     return;
    //   }
    //   if (
    //     route.name?.toString().startsWith('Video') &&
    //     displayStore.showVideoComponent
    //   ) {
    //     displayStore.showVideoComponent = false;
    //     displayStore.fullScreenMode = false;
    //     return;
    //   }
    //   if (
    //     route.name?.toString().startsWith('Song') &&
    //     displayStore.showSongPlayingList
    //   ) {
    //     displayStore.showSongPlayingList = false;
    //     return;
    //   }
    // }

    if (
      route.name?.toString().startsWith('Song')
      && displayStore.showSongPlayingList
    ) {
      displayStore.showSongPlayingList = false;
      return true;
    }

    if (!await navigateBack() && displayStore.isAndroid)
      await displayStore.exitApp();
    return false;
  };

  window.androidBackCallback = () => back();
  return { back };
});
