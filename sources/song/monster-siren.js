class CustomSongExtension extends SongExtension {
  id = 'song-monster-siren';
  name = '塞壬唱片';
  version = '1.0.0';
  baseUrl = 'https://monster-siren.hypergryph.com/';

  async _api(path) {
    const res = await this.fetch(this.baseUrl + 'api/' + path);
    if (!res.ok) throw new Error('塞壬唱片 HTTP ' + res.status);
    const json = await res.json();
    if (json.code !== 0 || !json.data) throw new Error(json.msg || '曲库暂不可用');
    return json.data;
  }

  async _catalog() {
    if (this._cache && Date.now() - this._cache.time < 600000) return this._cache;
    const [tracks, albums] = await Promise.all([this._api('songs'), this._api('albums')]);
    const index = new Map(albums.map(a => [a.cid, a]));
    const songs = tracks.list.map(t => this._track(t, index.get(t.albumCid)));
    const counts = new Map();
    for (const t of tracks.list) counts.set(t.albumCid, (counts.get(t.albumCid) || 0) + 1);
    const lists = albums.map(a => ({
      id: a.cid, name: a.name, picUrl: a.coverUrl, songCount: counts.get(a.cid),
      creator: { name: a.artistes.join(' / ') },
    }));
    return this._cache = { time: Date.now(), songs, lists };
  }

  _track(t, album) {
    return {
      id: t.cid, name: t.name, artists: t.artists || t.artistes || [],
      album: album && { id: album.cid, name: album.name }, picUrl: album?.coverUrl || '',
    };
  }

  _search(rows, keyword, page) {
    const words = keyword.trim().toLowerCase().split(/\s+/);
    const hits = rows.filter(t => {
      const text = [t.name, t.album?.name, t.artists?.join(' '), t.creator?.name].join(' ').toLowerCase();
      return words.every(word => text.includes(word));
    });
    const list = hits.slice((page - 1) * 24, page * 24).map(t => ({ ...t }));
    return { list, page, totalPage: Math.ceil(hits.length / 24) };
  }

  async searchSongs(keyword, page = 1) {
    return this._search((await this._catalog()).songs, keyword, page);
  }

  async searchPlaylists(keyword, page = 1) {
    return this._search((await this._catalog()).lists, keyword, page);
  }

  async getRecommendSongs(page) { return this.searchSongs('', page); }
  async getRecommendPlaylists(page) { return this.searchPlaylists('', page); }

  async getPlaylistDetail(item, page = 1) {
    if (!/^\d+$/.test(item.id)) return null;
    const a = await this._api('album/' + item.id + '/detail');
    const list = page === 1 ? a.songs.map(t => this._track(t, a)) : [];
    return { ...item, name: a.name, desc: a.intro, picUrl: a.coverUrl, list: { list, page, totalPage: 1 } };
  }

  async getSongUrl(item) {
    if (!/^\d+$/.test(item.id)) return null;
    const t = await this._api('song/' + item.id);
    return t.sourceUrl || null;
  }

  async getLyric(item) {
    if (!/^\d+$/.test(item.id)) return null;
    const t = await this._api('song/' + item.id);
    if (!t.lyricUrl) return null;
    const res = await this.fetch(t.lyricUrl);
    return res.ok ? (await res.text()).trim() || null : null;
  }
}

return CustomSongExtension;
