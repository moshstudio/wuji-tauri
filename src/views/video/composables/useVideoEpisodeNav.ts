import type {
  VideoEpisode,
  VideoItem,
  VideoResource,
} from '@wuji-tauri/source-extension';
import type { Ref } from 'vue';
import { showToast } from 'vant';
import { computed } from 'vue';
import { getAdjacentEpisode } from '@/utils/videoEpisode';

export function useVideoEpisodeNav(options: {
  videoItem: Ref<VideoItem | undefined>;
  playingResource: Ref<VideoResource | undefined>;
  playingEpisode: Ref<VideoEpisode | undefined>;
  play: (resource: VideoResource, episode: VideoEpisode) => Promise<void>;
}) {
  const {
    videoItem,
    playingResource,
    playingEpisode,
    play,
  } = options;

  const prevEpisode = computed(() =>
    getAdjacentEpisode(
      playingResource.value?.episodes,
      playingEpisode.value?.id,
      -1,
    ),
  );

  const nextEpisode = computed(() =>
    getAdjacentEpisode(
      playingResource.value?.episodes,
      playingEpisode.value?.id,
      1,
    ),
  );

  async function playNext() {
    if (
      !playingResource.value?.episodes
      || !playingEpisode.value
      || !videoItem.value
    ) {
      return;
    }
    const episodes = playingResource.value.episodes;
    const index = episodes.findIndex(
      item => item.id === playingEpisode.value!.id,
    );
    if (index === -1) {
      return;
    }
    if (index === episodes.length - 1) {
      showToast('没有下一集了');
      return;
    }
    await play(playingResource.value, episodes[index + 1]);
  }

  async function playPrevious() {
    if (
      !playingResource.value?.episodes
      || !playingEpisode.value
      || !videoItem.value
    ) {
      return;
    }
    const episodes = playingResource.value.episodes;
    const index = episodes.findIndex(
      item => item.id === playingEpisode.value!.id,
    );
    if (index === -1) {
      return;
    }
    if (index === 0) {
      showToast('已经是第一集了');
      return;
    }
    await play(playingResource.value, episodes[index - 1]);
  }

  return {
    prevEpisode,
    nextEpisode,
    playNext,
    playPrevious,
  };
}
