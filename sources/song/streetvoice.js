class CustomSongExtension extends SongExtension {
  id = 'song-streetvoice-cn';
  name = '街声';
  version = '1.0.0';
  baseUrl = 'https://www.streetvoice.cn/';

  async _request(url, options = {}) {
    const res = await this.fetch(url, { headers: { Referer: this.baseUrl }, ...options });
    if (!res.ok) throw new Error('街声 HTTP ' + res.status);
    return res;
  }

  async _api(path, options) {
    return (await this._request(this.baseUrl + 'api/v5/' + path, options)).json();
  }

  _row(entry) {
    const t = entry.song || entry;
    const author = t.user?.profile?.nickname || t.user?.username;
    const item = { id: String(t.id), name: t.name.trim(), picUrl: t.image || '' };
    if (t.type === 'playlist') {
      return { ...item, songCount: t.public_songs_count, desc: t.description, creator: { name: author } };
    }
    return { ...item, artists: author ? [author] : [], duration: t.length };
  }

  async _page(path, page, size = 20, count) {
    const suffix = (path.includes('?') ? '&' : '?') + 'limit=' + size + '&offset=' + (page - 1) * size;
    const data = await this._api(path + suffix);
    const list = data.results.filter(entry => {
      const t = entry.song || entry;
      return t?.id && t.name && t.enable !== false && !t.is_blocked && t.public !== false;
    }).map(entry => this._row(entry));
    const total = data.count || Number(count);
    return { list, page, totalPage: total ? Math.ceil(total / size) : page + Number(!!data.next) };
  }

  async searchSongs(keyword, page = 1) {
    return this._page('search/?type=song&q=' + encodeURIComponent(keyword), page);
  }

  async searchPlaylists(keyword, page = 1) {
    return this._page('search/?type=playlist&q=' + encodeURIComponent(keyword), page);
  }

  async getRecommendSongs(page = 1) {
    return this._page('chart/realtime/all/', page);
  }

  async getRecommendPlaylists(page = 1) {
    const res = await this._request(this.baseUrl + 'music/playlist/section/feature/?page=' + page);
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const list = [];
    for (const img of doc.querySelectorAll('#playlist-list a[href*="/playlists/"] > img')) {
      const id = img.parentElement.getAttribute('href').match(/\/playlists\/(\d+)\//)?.[1];
      if (id) list.push({ id, name: img.alt, picUrl: img.getAttribute('data-src') || img.getAttribute('src') });
    }
    return { list, page, totalPage: page + Number(!!doc.querySelector('a.next')) };
  }

  async getPlaylistDetail(item, page = 1) {
    if (!/^\d+$/.test(item.id)) return null;
    const count = item.songCount ?? (await this._api('playlist/' + item.id + '/')).public_songs_count;
    const list = await this._page('playlist/' + item.id + '/songs/', page, 50, count);
    return { ...item, songCount: count, list };
  }

  async getLyric(item) {
    if (!/^\d+$/.test(item.id)) return null;
    const info = await this._api('song/' + item.id + '/');
    return info.lyrics?.trim() || null;
  }

  // 播放器接收单个音频文件。从公开的 MPEG-TS 分片中提取 MP3 音频帧。
  _audio(bytes) {
    const out = new Uint8Array(bytes.length);
    let pid = -1, size = 0;
    for (let i = 0; i + 188 <= bytes.length; i += 188) {
      if (bytes[i] !== 0x47) throw new Error('无效的 TS 分片');
      const flags = bytes[i + 3];
      if (!(flags & 0x10)) continue;
      const channel = ((bytes[i + 1] & 31) << 8) | bytes[i + 2];
      let p = i + 4;
      if (flags & 0x20) p += bytes[p] + 1;
      if (bytes[i + 1] & 0x40) {
        if (bytes[p] !== 0 || bytes[p + 1] !== 0 || bytes[p + 2] !== 1 ||
            (bytes[p + 3] & 0xe0) !== 0xc0) continue;
        pid = channel;
        p += 9 + bytes[p + 8];
      }
      if (channel !== pid || p >= i + 188) continue;
      out.set(bytes.subarray(p, i + 188), size);
      size += i + 188 - p;
    }
    if (!size) throw new Error('分片中没有音频');
    return out.subarray(0, size);
  }

  async getSongUrl(item) {
    if (!/^\d+$/.test(item.id)) return null;
    const signal = AbortSignal.timeout(9500);
    const { file } = await this._api('song/' + item.id + '/hls/file/', { method: 'POST', signal });
    if (!file || !file.startsWith('https://hls.streetvoice.cn/')) return null;
    const manifest = await (await this._request(file, { signal })).text();
    if (!manifest.includes('#EXT-X-ENDLIST') || manifest.includes('#EXT-X-KEY')) return null;
    const parts = manifest.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#'));
    if (!parts.length || parts.length > 360) return null;
    const limit = this.pLimit(5);
    const clips = await Promise.all(parts.map(part => limit(async () => {
      const url = new URL(part, file);
      if (url.origin !== 'https://hls.streetvoice.cn') throw new Error('未知音频地址');
      const res = await this._request(url.href, { signal });
      return this._audio(new Uint8Array(await res.arrayBuffer()));
    })));
    const url = URL.createObjectURL(new Blob(clips, { type: 'audio/mpeg' }));
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return url;
  }
}

return CustomSongExtension;
