import type {
  PlaylistInfo,
  SongInfo,
  SongShelf,
} from '@wuji-tauri/source-extension';

import { SongShelfType } from '@wuji-tauri/source-extension/enums';

import { recordLikes } from '@wuji-tauri/sync';
import _ from 'lodash';
import { nanoid } from 'nanoid';

import { defineStore } from 'pinia';
import { showToast } from 'vant';

import HeartSVG from '@/assets/heart-fill.svg';

import { SyncTypes } from '@/types/sync';
import { mediaKey, sameMedia, syncKey } from '@/utils/shelfIdentity';
import { useAccountData } from './accountData';
import { enqueueOp } from './cloudSyncOps';
import { createKVStore } from './utils';

export const useSongShelfStore = defineStore('songShelfStore', () => {
  const kvStorage = createKVStore('songShelfStore');
  const storage = kvStorage.storage;

  const songCreateShelf = useAccountData<SongShelf[]>(
    SyncTypes.SongShelf,
    'songShelf',
    [],
    storage,
    500,
  );
  const songPlaylistShelf = useAccountData<SongShelf[]>(
    SyncTypes.SongShelf,
    'songPlaylistShelf',
    [],
    storage,
    500,
  );
  const songLikeShelf = useAccountData<SongShelf>(
    SyncTypes.SongShelf,
    'songLikeShelf',
    {
      type: SongShelfType.like,
      playlist: {
        id: 'like',
        name: '我喜欢的音乐',
        picUrl: HeartSVG,
        sourceId: '',
        list: {
          list: [],
          page: 1,
          totalPage: 1,
        },
      },
      createTime: Date.now(),
    },
    storage,
    500,
  );
  const songInLikeShelf = (song: SongInfo) => {
    if (!song)
      return false;
    return (
      songLikeShelf.value?.playlist.list?.list.some(
        item => sameMedia(item, song),
      ) || false
    );
  };
  const playlistInShelf = (playlist?: PlaylistInfo) => {
    if (!playlist)
      return false;
    return songPlaylistShelf.value.some(
      item => sameMedia(item.playlist, playlist),
    );
  };

  const enqueueSongShelf = (shelf: SongShelf) => {
    const now = Date.now();
    Object.assign(shelf, { _modifiedAt: now });
    if (shelf.type === SongShelfType.like) {
      enqueueOp({
        type: SyncTypes.SongShelf,
        op: 'upsertSongLike',
        entityId: 'like',
        payload: { ..._.cloneDeep(shelf) },
        clientUpdatedAt: now,
      });
      return;
    }
    enqueueOp({
      type: SyncTypes.SongShelf,
      op: 'upsertSongPlaylist',
      entityId: syncKey(shelf, shelf.playlist),
      payload: {
        ..._.cloneDeep(shelf),
        _bucket: shelf.type === SongShelfType.playlist ? 'playlist' : 'create',
      },
      clientUpdatedAt: now,
    });
  };

  const createShelf = (name: string): SongShelf | null => {
    // 创建收藏
    if (songCreateShelf.value.some(item => item.playlist.name === name)) {
      showToast('收藏夹已存在');
      return null;
    }
    const createTime = Date.now();
    const newShelf = {
      type: SongShelfType.create,
      playlist: {
        id: nanoid(),
        name,
        picUrl: '',
        sourceId: 'create',
      },
      createTime,
    };
    songCreateShelf.value.push(newShelf);
    enqueueOp({
      type: SyncTypes.SongShelf,
      op: 'upsertSongPlaylist',
      entityId: newShelf.playlist.id,
      payload: { ..._.cloneDeep(newShelf), _bucket: 'create' },
      clientUpdatedAt: createTime,
    });
    return newShelf;
  };
  const addSongToShelf = (song: SongInfo, shelfId?: string): boolean => {
    let shelf: SongShelf | undefined;
    if (!shelfId || shelfId === songLikeShelf.value?.playlist.id) {
      shelf = songLikeShelf.value;
    }
    else {
      shelf = songCreateShelf.value.find(
        item => item.playlist.id === shelfId,
      );
    }
    if (!shelf) {
      showToast('收藏夹不存在');
      return false;
    }
    shelf.playlist.list ||= {
      list: [],
      page: 1,
      totalPage: 1,
    };
    if (shelf.playlist.list.list.find(item => sameMedia(item, song))) {
      showToast('已存在');
      return false;
    }
    else {
      shelf.playlist.list.list.push(song);
      if (shelf.type === SongShelfType.like)
        recordLikes(shelf, [song], true, Date.now());
      showToast(`已添加到${shelf.playlist.name}`);
      enqueueSongShelf(shelf);
      return true;
    }
  };
  const removeSongFromShelf = (song: SongInfo, shelfId?: string): boolean => {
    let shelf: SongShelf | undefined;
    if (!shelfId || shelfId === songLikeShelf.value?.playlist.id) {
      shelf = songLikeShelf.value;
    }
    else {
      shelf = songCreateShelf.value.find(
        item => item.playlist.id === shelfId,
      );
    }
    if (!shelf) {
      showToast('收藏夹不存在');
      return false;
    }
    const removed = _.remove(shelf.playlist.list?.list || [], item => sameMedia(item, song));
    if (!removed.length)
      return false;
    if (shelf.type === SongShelfType.like)
      recordLikes(shelf, removed, false, Date.now());
    showToast(`已从 ${shelf.playlist.name} 移除`);
    enqueueSongShelf(shelf);
    return true;
  };
  const importNeteasePlaylist = (playlist: PlaylistInfo): SongShelf | null => {
    const newShelf = createShelf(playlist.name);
    if (!newShelf)
      return null;

    newShelf.playlist.picUrl = playlist.picUrl;
    newShelf.playlist.picHeaders = playlist.picHeaders;
    newShelf.playlist.desc = playlist.desc;
    newShelf.playlist.list = playlist.list;
    showToast(`已导入歌单「${playlist.name}」`);
    enqueueSongShelf(newShelf);
    return newShelf;
  };

  const addPlaylistToShelf = (playlist: PlaylistInfo): boolean => {
    const find = songPlaylistShelf.value.find(
      item => sameMedia(item.playlist, playlist),
    );
    if (find) {
      showToast('已存在');
      return false;
    }
    const createTime = Date.now();
    const newShelf: SongShelf = {
      type: SongShelfType.playlist,
      _sourceScoped: true,
      playlist,
      createTime,
    };
    songPlaylistShelf.value.push(newShelf);
    enqueueOp({
      type: SyncTypes.SongShelf,
      op: 'upsertSongPlaylist',
      entityId: mediaKey(playlist),
      payload: { ..._.cloneDeep(newShelf), _bucket: 'playlist' },
      clientUpdatedAt: createTime,
    });
    return true;
  };
  function removeSongShelf(shelf: SongShelf) {
    const bucket = shelf.type === SongShelfType.create ? songCreateShelf : songPlaylistShelf;
    const index = bucket.value.findIndex(item => sameMedia(item.playlist, shelf.playlist));
    if (index < 0 || shelf.type === SongShelfType.like)
      return false;
    const [removed] = bucket.value.splice(index, 1);
    enqueueOp({
      type: SyncTypes.SongShelf,
      op: 'removeSongPlaylist',
      entityId: syncKey(removed, removed.playlist),
      clientUpdatedAt: Date.now(),
    });
    return true;
  }

  function renameShelf(shelf: SongShelf, name: string) {
    if (!name.trim() || !songCreateShelf.value.includes(shelf))
      return;
    if (songCreateShelf.value.some(other => other !== shelf && other.playlist.name === name.trim())) {
      showToast('歌单名已存在');
      return;
    }
    shelf.playlist.name = name.trim();
    enqueueSongShelf(shelf);
  }

  function changeSongs(shelf: SongShelf, songs: SongInfo[], add: boolean) {
    if (shelf !== songLikeShelf.value && !songCreateShelf.value.includes(shelf))
      return 0;
    const list = shelf.playlist.list ||= { list: [], page: 1, totalPage: 1 };
    const changed: SongInfo[] = [];
    if (add) {
      const seen = new Set(list.list.map(mediaKey));
      for (const song of songs) {
        const key = mediaKey(song);
        if (!seen.has(key)) {
          list.list.push(song);
          changed.push(song);
          seen.add(key);
        }
      }
    }
    else {
      const keys = new Set(songs.map(mediaKey));
      changed.push(..._.remove(list.list, song => keys.has(mediaKey(song))));
    }
    const count = changed.length;
    if (count && shelf.type === SongShelfType.like)
      recordLikes(shelf, changed, add, Date.now());
    if (count)
      enqueueSongShelf(shelf);
    return count;
  }

  const syncData = () => {
    return {
      songCreateShelf: songCreateShelf.value,
      songPlaylistShelf: songPlaylistShelf.value,
      songLikeShelf: songLikeShelf.value,
    };
  };
  const loadSyncData = async (data: {
    songCreateShelf: SongShelf[];
    songPlaylistShelf: SongShelf[];
    songLikeShelf: SongShelf;
  }) => {
    songCreateShelf.value = data.songCreateShelf;
    songPlaylistShelf.value = data.songPlaylistShelf;
    if (data.songLikeShelf?.playlist)
      songLikeShelf.value = data.songLikeShelf;
  };
  const clear = async () => {
    songCreateShelf.value = [];
    songPlaylistShelf.value = [];
    songLikeShelf.value = {
      type: SongShelfType.like,
      playlist: {
        id: 'like',
        name: '我喜欢的音乐',
        picUrl: HeartSVG,
        sourceId: '',
        list: {
          list: [],
          page: 1,
          totalPage: 1,
        },
      },
      createTime: Date.now(),
    };
  };
  return {
    storage,
    songCreateShelf,
    songPlaylistShelf,
    songLikeShelf,
    songInLikeShelf,
    playlistInShelf,
    createShelf,
    importNeteasePlaylist,
    addSongToShelf,
    removeSongFromShelf,
    addPlaylistToShelf,
    removeSongShelf,
    renameShelf,
    changeSongs,
    syncData,
    loadSyncData,
    clear,
  };
});
