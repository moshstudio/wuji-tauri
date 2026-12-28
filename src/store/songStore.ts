import type { PluginListener } from '@tauri-apps/api/core';
import type {
  PlaylistInfo,
  SongExtension,
  SongInfo,
} from '@wuji-tauri/source-extension';
import type { SongSource } from '@/types';
import type { Lyric } from '@/utils/lyric';
import { debounceFilter, useStorageAsync } from '@vueuse/core';
import { joinSongArtists } from '@wuji-tauri/components';
import { fetch } from '@wuji-tauri/fetch';
import { SongPlayMode } from '@wuji-tauri/source-extension/enums';
import _ from 'lodash';
import { defineStore } from 'pinia';
import * as androidMedia from 'tauri-plugin-mediasession-api';
import { showFailToast, showLoadingToast, showToast } from 'vant';
import { onMounted, onUnmounted, ref, triggerRef, watch } from 'vue';
import { setInterval, setTimeout } from 'worker-timers';
import { useSongPlayback } from '@/hooks/useSongPlayback';
import { selectedMedia } from '@/utils/discovery';
import { getLyric, parseLyric } from '@/utils/lyric';
import { sameMedia } from '@/utils/shelfIdentity';
import { getSongCover } from '@/utils/songCover';
import { beginListRequest, searchOutcome } from '@/utils/sourceListRequest';
import { useDisplayStore } from './displayStore';
import { useExtensionStore } from './extensionStore';
import { useSongCacheStore } from './songCacheStore';
import { useTTSStore } from './ttsStore';
import { createKVStore, tauriAddPluginListener } from './utils';

export const useSongStore = defineStore('song', () => {
  const displayStore = useDisplayStore();
  const songCacheStore = useSongCacheStore();
  const extensionStore = useExtensionStore();
  const kvStorage = createKVStore();

  const audioRef = ref<HTMLAudioElement>();
  const volumeVisible = ref<boolean>(false); // 设置音量弹窗
  const playlist = useStorageAsync<SongInfo[]>('songPlaylist', []);
  const playingPlaylist = useStorageAsync<SongInfo[]>(
    'songPlayingPlaylist',
    [],
  ); // 当前播放列表
  const audioDuration = ref(0); // 音频总时长
  const audioCurrent = ref(0); // 音频当前播放时间
  const audioVolume = useStorageAsync<number>('songVolume', 1); // 音频声音，范围 0-1
  const isPlaying = ref<boolean>(false); // 音频播放状态：true 播放，false 暂停
  const preparingSong = ref(false);
  let playRequest = 0;
  const playMode = useStorageAsync<SongPlayMode>(
    'songPlayMode',
    SongPlayMode.list,
  );
  const playProgress = ref(0); // 音频播放进度
  const consecutivePlayFailures = ref(0); // 连续播放失败次数

  const playingSong = useStorageAsync<SongInfo>(
    'songPlayingSong',
    null,
    undefined,
    {
      serializer: {
        read: (raw: string) => {
          return JSON.parse(raw);
        },
        write: (value: SongInfo) => {
          return JSON.stringify(value);
        },
      },
    },
  ); // 当前播放

  const songSources = useStorageAsync<SongSource[]>(
    'songSources',
    [],
    kvStorage.storage,
    {
      eventFilter: debounceFilter(1000),
    },
  );

  const now = ref(Date.now());

  // 每秒更新时间戳
  onMounted(() => {
    setInterval(() => {
      now.value = Date.now();
    }, 1000);
  });

  const getSongSource = (sourceId: string): SongSource | undefined => {
    return songSources.value.find(source => source.item.id === sourceId);
  };

  const lyricInflight = new Map<string, Promise<Lyric | undefined>>();

  const parseLyricText = (text?: string | null): Lyric | undefined => {
    if (!text)
      return undefined;
    const parsed = parseLyric(text);
    return parsed.length ? parsed : undefined;
  };

  const getSongLyric = async (song: SongInfo): Promise<Lyric | undefined> => {
    const key = `${song.sourceId}:${song.id}`;
    const inflight = lyricInflight.get(key);
    if (inflight)
      return inflight;

    const task = (async () => {
      const existing = parseLyricText(song.lyric);
      if (existing)
        return existing;

      try {
        const source = getSongSource(song.sourceId);
        if (source) {
          const sc = (await extensionStore.getSourceClass(
            source.item,
          )) as SongExtension;
          const text = await sc?.execGetLyric(song);
          const parsed = parseLyricText(text);
          if (parsed) {
            song.lyric = text!;
            return parsed;
          }
        }
      }
      catch (error) {
        console.warn('getSongLyric from source', error);
      }

      if (!song.name)
        return undefined;
      try {
        return await getLyric(song.name, joinSongArtists(song.artists));
      }
      catch (error) {
        console.warn('getSongLyric fallback', error);
        return undefined;
      }
    })().finally(() => {
      lyricInflight.delete(key);
    });

    lyricInflight.set(key, task);
    return task;
  };

  const playback = useSongPlayback(playingSong, songSources, audioRef);

  async function switchPlaybackSource(song: SongInfo) {
    const ticket = ++playRequest;
    preparingSong.value = true;
    try {
      const tts = useTTSStore();
      if (tts.isReading)
        tts.stop();
      const result = await playback.start(song);
      if (ticket !== playRequest || result === 'cancelled')
        return false;
      if (result !== 'playing') {
        showFailToast('该音源暂时无法播放');
        return false;
      }
      consecutivePlayFailures.value = 0;
      return true;
    }
    catch {
      if (ticket === playRequest)
        showFailToast('切换失败，请重试');
      return false;
    }
    finally {
      if (ticket === playRequest)
        preparingSong.value = false;
    }
  }

  abstract class BaseHelper {
    constructor() {
      audioRef.value = new Audio();
      this.onMounted = this.onMounted.bind(this);
      this.watch = this.watch.bind(this);
      this.setPlaylist = this.setPlaylist.bind(this);
      this.onPlay = this.onPlay.bind(this);
      this.onPause = this.onPause.bind(this);
      this.prevSong = this.prevSong.bind(this);
      this.nextSong = this.nextSong.bind(this);
      this.onSetVolume = this.onSetVolume.bind(this);
      this.seek = this.seek.bind(this);
    }

    onMounted() {
      onMounted(() => {
        if (!audioRef.value)
          return;
        audioRef.value.volume = audioVolume.value;

        audioRef.value.addEventListener('play', () => {
          isPlaying.value = true;
        });
        audioRef.value.addEventListener('pause', () => {
          isPlaying.value = false;
        });
        audioRef.value.addEventListener('loadedmetadata', () => {
          audioDuration.value = audioRef.value!.duration;
        });
        audioRef.value.addEventListener('durationchange', () => {
          audioDuration.value = audioRef.value!.duration;
        });
        audioRef.value.addEventListener('timeupdate', () => {
          audioCurrent.value = audioRef.value!.currentTime;
        });
        audioRef.value.addEventListener('ended', () => {
          if (useTTSStore().isReading)
            return;
          if (playMode.value === SongPlayMode.single) {
            this.onPlay();
          }
          else {
            this.nextSong();
          }
        });
      });
    }

    watch() {
      watch(
        playMode,
        (__) => {
          if (playMode.value === SongPlayMode.random) {
            playingPlaylist.value = _.shuffle([...playlist.value]);
          }
          else {
            playingPlaylist.value = [...playlist.value];
          }
        },
        {
          immediate: true,
        },
      );
      watch(
        audioVolume,
        (newValue) => {
          if (!audioRef.value)
            return;
          audioRef.value.volume = newValue;
        },
        {
          immediate: true,
        },
      );
    }

    async setPlaylist(
      list: SongInfo[],
      firstSong: SongInfo,
      isAutoJump = false,
    ): Promise<void> {
      if (!isAutoJump) {
        consecutivePlayFailures.value = 0;
      }
      if (list !== playlist.value) {
        playlist.value = list;
        if (playMode.value === SongPlayMode.random) {
          playingPlaylist.value = _.shuffle(list);
        }
        else {
          playingPlaylist.value = [...list];
        }
      }

      if (!sameMedia(firstSong, playingSong.value)) {
        if (audioRef.value) {
          audioRef.value.removeAttribute('src');
          audioRef.value.srcObject = null;
          audioRef.value.currentTime = 0;
        }
        playingSong.value = firstSong;
        audioCurrent.value = 0;
        audioDuration.value = 0;
        isPlaying.value = false;
      }
      await this.onPlay();
    }

    async onPlay() {
      const ticket = ++playRequest;
      playback.cancel();
      preparingSong.value = true;
      try {
        await this.startPlayback(ticket);
      }
      catch {
        if (ticket === playRequest)
          showFailToast('无法开始播放，请重试');
      }
      finally {
        if (ticket === playRequest)
          preparingSong.value = false;
      }
    }

    private async startPlayback(ticket: number) {
      const ttsStore = useTTSStore();
      if (ttsStore.isReading)
        ttsStore.stop();
      if (!audioRef.value)
        return;
      if (!playingSong.value.picUrl) {
        // 获取封面
        void getSongCover(playingSong.value).catch(error => console.warn('获取歌曲封面失败', error));
      }
      if (ticket !== playRequest)
        return;
      if (audioRef.value.src || audioRef.value.srcObject) {
        await audioRef.value.play();
        return;
      }
      const result = await playback.start();
      if (ticket !== playRequest || result === 'cancelled')
        return;
      const song = playingSong.value;
      if (result === 'playing') {
        consecutivePlayFailures.value = 0;
        if (!song.lyric)
          void getSongLyric(song);
        return;
      }
      if (result === 'trial') {
        consecutivePlayFailures.value = 0;
        showToast('仅找到试听片段，可在播放页点击音源手动选择');
        return;
      }
      if (playMode.value === SongPlayMode.single || playingPlaylist.value.length <= 1) {
        showToast(`歌曲 ${song.name} 无法播放`);
        consecutivePlayFailures.value = 0;
        return;
      }
      consecutivePlayFailures.value++;
      if (consecutivePlayFailures.value < Math.min(5, playingPlaylist.value.length)) {
        await this.nextSong(true);
      }
      else {
        showToast('歌曲无法播放');
        consecutivePlayFailures.value = 0;
      }
    }

    async onPause(): Promise<void> {
      playRequest++;
      playback.cancel();
      preparingSong.value = false;
      if (!audioRef.value)
        return;
      audioRef.value.pause();
    }

    async prevSong(): Promise<void> {
      if (!playingPlaylist.value)
        return;
      const index = playingPlaylist.value.findIndex(
        item => sameMedia(item, playingSong.value),
      );
      if (index === -1)
        return;
      let prevIndex;
      if (index === 0) {
        prevIndex = playingPlaylist.value.length - 1;
      }
      else {
        prevIndex = index - 1;
      }
      await this.setPlaylist(playlist.value, playingPlaylist.value[prevIndex]);
    }

    async nextSong(isAutoJump = false): Promise<void> {
      if (!playingPlaylist.value)
        return;
      const index = playingPlaylist.value.findIndex(
        item => sameMedia(item, playingSong.value),
      );
      if (index === -1)
        return;
      let nextIndex;
      if (index + 1 === playingPlaylist.value.length) {
        nextIndex = 0;
      }
      else {
        nextIndex = index + 1;
      }
      await this.setPlaylist(
        playlist.value,
        playingPlaylist.value[nextIndex],
        isAutoJump,
      );
    }

    onSetVolume(value: number): Promise<void> | void {
      if (!audioRef.value)
        return;
      audioRef.value.volume = value;
      audioVolume.value = value;
    }

    seek(value: number): Promise<void> | void {
      if (!audioRef.value)
        return;
      audioRef.value.currentTime = value;
    }
  }

  class WinSongHelper extends BaseHelper {
    constructor() {
      super();
    }

    onMounted(): void {
      super.onMounted();
      if ('mediaSession' in navigator) {
        navigator.mediaSession.setActionHandler('play', () => {
          if (useTTSStore().isReading)
            return;
          this.onPlay();
        });
        navigator.mediaSession.setActionHandler('pause', () => {
          if (useTTSStore().isReading)
            return;
          this.onPause();
        });
        navigator.mediaSession.setActionHandler('nexttrack', () => {
          if (useTTSStore().isReading)
            return;
          this.nextSong();
        });
        navigator.mediaSession.setActionHandler('previoustrack', () => {
          if (useTTSStore().isReading)
            return;
          this.prevSong();
        });
        if (playingSong.value) {
          this.setMedisSession(playingSong.value, 'paused');
        }
      }
    }

    async onPlay(): Promise<void> {
      const ttsStore = useTTSStore();
      if (ttsStore.isReading)
        ttsStore.stop();
      await super.onPlay();
      if (isPlaying.value && playingSong.value && 'mediaSession' in navigator) {
        this.setMedisSession(playingSong.value, 'playing');
      }
    }

    async onPause(): Promise<void> {
      await super.onPause();
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'paused';
      }
    }

    setMedisSession = async (
      song: SongInfo,
      playbackState?: MediaSessionPlaybackState,
    ) => {
      try {
        const artwork = [];
        if (song.picUrl) {
          if (song.picHeaders) {
            const response = await fetch(song.picUrl, {
              headers: song.picHeaders,
              verify: false,
            });
            const blob = new Blob([await response.blob()], {
              type: 'image/png',
            });

            const b64: string = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onloadend = () => {
                const base64String = reader.result as string;
                resolve(base64String);
              };
              reader.onerror = reject;
              reader.readAsDataURL(blob);
            });
            artwork.push({
              src: b64,
              type: 'image/png',
            });
          }
          else {
            artwork.push({
              src: song.picUrl,
            });
          }
        }
        const metaData = new MediaMetadata({
          title: song.name,
          artist: joinSongArtists(song.artists),
          artwork,
        });
        navigator.mediaSession.metadata = metaData;
        if (playbackState) {
          navigator.mediaSession.playbackState = playbackState;
        }
      }
      catch (error) {
        console.warn('setMediaSession', error);
      }
    };
  }

  class AndroidSongHelper extends BaseHelper {
    constructor() {
      super();
    }

    androidPlugins: PluginListener[] = [];
    onMounted() {
      onMounted(async () => {
        tauriAddPluginListener('mediasession', 'play', async (_: any) => {
          if (useTTSStore().isReading)
            return;
          await this.onPlay();
        }).then((listener) => {
          this.androidPlugins.push(listener);
        });
        tauriAddPluginListener('mediasession', 'pause', async (_: any) => {
          if (useTTSStore().isReading)
            return;
          await this.onPause();
        }).then((listener) => {
          this.androidPlugins.push(listener);
        });

        tauriAddPluginListener(
          'mediasession',
          'seekto',
          async (payload: any) => {
            let newPosition = payload.value;
            if (newPosition !== null && newPosition !== undefined) {
              newPosition = Number(newPosition) / 1000;
              if (audioRef.value && audioDuration.value >= newPosition) {
                audioRef.value.currentTime = newPosition;
              }
            }
          },
        ).then((listener) => {
          this.androidPlugins.push(listener);
        });
        tauriAddPluginListener(
          'mediasession',
          'seekbackward',
          async (_: any) => {
            audioRef.value!.currentTime = Math.max(
              0,
              audioRef.value!.currentTime - 30,
            );
          },
        ).then((listener) => {
          this.androidPlugins.push(listener);
        });
        tauriAddPluginListener(
          'mediasession',
          'seekforward',
          async (_: any) => {
            audioRef.value!.currentTime = Math.min(
              audioRef.value!.duration,
              audioRef.value!.currentTime + 30,
            );
          },
        ).then((listener) => {
          this.androidPlugins.push(listener);
        });
        tauriAddPluginListener(
          'mediasession',
          'previoustrack',
          async (_: any) => {
            if (useTTSStore().isReading)
              return;
            await this.prevSong();
          },
        ).then((listener) => {
          this.androidPlugins.push(listener);
        });
        tauriAddPluginListener('mediasession', 'nexttrack', async (_: any) => {
          if (useTTSStore().isReading)
            return;
          await this.nextSong();
        }).then((listener) => {
          this.androidPlugins.push(listener);
        });
        tauriAddPluginListener('mediasession', 'stop', async (_: any) => {
          if (useTTSStore().isReading)
            return;
          await this.onPause();
        }).then((listener) => {
          this.androidPlugins.push(listener);
        });

        setTimeout(() => {
          if (playingSong.value) {
            androidMedia.setMetedata({
              title: playingSong.value.name || '未知歌曲',
              artist: joinSongArtists(playingSong.value.artists),
              album: playingSong.value.album?.name,
              cover: playingSong.value.picUrl,
            });
          }
        }, 1000);
        if (!audioRef.value)
          return;
        audioRef.value.addEventListener('play', () => {
          if (useTTSStore().isReading)
            return;
          androidMedia.setPlaybackState({
            state: 'playing',
          });
        });
        audioRef.value.addEventListener('pause', () => {
          if (useTTSStore().isReading)
            return;
          androidMedia.setPlaybackState({
            state: 'paused',
          });
        });
        audioRef.value.addEventListener('durationchange', () => {
          if (useTTSStore().isReading)
            return;
          androidMedia.setPositionState({
            duration: audioRef.value!.duration,
            position: audioRef.value!.currentTime,
          });
        });
        audioRef.value.addEventListener('timeupdate', () => {
          if (useTTSStore().isReading)
            return;
          if (
            Math.ceil(audioCurrent.value)
            !== Math.ceil(audioRef.value!.currentTime)
          ) {
            androidMedia.setPositionState({
              duration: audioRef.value!.duration,
              position: audioRef.value!.currentTime,
            });
          }
        });
      });
      super.onMounted();

      onUnmounted(() => {
        for (const plugin of this.androidPlugins) {
          plugin.unregister();
        }
        this.androidPlugins.length = 0;
      });
    }

    watch() {
      super.watch();
      watch(
        playMode,
        (__) => {
          // 通知栏更新
        },
        {
          immediate: true,
        },
      );
    }

    async setPlaylist(
      list: SongInfo[],
      firstSong: SongInfo,
      isAutoJump = false,
    ): Promise<void> {
      await androidMedia.setPlaybackState({
        state: 'paused',
      });
      await super.setPlaylist(list, firstSong, isAutoJump);
    }

    async onPlay() {
      if (playingSong.value) {
        await androidMedia.setMetedata({
          title: playingSong.value.name || '未知歌曲',
          artist: joinSongArtists(playingSong.value.artists),
          album: playingSong.value.album?.name,
        });
      }

      await super.onPlay();
      if (playingSong.value) {
        await androidMedia.setMetedata({
          title: playingSong.value.name || '未知歌曲',
          artist: joinSongArtists(playingSong.value.artists),
          album: playingSong.value.album?.name,
          cover: await songCacheStore.getCover(playingSong.value),
        });
      }
    }
  }

  let helper: BaseHelper;
  if (displayStore.isAndroid) {
    helper = new AndroidSongHelper();
  }
  else {
    helper = new WinSongHelper();
  }

  helper.onMounted();
  helper.watch();

  const songRecommendPlayist = async (
    source: SongSource,
    pageNo: number = 1,
    signal?: AbortSignal,
  ) => {
    const request = beginListRequest(source, 'playlist', signal);
    const res = await request.run(async () => {
      const sc = await extensionStore.getSourceClass(source.item) as SongExtension;
      if (request.current())
        return sc?.execGetRecommendPlaylists(pageNo);
    });
    if (!request.current())
      return;
    if (res) {
      source.playlist = res;
    }
    else {
      source.playlist = undefined;
    }
    triggerRef(songSources);
  };

  const songPlaylistDetail = async (
    source: SongSource,
    item: PlaylistInfo,
    pageNo: number = 1,
    options?: { silent?: boolean },
  ) => {
    const { silent } = options || {};
    let toast: any;
    if (!silent) {
      toast = showLoadingToast({
        message: '加载中',
        duration: 0,
        closeOnClick: true,
        closeOnClickOverlay: false,
      });
    }

    const sc = (await extensionStore.getSourceClass(
      source.item,
    )) as SongExtension;
    const res = await sc?.execGetPlaylistDetail(item, pageNo);
    toast?.close();
    if (res) {
      return res;
    }
    else {
      if (!silent)
        showFailToast(`${source.item.name} 获取内容失败`);
      return null;
    }
  };

  const songPlaylistPlayAll = async (item: PlaylistInfo) => {
    const source = getSongSource(item.sourceId);
    if (!source) {
      showFailToast(`获取内容失败`);
      return;
    }
    const songs: SongInfo[] = [];
    let pageNo = 1;
    while (true) {
      const sc = (await extensionStore.getSourceClass(
        source.item,
      )) as SongExtension;
      const res = await sc?.execGetPlaylistDetail(
        _.cloneDeep(item), // 不修改原对象
        pageNo,
      );

      if (res && res.list?.list) {
        songs.push(...res.list.list);
        pageNo += 1;
        const totalPage = res.totalPage || res.list.totalPage;
        if (!totalPage || pageNo > totalPage) {
          break;
        }
      }
      else {
        break;
      }
    }
    if (!songs.length) {
      showFailToast(`内容为空`);
    }
    else {
      await helper.setPlaylist(songs, songs[0]);
    }
  };

  const songRecommendSong = async (
    source: SongSource,
    pageNo: number = 1,
    signal?: AbortSignal,
  ) => {
    const request = beginListRequest(source, 'songList', signal);
    const res = await request.run(async () => {
      const sc = await extensionStore.getSourceClass(source.item) as SongExtension;
      if (request.current())
        return sc?.execGetRecommendSongs(pageNo);
    });
    if (!request.current())
      return;
    if (res) {
      source.songList = res;
    }
    else {
      source.songList = undefined;
    }
    triggerRef(songSources);
  };

  const songSearchSong = async (
    source: SongSource,
    keyword: string,
    pageNo: number = 1,
    signal?: AbortSignal,
  ) => {
    const request = beginListRequest(source, 'songList', signal);
    const res = await request.run(async () => {
      const sc = await extensionStore.getSourceClass(source.item) as SongExtension;
      if (request.current())
        return sc?.execSearchSongs(keyword, pageNo);
    });
    if (!request.current())
      return;
    const outcome = searchOutcome(res);
    source.songList = outcome === 'matches' ? res ?? undefined : undefined;
    triggerRef(songSources);
    return outcome;
  };

  const songSearchPlaylist = async (
    source: SongSource,
    keyword: string,
    pageNo: number = 1,
    signal?: AbortSignal,
  ) => {
    const request = beginListRequest(source, 'playlist', signal);
    const res = await request.run(async () => {
      const sc = await extensionStore.getSourceClass(source.item) as SongExtension;
      if (request.current())
        return sc?.execSearchPlaylists(keyword, pageNo);
    });
    if (!request.current())
      return;
    const outcome = searchOutcome(res);
    source.playlist = outcome === 'matches' ? res ?? undefined : undefined;
    triggerRef(songSources);
    return outcome;
  };

  const getPlaylistInfo = (
    source: SongSource,
    playlistId: string,
  ): PlaylistInfo | undefined => {
    return selectedMedia('playlist', source.item.id, playlistId) || source.playlist?.list.find(
      (item: PlaylistInfo) => item.id === playlistId,
    );
  };

  return {
    volumeVisible,
    playlist,
    playingPlaylist,
    playingSong,
    audioDuration,
    audioCurrent,
    audioVolume,
    isPlaying,
    preparingSong,
    playMode,
    playProgress,
    onPlay: helper.onPlay,
    onPause: helper.onPause,
    nextSong: helper.nextSong,
    prevSong: helper.prevSong,
    onSetVolume: helper.onSetVolume,
    setPlayingList: helper.setPlaylist,
    seek: helper.seek,
    songSources,
    songRecommendPlayist,
    songPlaylistDetail,
    songPlaylistPlayAll,
    songRecommendSong,
    songSearchSong,
    songSearchPlaylist,
    getPlaylistInfo,
    getSongSource,
    getSongPlayUrl: playback.getSongPlayUrl,
    playbackSource: playback.active,
    playbackChecks: playback.checks,
    playbackSources: playback.enabled,
    searchPlaybackSource: playback.searchSource,
    currentSongBlob: playback.currentBlob,
    downloadSongAudio: playback.downloadSongAudio,
    resolveDownloadSong: playback.downloadSong,
    switchPlaybackSource,
    getSongLyric,
  };
});
