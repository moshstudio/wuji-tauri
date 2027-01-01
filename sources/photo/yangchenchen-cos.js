class YangchenchenCosExtension extends PhotoExtension {
  id = 'yangchenchen_cos';
  name = 'YCCCOS';
  version = '1.0.0';

  constructor() {
    super();
    this.baseUrl = 'https://www.yangchenchen.net/';
    this.catId = '2';
    this.headers = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Referer': 'https://www.yangchenchen.net/',
    };
  }

  async _fetchDom(url) {
    const inits = [
      { verify: false, headers: this.headers },
      { verify: false, noProxy: true, headers: this.headers },
    ];
    for (const init of inits) {
      try {
        const doc = await this.fetchDom(url, init);
        if (doc?.querySelector?.('body'))
          return doc;
      }
      catch (error) {
        this.log('fetchDom', url, error);
      }
    }
    return null;
  }

  async _fetchJson(url) {
    const headers = { ...this.headers, Accept: 'application/json' };
    const inits = [
      { verify: false, headers },
      { verify: false, noProxy: true, headers },
    ];
    for (const init of inits) {
      try {
        const res = await this.fetch(url, init);
        if (res && res.status > 0 && res.status < 400)
          return res;
      }
      catch (error) {
        this.log('fetchJson', url, error);
      }
    }
    return null;
  }

  _readCatId(doc) {
    const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href') || '';
    if (!/\/cos\/?$/i.test(canonical))
      return;
    const id = doc.querySelector('[data-cat-id]')?.getAttribute('data-cat-id');
    if (id && /^\d+$/.test(id) && id !== '0')
      this.catId = id;
  }

  _text(value) {
    return String(value || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&#0*39;|&apos;/gi, '\'')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&hellip;|&#8230;/gi, '…')
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
      .replace(/\s+/g, ' ')
      .trim();
  }

  _absImage(raw) {
    if (!raw)
      return '';
    let url = String(raw).trim().replace(/&amp;/g, '&');
    if (!url || url.startsWith('data:') || url.startsWith('#'))
      return '';
    if (url.startsWith('//'))
      url = `https:${url}`;
    try {
      url = new URL(url, this.baseUrl).href;
    }
    catch {
      return '';
    }
    if (/thumb-ing\.gif|\/wp-content\/(?:themes|plugins)\/|avatar\.png|ceotheme_no\.jpg/i.test(url)) {
      return '';
    }
    return url;
  }

  _looksImage(url) {
    return /redirect\.php\?url=/i.test(url)
      || /imgdb\.cn\/item\//i.test(url)
      || /\.(?:jpe?g|png|gif|webp|avif|bmp)(?:$|\?)/i.test(url);
  }

  _imageFrom(img) {
    if (!img)
      return '';
    for (const name of ['data-src', 'data-original', 'data-lazy-src', 'data-original-src', 'src']) {
      const abs = this._absImage(img.getAttribute(name));
      if (abs)
        return abs;
    }
    return '';
  }

  _isPostUrl(url) {
    try {
      const parsed = new URL(url, this.baseUrl);
      const host = parsed.hostname.replace(/^www\./, '');
      if (host !== 'yangchenchen.net')
        return false;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length !== 1)
        return false;
      return !['cos', 'weimiquan', 'search', 'vip', 'svip', 'author', 'tag', 'page', 'wp-json', 'wp-admin', 'wp-content'].includes(parts[0].toLowerCase());
    }
    catch {
      return false;
    }
  }

  _slug(url) {
    try {
      const parts = new URL(url, this.baseUrl).pathname.split('/').filter(Boolean);
      return parts.length === 1 ? parts[0] : '';
    }
    catch {
      return '';
    }
  }

  _currentPage(doc) {
    const n = Number(this._text(doc.querySelector('.page-numbers.current')?.textContent));
    return Number.isFinite(n) && n > 0 ? n : 1;
  }

  _totalPage(doc) {
    return this.maxPageNoFromElements(doc.querySelectorAll('.fenye .page-numbers'))
      || this.maxPageNoFromElements(doc.querySelectorAll('.page-numbers'))
      || 1;
  }

  _view(node) {
    const digits = String(node.querySelector('.ceoicon-eye-line')?.parentElement?.textContent || '').replace(/\D/g, '');
    return digits ? Number(digits) : undefined;
  }

  _itemsFromNodes(nodes, onlyCos) {
    const list = [];
    const seen = new Set();
    for (const node of nodes) {
      if (onlyCos) {
        const catHref = node.querySelector('.ceo_freepath_zhujiang a')?.getAttribute('href') || '';
        if (catHref && !/\/cos\/?$/i.test(catHref))
          continue;
      }
      const href = (node.querySelector('a.cover') || node.querySelector('a.title'))?.getAttribute('href') || '';
      const url = this.urlJoin(this.baseUrl, href.trim());
      if (!this._isPostUrl(url) || seen.has(url))
        continue;
      const titleEl = node.querySelector('a.title') || node.querySelector('a.cover');
      const title = this._text(titleEl?.getAttribute('title') || titleEl?.textContent);
      if (!title)
        continue;
      seen.add(url);
      list.push({
        id: url,
        title,
        cover: this._imageFrom(node.querySelector('.ceo_app_img img, a.cover img')),
        author: this._text(node.querySelector('a[rel="author"]')?.textContent) || undefined,
        datetime: node.querySelector('[ceo-tooltip]')?.getAttribute('ceo-tooltip') || undefined,
        view: this._view(node),
        url,
        sourceId: '',
      });
    }
    return list;
  }

  _itemsFromDoc(doc, onlyCos = true) {
    const groups = [
      doc.querySelectorAll('.ajaxMain .ajaxItem'),
      doc.querySelectorAll('.card-item'),
    ];
    for (const nodes of groups) {
      const list = this._itemsFromNodes(nodes, onlyCos);
      if (list.length)
        return list;
    }
    return [];
  }

  _photosFromDoc(doc) {
    const root = doc.querySelector('#contentstart, article.single-content, .single-content');
    if (!root)
      return [];
    const urls = [];
    const seen = new Set();
    const push = (raw) => {
      const abs = this._absImage(raw);
      if (!abs || seen.has(abs) || !this._looksImage(abs))
        return;
      seen.add(abs);
      urls.push(abs);
    };
    root.querySelectorAll('a[data-fancybox]').forEach((anchor) => {
      const href = anchor.getAttribute('href') || '';
      if (this._looksImage(href))
        push(href);
      else push(this._imageFrom(anchor.querySelector('img')));
    });
    if (!urls.length) {
      root.querySelectorAll('img').forEach(img => push(this._imageFrom(img)));
    }
    return urls;
  }

  _photosFromHtml(html) {
    if (!html)
      return [];
    const urls = [];
    const seen = new Set();
    const push = (raw) => {
      const abs = this._absImage(raw);
      if (!abs || seen.has(abs) || !this._looksImage(abs))
        return;
      seen.add(abs);
      urls.push(abs);
    };
    const anchors = html.match(/<a\b[^>]+data-fancybox=["']images["'][^>]*>/gi) || [];
    for (const tag of anchors) {
      const href = tag.match(/href=["']([^"']+)["']/i);
      if (href)
        push(href[1]);
    }
    if (!urls.length) {
      const images = html.match(/<img\b[^>]*>/gi) || [];
      for (const tag of images) {
        const src = tag.match(/(?:data-src|data-original|data-lazy-src|src)=["']([^"']+)["']/i);
        if (src)
          push(src[1]);
      }
    }
    return urls;
  }

  _itemFromPost(post) {
    const url = post?.link || '';
    if (!this._isPostUrl(url))
      return null;
    const title = this._text(post.title?.rendered || post.title);
    if (!title)
      return null;
    const desc = this._text(post.excerpt?.rendered).replace(/…+$/g, '').trim();
    return {
      id: url,
      title,
      desc: desc || undefined,
      cover: this._photosFromHtml(post.content?.rendered || '')[0] || '',
      author: '杨晨晨',
      datetime: String(post.date || '').slice(0, 10) || undefined,
      url,
      sourceId: '',
    };
  }

  _itemFromSingle(doc) {
    if (!doc.querySelector('#contentstart, article.single-content'))
      return null;
    const inCos = doc.querySelector('.single-head a[href*="/cos/"], .ceo-single-right a[href*="/cos/"]');
    if (!inCos)
      return null;
    const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href') || '';
    const url = this.urlJoin(this.baseUrl, canonical);
    if (!this._isPostUrl(url))
      return null;
    const title = this._text(doc.querySelector('h1')?.textContent);
    if (!title)
      return null;
    const dateText = doc.querySelector('.ceoicon-calendar-todo-line')?.parentElement?.textContent || '';
    return {
      id: url,
      title,
      cover: this._photosFromDoc(doc)[0] || '',
      author: this._text(doc.querySelector('a[rel="author"]')?.textContent) || undefined,
      datetime: (dateText.match(/\d{4}-\d{2}-\d{2}/) || [])[0],
      view: this._view(doc),
      url,
      sourceId: '',
    };
  }

  _nextContentPage(doc, current) {
    const box = doc.querySelector('.page-links');
    if (!box)
      return '';
    const link = Array.from(box.querySelectorAll('a')).find(a => /下一页|next/i.test(a.textContent || ''));
    const href = link?.getAttribute('href');
    if (!href)
      return '';
    const next = this.urlJoin(current, href);
    return next && next !== current ? next : '';
  }

  async _listFromApi(pageNo, keyword) {
    const params = new URLSearchParams({
      categories: String(this.catId || 2),
      page: String(pageNo || 1),
      per_page: '10',
      _fields: 'id,date,link,title,excerpt,content',
    });
    if (keyword)
      params.set('search', keyword);
    const res = await this._fetchJson(`${this.baseUrl}wp-json/wp/v2/posts?${params}`);
    if (!res)
      return null;
    const posts = await res.json();
    if (!Array.isArray(posts))
      return null;
    const totalPage = Number(res.headers.get('X-WP-TotalPages')) || 1;
    return {
      list: posts.map(post => this._itemFromPost(post)).filter(Boolean),
      page: pageNo,
      pageSize: 10,
      totalPage,
    };
  }

  async getRecommendList(pageNo) {
    try {
      pageNo = Number(pageNo) || 1;
      const urls = pageNo <= 1
        ? [`${this.baseUrl}cos/`]
        : [`${this.baseUrl}cos/page/${pageNo}/`, `${this.baseUrl}cos/?paged=${pageNo}`];
      for (const url of urls) {
        const doc = await this._fetchDom(url);
        if (!doc)
          continue;
        this._readCatId(doc);
        if (pageNo > 1 && this._currentPage(doc) !== pageNo)
          continue;
        const list = this._itemsFromDoc(doc, true);
        if (!list.length)
          continue;
        return {
          list,
          page: pageNo,
          pageSize: 10,
          totalPage: this._totalPage(doc),
        };
      }
      const api = await this._listFromApi(pageNo);
      if (api)
        return api;
      return { list: [], page: pageNo, totalPage: pageNo };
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
      const api = await this._listFromApi(pageNo, keyword);
      if (api)
        return api;
      const encoded = encodeURIComponent(keyword);
      const url = pageNo <= 1
        ? `${this.baseUrl}search/${encoded}/`
        : `${this.baseUrl}search/${encoded}/?paged=${pageNo}`;
      const doc = await this._fetchDom(url);
      if (!doc)
        return { list: [], page: pageNo, totalPage: 1 };
      if (!(pageNo > 1 && this._currentPage(doc) !== pageNo)) {
        const list = this._itemsFromDoc(doc, true);
        if (list.length) {
          return { list, page: pageNo, pageSize: 10, totalPage: this._totalPage(doc) };
        }
      }
      const single = this._itemFromSingle(doc);
      if (single)
        return { list: [single], page: 1, pageSize: 1, totalPage: 1 };
      return { list: [], page: pageNo, totalPage: 1 };
    }
    catch (error) {
      this.log(error);
      return null;
    }
  }

  async getPhotoDetail(item, pageNo) {
    try {
      const pageUrl = item?.url || item?.id;
      if (!pageUrl)
        return null;
      const photos = [];
      const seen = new Set();
      const seenPage = new Set();
      let url = pageUrl;
      let doc = null;
      for (let i = 0; i < 20 && url && !seenPage.has(url); i += 1) {
        seenPage.add(url);
        doc = await this._fetchDom(url);
        if (!doc)
          break;
        for (const photo of this._photosFromDoc(doc)) {
          if (seen.has(photo))
            continue;
          seen.add(photo);
          photos.push(photo);
        }
        const next = this._nextContentPage(doc, url);
        if (!next)
          break;
        url = next;
      }
      if (!photos.length) {
        const slug = this._slug(pageUrl);
        if (slug) {
          const res = await this._fetchJson(
            `${this.baseUrl}wp-json/wp/v2/posts?slug=${encodeURIComponent(slug)}&_fields=content`,
          );
          const posts = res ? await res.json() : [];
          for (const photo of this._photosFromHtml(posts?.[0]?.content?.rendered || '')) {
            if (seen.has(photo))
              continue;
            seen.add(photo);
            photos.push(photo);
          }
        }
      }
      if (!doc && !photos.length)
        return null;
      const title = this._text(doc?.querySelector('h1')?.textContent);
      if (title)
        item.title = title;
      if (!item.cover && photos[0])
        item.cover = photos[0];
      return {
        item,
        photos,
        page: Number(pageNo) || 1,
        totalPage: 1,
      };
    }
    catch (error) {
      this.log(error);
      return null;
    }
  }
}

return YangchenchenCosExtension;
