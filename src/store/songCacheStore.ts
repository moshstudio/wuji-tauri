import type { ArtistInfo, SongInfo } from '@wuji-tauri/source-extension';
import * as fsApi from '@tauri-apps/plugin-fs';
import { fetch } from '@wuji-tauri/fetch';
import _ from 'lodash';
import { nanoid } from 'nanoid';
import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { sanitizePathName } from '@/utils';
import { useDisplayStore } from './displayStore';

export const useSongCacheStore = defineStore('songCacheStore', () => {
  const displayStore = useDisplayStore();
  const baseDir = fsApi.BaseDirectory.AppCache;
  const dirName = 'song_cache';
  const baseFile = 'songs.json';
  const songs = ref<
    {
      song_id: string;
      song_name: string;
      source_id: string;
      update_time: number;
      cache_song_id: string;
      verified?: boolean;
    }[]
  >([]);
  let inited = false;

  const songIdToCoverId = (songId: string) => {
    return `${songId}.png`;
  };

  const ensureBase = async () => {
    if (!(await fsApi.exists(dirName, { baseDir }))) {
      await fsApi.mkdir(dirName, {
        baseDir,
        recursive: true,
      });
    }
    if (
      !(await fsApi.exists(`${dirName}/${baseFile}`, {
        baseDir,
      }))
    ) {
      await fsApi.writeFile(
        `${dirName}/${baseFile}`,
        new TextEncoder().encode('[]'),
        {
          baseDir,
        },
      );
      songs.value = [];
    }
    else {
      songs.value = JSON.parse(
        new TextDecoder().decode(
          await fsApi.readFile(`${dirName}/${baseFile}`, {
            baseDir,
          }),
        ),
      );
    }
    inited = true;
    if (songs.value.length > 200) {
      const minUpdateTimeSongs = [...songs.value]
        .sort((a, b) => a.update_time - b.update_time)
        .slice(0, 20);
      songs.value = songs.value.filter(
        song => !minUpdateTimeSongs.includes(song),
      );
      for (const song of minUpdateTimeSongs) {
        if (
          await fsApi.exists(`${dirName}/${song.cache_song_id}`, {
            baseDir,
          })
        ) {
          try {
            await fsApi.remove(`${dirName}/${song.cache_song_id}`, {
              baseDir,
              recursive: true,
            });
          }
          catch (error) {
            console.warn('删除歌曲缓存失败:', JSON.stringify(song));
          }
        }
        const cover_id = songIdToCoverId(song.cache_song_id);
        if (
          await fsApi.exists(`${dirName}/${cover_id}`, {
            baseDir,
          })
        ) {
          try {
            await fsApi.remove(`${dirName}/${cover_id}`, {
              baseDir,
              recursive: true,
            });
          }
          catch (error) {
            console.warn('删除封面缓存失败:', JSON.stringify(song));
          }
        }
      }
    }
  };

  const removeCover = async (song: SongInfo) => {
    if (!inited) {
      await ensureBase();
    }
    const find = songs.value.find(
      s => s.song_id === song.id && s.source_id === song.sourceId,
    );
    if (find) {
      const cover_id = songIdToCoverId(find.cache_song_id);
      if (
        await fsApi.exists(`${dirName}/${cover_id}`, {
          baseDir,
        })
      ) {
        try {
          await fsApi.remove(`${dirName}/${cover_id}`, {
            baseDir,
            recursive: true,
          });
        }
        catch (error) {
          console.warn('removeCover:', error);
        }
      }
    }
  };

  const removeSong = async (song: SongInfo) => {
    if (!inited)
      await ensureBase();
    const entry = songs.value.find(s => s.song_id === song.id && s.source_id === song.sourceId);
    if (!entry)
      return;
    songs.value = songs.value.filter(s => s !== entry);
    if (!songs.value.some(s => s.cache_song_id === entry.cache_song_id))
      await discardFiles(entry.cache_song_id);
  };

  const saveCover = async (song: SongInfo, cache_song_id: string) => {
    if (!inited) {
      await ensureBase();
    }
    const cover_id = songIdToCoverId(cache_song_id);
    if (await fsApi.exists(`${dirName}/${cover_id}`, { baseDir })) {
      if ((await fsApi.stat(`${dirName}/${cover_id}`, { baseDir })).size > 0) {
        return;
      }
    }
    if (song.picUrl) {
      try {
        const response = await fetch(song.picUrl, { headers: song.picHeaders });
        const blob = await response.blob();
        if (blob.size === 0)
          return;
        const unit: Uint8Array = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            if (reader.result instanceof ArrayBuffer) {
              const arrayBuffer = reader.result;
              const uint8Array = new Uint8Array(arrayBuffer);
              resolve(uint8Array);
            }
            else {
              reject(new Error('Failed to read blob as ArrayBuffer'));
            }
          };
          reader.onerror = () => {
            reject(reader.error);
          };
          reader.readAsArrayBuffer(blob);
        });
        await fsApi.writeFile(`${dirName}/${cover_id}`, unit, {
          baseDir,
        });
      }
      catch (error) {
        console.warn('saveCover:', error);
      }
    }
  };

  const genCacheSongId = (song: SongInfo) => {
    let a = '';
    if (song.artists) {
      if (Array.isArray(song.artists)) {
        if (typeof song.artists[0] === 'string') {
          a = `${song.artists.join(',')}`;
        }
        else {
          a = `${song.artists
            .map(artist => (artist as ArtistInfo).name)
            .join(',')}`;
        }
      }
    }
    return `${`${sanitizePathName(song.name || '')}-${a}-${sanitizePathName(
      song.sourceId,
    )}`}.mp3`;
  };

  watch(
    songs,
    _.debounce(async (newValue) => {
      if (!inited)
        return;
      await fsApi.writeFile(
        `${dirName}/${baseFile}`,
        new TextEncoder().encode(JSON.stringify(newValue)),
        {
          baseDir,
        },
      );
    }, 500),
    {
      deep: true,
    },
  );

  // 只在播放器验证并成功播放后写入音频，缓存始终归属实际音源。
  const saveVerifiedSong = async (song: SongInfo, blob: Blob) => {
    if (!inited)
      await ensureBase();
    if (!blob.size)
      return;
    const name = `${nanoid()}.mp3`;
    await fsApi.writeFile(`${dirName}/${name}`, new Uint8Array(await blob.arrayBuffer()), { baseDir });
    const previous = songs.value.find(s => s.song_id === song.id && s.source_id === song.sourceId);
    songs.value = songs.value.filter(s => s !== previous);
    songs.value.unshift({
      song_id: song.id,
      song_name: song.name || '',
      source_id: song.sourceId,
      update_time: Date.now(),
      cache_song_id: name,
      verified: true,
    });
    if (previous && !songs.value.some(s => s.cache_song_id === previous.cache_song_id))
      await discardFiles(previous.cache_song_id);
    await saveCover(song, name);
  };

  async function discardFiles(name: string) {
    if (/[\\/]/.test(name))
      return;
    for (const id of [name, songIdToCoverId(name)])
      await fsApi.remove(`${dirName}/${id}`, { baseDir }).catch(() => {});
  }

  function ownCache(song: SongInfo) {
    const entry = songs.value.find(s => s.song_id === song.id && s.source_id === song.sourceId);
    // 旧版换源会把其他源的缓存文件挂在原曲名下，不能把它当成原源音频。
    if (entry && (entry.verified || entry.cache_song_id === genCacheSongId(song)))
      return entry;
  }

  const getCachedSongFile = async (song: SongInfo): Promise<string | undefined> => {
    if (!inited)
      await ensureBase();
    const name = ownCache(song)?.cache_song_id;
    if (!name || /[\\/]/.test(name))
      return;
    const file = await fsApi.stat(`${dirName}/${name}`, { baseDir }).catch(() => null);
    return file?.isFile && file.size > 0 ? name : undefined;
  };

  const getSongBuffer = async (
    song: SongInfo,
  ): Promise<Uint8Array | undefined> => {
    if (!inited) {
      await ensureBase();
    }
    const find = ownCache(song);
    if (
      find && !/[\\/]/.test(find.cache_song_id)
      && (await fsApi.exists(`${dirName}/${find.cache_song_id}`, {
        baseDir,
      }))
    ) {
      try {
        const buffer = await fsApi.readFile(
          `${dirName}/${find.cache_song_id}`,
          {
            baseDir,
          },
        );
        if (buffer.byteLength === 0) {
          await removeSong(song);
          return undefined;
        }
        return buffer;
      }
      catch (error) {
        console.warn('getSongBuffer:', error);
      }
    }
  };

  const getSong = async (song: SongInfo): Promise<string | undefined> => {
    const buffer = await getSongBuffer(song);
    if (buffer) {
      return URL.createObjectURL(
        new Blob([new Uint8Array(buffer)], { type: 'audio/mpeg' }),
      );
    }
  };

  const getCover = async (song: SongInfo): Promise<string | undefined> => {
    if (!inited) {
      await ensureBase();
    }
    const find = songs.value.find(
      s => s.song_id === song.id && s.source_id === song.sourceId,
    );
    if (find) {
      const cover_id = songIdToCoverId(find.cache_song_id);
      if (
        await fsApi.exists(`${dirName}/${cover_id}`, {
          baseDir,
        })
      ) {
        try {
          if (displayStore.isAndroid) {
            return `file://${dirName}/${cover_id}`;
          }
          const buffer = await fsApi.readFile(`${dirName}/${cover_id}`, {
            baseDir,
          });
          if (buffer.byteLength === 0) {
            await removeCover(song);
            return undefined;
          }
          return URL.createObjectURL(
            new Blob([new Uint8Array(buffer)], { type: 'image/png' }),
          );
        }
        catch (error) {
          console.warn('getCover:', error);
        }
      }
    }
  };

  const clear = async () => {
    if (await fsApi.exists(dirName, { baseDir }))
      await fsApi.remove(dirName, { baseDir, recursive: true });
    inited = false;
    songs.value = [];
  };

  return {
    songs,
    saveVerifiedSong,
    saveCover,
    getSong,
    getCover,
    removeSong,
    removeCover,
    clear,
    getSongBuffer,
    getCachedSongFile,
  };
});
