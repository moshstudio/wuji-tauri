class CustomPhotoExtension extends PhotoExtension {
  id = 'RWsWcTEIZ1Jsu1RAw3367';
  name = '私房图';
  version = '1.1.0';

  constructor() {
    super();
    this.baseUrl = 'http://www.mfsft.com/';
    this.listPath = 'gaoqing/tulie/18';
    this.headers = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      Referer: 'http://www.mfsft.com/',
    };
    this.mediaHeaders = {
      Referer: 'http://www.mfsft.com/',
      'User-Agent': this.headers['User-Agent'],
    };
    this._tagCache = null;
  }

  async _fetchDom(url) {
    const inits = [
      { verify: false, headers: this.headers },
      { verify: false, noProxy: true, headers: this.headers },
    ];
    for (const init of inits) {
      try {
        const doc = await this.fetchDom(url, init, 'text/html', 'gbk');
        if (doc?.querySelector?.('body')) return doc;
      }
      catch (error) {
        this.log('fetchDom', url, error);
      }
    }
    return null;
  }

  _abs(url) {
    if (!url) return '';
    return this.urlJoin(this.baseUrl, String(url).trim());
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
      if (Number.isFinite(n) && n > 0) return n;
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
    const base = String(itemUrl || '').replace(/_\d+\.html$/i, '.html');
    if (!base) return '';
    if (pageNo <= 1) return base;
    return base.replace(/\.html$/i, `_${pageNo}.html`);
  }

  async _parseList(doc) {
    const selectors = [
      {
        element: '#list li:not([id])',
        cover: 'img',
        title: '.title a',
        url: '.title a',
      },
      {
        element: '#list li',
        cover: 'img',
        title: 'a[xtitle], .title a, a[href*="/photo/"]',
        url: 'a[href*="/photo/"]',
      },
      {
        element: '.img li, .img > li',
        cover: 'img',
        title: '.title a, a[title]',
        url: 'a[href*="/photo/"]',
      },
    ];
    for (const sel of selectors) {
      const list = await this.queryPhotoElements(doc, {
        ...sel,
        coverHeaders: this.mediaHeaders,
      });
      const filtered = (list || []).filter(
        (item) => item?.url && /\/gaoqing\/photo\//i.test(item.url),
      );
      if (filtered.length) return filtered;
    }
    return [];
  }

  _photosFromDoc(doc) {
    const roots = ['#picg img', '#imgc img', '.slide img', '#picg a img'];
    const urls = [];
    const seen = new Set();
    for (const sel of roots) {
      doc.querySelectorAll(sel).forEach((img) => {
        const raw =
          img.getAttribute('data-src')
          || img.getAttribute('data-original')
          || img.getAttribute('src')
          || '';
        const src = String(raw).trim();
        if (!src || src.startsWith('data:') || seen.has(src)) return;
        if (!/\.(?:jpe?g|png|gif|webp|avif)(?:$|\?)/i.test(src) && !/\/photo\//i.test(src)) {
          return;
        }
        seen.add(src);
        urls.push(src);
      });
      if (urls.length) break;
    }
    return urls;
  }

  async _loadTagIndex() {
    if (this._tagCache) return this._tagCache;
    const doc = await this._fetchDom(this.urlJoin(this.baseUrl, 'chis/'));
    const map = new Map();
    if (!doc) {
      this._tagCache = map;
      return map;
    }
    doc.querySelectorAll('a[href*="/chis/"]').forEach((a) => {
      const href = a.getAttribute('href') || '';
      const m = href.match(/\/chis\/([^/]+)\/(?:\d+\.html)?/i);
      if (!m) return;
      const slug = m[1];
      if (!slug || slug === 'index') return;
      const name = this._text(a.textContent);
      if (!name) return;
      if (!map.has(slug)) map.set(slug, name);
    });
    this._tagCache = map;
    return map;
  }

  _findTagSlug(keyword, tagMap) {
    const key = this._text(keyword).toLowerCase();
    if (!key) return '';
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
      if (!starts && (n.startsWith(key) || s.startsWith(key))) starts = slug;
      if (!includes && (n.includes(key) || s.includes(key))) includes = slug;
    }
    return exact || starts || includes;
  }

  async getRecommendList(pageNo) {
    try {
      pageNo = Number(pageNo) || 1;
      const doc = await this._fetchDom(this._listUrl(pageNo));
      if (!doc) return { list: [], page: pageNo, totalPage: pageNo };
      const list = await this._parseList(doc);
      return {
        list,
        page: pageNo,
        pageSize: list.length || 30,
        totalPage: this._totalPage(doc),
      };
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
      if (!keyword) return await this.getRecommendList(pageNo);

      const tagMap = await this._loadTagIndex();
      const slug = this._findTagSlug(keyword, tagMap);
      if (!slug) return { list: [], page: pageNo, totalPage: 1 };

      const url = this.urlJoin(this.baseUrl, `chis/${slug}/${pageNo}.html`);
      const doc = await this._fetchDom(url);
      if (!doc) return { list: [], page: pageNo, totalPage: 1 };
      const list = await this._parseList(doc);
      return {
        list,
        page: pageNo,
        pageSize: list.length || 30,
        totalPage: this._totalPage(doc),
      };
    }
    catch (error) {
      this.log(error);
      return null;
    }
  }

  async getPhotoDetail(item, pageNo) {
    try {
      pageNo = Number(pageNo) || 1;
      const baseUrl = item?.url || item?.id;
      if (!baseUrl) return null;
      const url = this._detailPageUrl(baseUrl, pageNo);
      const doc = await this._fetchDom(url);
      if (!doc) return null;

      const photos = this._photosFromDoc(doc);
      const title = this._text(doc.querySelector('h1, .h h1')?.textContent);
      if (title) item.title = title.replace(/\s*P\.\d+\s*$/i, '').trim() || item.title;
      if (!item.cover && photos[0]) item.cover = photos[0];
      item.url = String(baseUrl).replace(/_\d+\.html$/i, '.html');

      return {
        item,
        photos,
        photosHeaders: this.mediaHeaders,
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
