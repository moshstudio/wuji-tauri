class CustomSongExtension extends SongExtension {
  id = 'song-dj97';
  name = '水晶DJ';
  version = '1.0.0';
  baseUrl = 'https://www.dj97.com/';
  headers = { Referer: this.baseUrl };

  async _text(path) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await this.fetch(this.baseUrl + path, { headers: this.headers, signal: AbortSignal.timeout(4500) });
        if (!res.ok) throw new Error('水晶DJ HTTP ' + res.status);
        return await res.text();
      } catch (err) {
        if (attempt) throw err;
      }
    }
  }

  _title(text) {
    return text.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
  }

  async _songs(path, page, picUrl = '') {
    const html = await this._text(path);
    const list = [];
    for (const [, id, title] of html.matchAll(/<a [^>]*id="J_DN(\d+)"[^>]*>([^<]+)<\/a>/g)) {
      const parts = this._title(title).split(' - ');
      const artists = parts.length > 1 && parts[1] ? [parts.shift()] : [];
      list.push({ id, name: parts.join(' - '), artists, picUrl });
    }
    const pages = [...html.matchAll(/<ul class="pagination">([\s\S]*?)<\/ul>/g)]
      .flatMap(m => [...m[1].matchAll(/>(?:\.\.\.)?(\d+)<\/a>/g)].map(p => Number(p[1])));
    return { list, page, totalPage: Math.max(page, ...pages) };
  }

  async getRecommendSongs(page = 1) {
    return this._songs('paihangbang/jinri/' + (page > 1 ? page + '.htm' : ''), page);
  }

  async searchSongs(keyword, page = 1) {
    const result = await this._songs('so/?t=d&k=' + encodeURIComponent(keyword) + '&page=' + page, page);
    const key = keyword.trim().toLowerCase();
    const rank = ({ name }) => {
      const text = name.toLowerCase();
      if (text === key) return 0;
      if (text.startsWith(key)) return 1;
      return /串烧|大碟|专辑|连版/.test(text) ? 3 : 2;
    };
    result.list.sort((a, b) => rank(a) - rank(b));
    return result;
  }

  async getRecommendPlaylists(page = 1) {
    const html = await this._text('');
    const entries = new Map();
    for (const [, id, picUrl, name] of html.matchAll(/href="\/(top\/[\w-]+)\/?"[^>]*><img src="(https:[^"]+)" alt="([^"]+)"/g)) {
      entries.set(id, { id, name: this._title(name), picUrl });
    }
    const rows = [...entries.values()];
    return { list: rows.slice((page - 1) * 20, page * 20), page, totalPage: Math.ceil(rows.length / 20) };
  }

  async searchPlaylists(keyword, page = 1) {
    if (!this._tags || Date.now() - this._updated > 3600000) {
      const html = await this._text('zhuanti/');
      this._tags = [...html.matchAll(/href="\/(zhuanti\/[\w-]+)\/"[^>]*target="tag">([^<]+)<\/a>/g)]
        .map(([, id, name]) => ({ id, name: this._title(name), picUrl: '' }));
      this._updated = Date.now();
    }
    const key = keyword.trim().toLowerCase();
    const hits = this._tags.filter(t => t.name.toLowerCase().includes(key));
    const list = hits.slice((page - 1) * 20, page * 20).map(t => ({ ...t }));
    return { list, page, totalPage: Math.ceil(hits.length / 20) };
  }

  async getPlaylistDetail(item, page = 1) {
    if (!/^(top|zhuanti)\/[\w-]+$/.test(item.id)) return null;
    const path = item.id + '/' + (page > 1 ? page + '.htm' : '');
    return { ...item, list: await this._songs(path, page, item.picUrl) };
  }

  async getSongUrl(item) {
    if (!/^\d+$/.test(item.id)) return null;
    const html = await this._text('m/' + item.id + '/');
    const file = html.match(/var curr\s*=\s*\{[^\n]*?\bfile:\s*'([^']+)'/)?.[1];
    if (!file || file.includes('..')) return null;
    const path = file.split('/').map(encodeURIComponent).join('/');
    return {
      '128k': 'https://m.oscaches.com/mp4/djmusic/' + path + '.mp4',
      headers: { ...this.headers, Range: 'bytes=0-' },
    };
  }

  async getLyric() { return null; }
}

return CustomSongExtension;
