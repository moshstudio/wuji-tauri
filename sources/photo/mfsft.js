class CustomPhotoExtension extends PhotoExtension {
  id = 'RWsWcTEIZ1Jsu1RAw3367';
  name = '私房图';
  version = '1.1.1';

  constructor() {
    super();
    this.baseUrl = 'http://www.mfsft.com/';
    this.listPath = 'gaoqing/tulie/18';
    this.headers = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Referer': this.baseUrl,
    };
    this._tagCache = null;
  }

  _mediaHeaders(pageUrl) {
    return {
      'Referer': pageUrl,
      'User-Agent': this.headers['User-Agent'],
      'Accept': 'image/webp,image/*,*/*;q=0.8',
    };
  }

  async _fetchPage(url, parse) {
    for (const noProxy of [false, true, false]) {
      try {
        const res = await this.fetch(url, { headers: this.headers, noProxy });
        if (!res.ok)
          continue;
        if (res.url && !/^(?:www\.)?mfsft\.com$/i.test(new URL(res.url).hostname))
          continue;
        const bytes = await res.arrayBuffer();
        // 站点声明 GB2312，直接用 WebView 解码，避免依赖宿主的 iconv 导出方式。
        const html = new TextDecoder('gbk').decode(bytes);
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const result = parse(doc);
        if (result)
          return result;
      }
      catch (error) {
        this.log('fetchPage', url, error);
      }
    }
    return null;
  }

  _abs(url, pageUrl = this.baseUrl) {
    const raw = String(url || '').trim();
    if (!raw || raw.startsWith('#'))
      return '';
    try {
      const parsed = new URL(raw, pageUrl);
      return /^https?:$/.test(parsed.protocol) ? parsed.href : '';
    }
    catch {
      return '';
    }
  }

  _text(value) {
    return String(value || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  _totalPage(doc) {
    const html = doc?.documentElement?.outerHTML || '';
    const matched = html.match(/e\s*=\s*parseInt\(\s*["'](\d+)["']/i);
    if (matched) {
      const n = Number(matched[1]);
      if (Number.isFinite(n) && n > 0)
        return n;
    }
    return (
      this.maxPageNoFromElements(
        doc.querySelectorAll('.pagelist a, .pagelist b, .pagelist font, .pagelist u'),
      ) || 1
    );
  }

  _listUrl(pageNo) {
    return this.urlJoin(this.baseUrl, `${this.listPath}_${pageNo}.html`);
  }

  _detailPageUrl(itemUrl, pageNo) {
    const url = new URL(itemUrl);
    url.pathname = url.pathname.replace(/(?:_\d+)?\.html$/i, pageNo > 1 ? `_${pageNo}.html` : '.html');
    url.hash = '';
    return url.href;
  }

  _image(img, pageUrl) {
    if (!img)
      return '';
    for (const attr of ['data-original', 'data-original-src', 'data-lazy-original-src', 'data-lazy-src', 'lazy-src', 'data-src', 'data-img', 'src']) {
      const url = this._abs(img.getAttribute(attr), pageUrl);
      if (!url || /\/(?:blank|loading|spacer|transparent)\.\w+(?:[?#]|$)/i.test(url))
        continue;
      if (/\/photo\/|\.(?:jpe?g|png|gif|webp|avif)(?:[?#]|$)/i.test(url))
        return url;
    }
    return '';
  }

  _parseList(doc, pageUrl) {
    const list = [];
    const seen = new Set();
    const coverHeaders = this._mediaHeaders(pageUrl);
    for (const li of doc.querySelectorAll('#list li, .img li')) {
      const a = li.querySelector('.title a[href*="/photo/"]') || li.querySelector('a[href*="/photo/"]');
      const url = this._abs(a?.getAttribute('href'), pageUrl);
      if (!url || !/\/gaoqing\/photo\//i.test(url) || seen.has(url))
        continue;
      const img = li.querySelector('img');
      const title = this._text(a.textContent) || this._text(
        a.getAttribute('xtitle') || a.getAttribute('title') || img?.getAttribute('alt'),
      );
      const cover = this._image(img, pageUrl);
      seen.add(url);
      list.push({ id: url, url, title, cover, coverHeaders });
    }
    return list;
  }

  _photosFromDoc(doc, pageUrl) {
    const photos = new Set();
    for (const sel of ['#picg img', '#imgc img', '.slide img']) {
      for (const img of doc.querySelectorAll(sel)) {
        const url = this._image(img, pageUrl);
        if (url)
          photos.add(url);
      }
      if (photos.size)
        break;
    }
    return [...photos];
  }

  async _loadTagIndex() {
    if (this._tagCache)
      return this._tagCache;
    const doc = await this._fetchPage(this.urlJoin(this.baseUrl, 'chis/'), doc =>
      doc.querySelector('a[href*="/chis/"]') ? doc : null);
    const map = new Map();
    if (!doc)
      return map;
    doc.querySelectorAll('a[href*="/chis/"]').forEach((a) => {
      const href = a.getAttribute('href') || '';
      const m = href.match(/\/chis\/([^/]+)\/(?:\d+\.html)?/i);
      if (!m)
        return;
      const slug = m[1];
      if (!slug || slug === 'index')
        return;
      const name = this._text(a.textContent);
      if (!name)
        return;
      if (!map.has(slug))
        map.set(slug, name);
    });
    if (map.size)
      this._tagCache = map;
    return map;
  }

  _findTagSlug(keyword, tagMap) {
    const key = this._text(keyword).toLowerCase();
    if (!key)
      return '';
    let exact = '';
    let starts = '';
    let includes = '';
    for (const [slug, name] of tagMap.entries()) {
      const n = name.toLowerCase();
      const s = slug.toLowerCase();
      if (n === key || s === key) {
        exact = slug;
        break;
      }
      if (!starts && (n.startsWith(key) || s.startsWith(key)))
        starts = slug;
      if (!includes && (n.includes(key) || s.includes(key)))
        includes = slug;
    }
    return exact || starts || includes;
  }

  async _list(url, pageNo) {
    return this._fetchPage(url, (doc) => {
      const list = this._parseList(doc, url);
      if (!list.length)
        return null;
      return {
        list,
        page: pageNo,
        pageSize: list.length,
        totalPage: this._totalPage(doc),
      };
    });
  }

  async getRecommendList(pageNo) {
    try {
      pageNo = Number(pageNo) || 1;
      return await this._list(this._listUrl(pageNo), pageNo);
    }
    catch (error) {
      this.log(error);
      return null;
    }
  }

  async search(keyword, pageNo) {
    try {
      pageNo = Number(pageNo) || 1;
      keyword = this._text(keyword);
      if (!keyword)
        return await this.getRecommendList(pageNo);

      const tagMap = await this._loadTagIndex();
      const slug = this._findTagSlug(keyword, tagMap);
      if (!slug)
        return { list: [], page: pageNo, totalPage: 1 };

      const url = this.urlJoin(this.baseUrl, `chis/${slug}/${pageNo}.html`);
      return await this._list(url, pageNo);
    }
    catch (error) {
      this.log(error);
      return null;
    }
  }

  async getPhotoDetail(item, pageNo) {
    try {
      pageNo = Number(pageNo) || 1;
      const baseUrl = this._abs(item?.url || item?.id);
      if (!baseUrl)
        return null;
      const url = this._detailPageUrl(baseUrl, pageNo);
      const result = await this._fetchPage(url, (doc) => {
        const photos = this._photosFromDoc(doc, url);
        return photos.length ? { doc, photos } : null;
      });
      if (!result)
        return null;
      const { doc, photos } = result;
      const title = this._text(doc.querySelector('h1, .h h1')?.textContent);
      if (title)
        item.title = title.replace(/\s*P\.\d+\s*$/i, '').trim() || item.title;
      if (!item.cover) {
        item.cover = photos[0];
        item.coverHeaders = this._mediaHeaders(url);
      }
      item.url = this._detailPageUrl(baseUrl, 1);

      return {
        item,
        photos,
        photosHeaders: this._mediaHeaders(url),
        page: pageNo,
        totalPage: this._totalPage(doc),
      };
    }
    catch (error) {
      this.log(error);
      return null;
    }
  }
}

return CustomPhotoExtension;
