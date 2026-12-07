import type {
  VideoEpisode,
  VideoItem,
  VideoList,
  VideoResource,
  VideosList,
  VideoUrlMap,
} from './index';
import { VideoExtension } from './index';

/**
 * CMS 源 API 响应类型定义（苹果CMS V10 标准接口）
 */
interface CmsVodListItem {
  vod_id: number;
  vod_name: string;
  type_id: number;
  type_name: string;
  vod_en: string;
  vod_time: string;
  vod_remarks: string;
  vod_play_from: string;
}

interface CmsVodDetailItem extends CmsVodListItem {
  vod_pic: string;
  vod_pic_thumb?: string;
  vod_actor: string;
  vod_director: string;
  vod_writer?: string;
  vod_blurb: string;
  vod_content: string;
  vod_area: string;
  vod_lang: string;
  vod_year: string;
  vod_sub?: string;
  vod_class?: string;
  vod_score?: string;
  vod_duration?: string;
  vod_pubdate?: string;
  vod_total?: number;
  vod_serial?: string;
  vod_isend?: number;
  vod_play_url: string;
  vod_play_server?: string;
  vod_play_note?: string;
  vod_down_from?: string;
  vod_down_url?: string;
}

interface CmsClassItem {
  type_id: number;
  type_pid?: number;
  type_name: string;
}

interface CmsApiResponse {
  code: number;
  msg: string;
  page: number;
  pagecount: number;
  limit: string;
  total: number;
  list: (CmsVodListItem | CmsVodDetailItem)[];
  class?: CmsClassItem[];
}

/**
 * 苹果CMS V10 标准接口适配器
 *
 * 使用方式：继承此类，只需设置 baseUrl 即可快速接入一个 CMS 源。
 *
 * @example
 * ```ts
 * class My360Source extends CmsVideoExtension {
 *   id = '360zy';
 *   name = '360资源';
 *   version = '1.0.0';
 *   baseUrl = 'https://360zy.com/api.php/provide/vod';
 *   // 可选：设置代理请求头，用于 m3u8/mp4 播放时携带
 *   proxyHeaders = { Referer: 'https://360zy.com/' };
 * }
 * ```
 */
abstract class CmsVideoExtension extends VideoExtension {
  /**
   * 每页数量，默认 20
   */
  pageSize = 20;

  /**
   * 是否过滤敏感/不适当的分类 Tab（如"伦理"等），默认为 true。
   * 设置为 false 可关闭过滤，显示所有分类。
   */
  filterSensitiveTypes = true;

  /**
   * 敏感分类关键词列表，分类名称包含其中任一关键词将被过滤。
   * 仅在 filterSensitiveTypes 为 true 时生效。
   * 子类可覆盖此属性以自定义过滤词。
   */
  sensitiveTypeKeywords: string[] = ['伦理', '福利', '情色', '成人'];

  /**
   * 可选的代理请求 headers
   *
   * 在 getPlayUrl 中，调用 getM3u8ProxyUrl / getProxyUrl 时会携带这些 headers。
   * 子类可在构造函数中设置，例如 Referer、User-Agent 等。
   *
   * @example
   * ```ts
   * this.proxyHeaders = { Referer: 'https://example.com/' };
   * ```
   */
  proxyHeaders?: Record<string, string>;

  /** 分类 Tab 缓存天数；仅存 type_id/type_name，不含列表正文 */
  protected displayClassesCacheDays = 3;

  public constructor() {
    super();
  }

  /**
   * 从 CMS 列表项转换为 VideoItem
   * 部分站点的 ac=list 也会带封面等字段，这里尽量兼容。
   */
  protected cmsListItemToVideoItem(item: CmsVodListItem): VideoItem {
    const detail = item as Partial<CmsVodDetailItem>;
    return {
      id: String(item.vod_id),
      title: item.vod_name,
      cover: detail.vod_pic || undefined,
      tags: item.type_name || undefined,
      latestUpdate: item.vod_time || undefined,
      status: item.vod_remarks || undefined,
      url: String(item.vod_id),
      sourceId: '',
    };
  }

  /**
   * 从 CMS 详情项转换为 VideoItem（含播放资源）
   */
  protected cmsDetailItemToVideoItem(item: CmsVodDetailItem): VideoItem {
    // 解析简介：优先 vod_blurb，其次 vod_content（去除 HTML 标签）
    const intro
      = item.vod_blurb?.trim()
        || item.vod_content?.replace(/<[^>]+>/g, '').trim()
        || undefined;

    // 解析分类标签
    let tags: string[] | string | undefined;
    if (item.vod_class) {
      tags = item.vod_class
        .split(/[,，]/)
        .map(t => t.trim())
        .filter(Boolean);
      if (tags.length === 1)
        tags = tags[0];
      if ((tags as string[]).length === 0)
        tags = item.type_name || undefined;
    }
    else {
      tags = item.type_name || undefined;
    }

    // 解析播放资源
    const resources = this.parseCmsPlayUrl(
      item.vod_play_from,
      item.vod_play_url,
    );

    return {
      id: String(item.vod_id),
      title: item.vod_name,
      intro,
      cover: item.vod_pic || undefined,
      releaseDate: item.vod_year || item.vod_pubdate || undefined,
      country: item.vod_area || undefined,
      duration: item.vod_duration || undefined,
      director: item.vod_director || undefined,
      cast: item.vod_actor || undefined,
      tags,
      status: item.vod_remarks || undefined,
      latestUpdate: item.vod_time || undefined,
      url: String(item.vod_id),
      resources,
      sourceId: '',
    };
  }

  /**
   * 解析 CMS 播放地址
   *
   * vod_play_from: "来源1$$$来源2"
   * vod_play_url:  "集1$url1#集2$url2$$$集1$url1#集2$url2"
   */
  protected parseCmsPlayUrl(
    playFrom: string,
    playUrl: string,
  ): VideoResource[] {
    if (!playUrl)
      return [];

    const sources = playFrom ? playFrom.split('$$$') : ['默认'];
    const urlGroups = playUrl.split('$$$');
    const resources: VideoResource[] = [];

    for (let i = 0; i < urlGroups.length; i++) {
      const sourceName = sources[i] || `播放源${i + 1}`;
      const episodeStr = urlGroups[i];
      if (!episodeStr?.trim())
        continue;

      const episodes: VideoEpisode[] = [];
      const episodeParts = episodeStr.split('#');

      for (const part of episodeParts) {
        if (!part.trim())
          continue;
        const dollarIndex = part.indexOf('$');
        if (dollarIndex === -1)
          continue;

        const title = part.substring(0, dollarIndex).trim();
        const url = part.substring(dollarIndex + 1).trim();
        if (!title || !url)
          continue;

        episodes.push({
          id: url,
          title,
          url,
        });
      }

      if (episodes.length > 0) {
        resources.push({
          id: sourceName,
          title: sourceName,
          episodes,
        });
      }
    }

    return resources;
  }

  /**
   * 构建 CMS API 请求 URL
   */
  protected buildApiUrl(params: Record<string, string | number>): string {
    const url = new URL(this.baseUrl);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value));
      }
    }
    return url.toString();
  }

  /**
   * 请求 CMS API
   */
  protected async fetchCmsApi(
    params: Record<string, string | number>,
  ): Promise<CmsApiResponse | null> {
    try {
      const url = this.buildApiUrl(params);
      const response = await this.fetch(url);
      if (!response.ok) {
        this.log(`CMS API request failed: ${response.status}`);
        return null;
      }
      return (await response.json()) as CmsApiResponse;
    }
    catch (error) {
      this.log(`CMS API request error: ${String(error)}`);
      return null;
    }
  }

  // ============ VideoExtension 抽象方法实现 ============

  private get _displayClassesStorageKey(): string {
    // v2：改为「顶级探活选 Tab」，不再全量 detail 探活；换 key 使旧缓存失效
    return `cms_displayClasses_v2_${this.name}_${this.id}_${btoa(this.baseUrl)}`;
  }

  private _getDisplayClassesFromStorage(): CmsClassItem[] | null {
    try {
      const raw = localStorage.getItem(this._displayClassesStorageKey);
      if (!raw)
        return null;
      const data = JSON.parse(raw) as {
        savedAt?: number;
        classes?: CmsClassItem[];
      };
      const savedAt = Number(data.savedAt) || 0;
      const maxAgeMs = this.displayClassesCacheDays * 24 * 60 * 60 * 1000;
      if (
        savedAt > 0
        && Date.now() - savedAt < maxAgeMs
        && Array.isArray(data.classes)
      ) {
        return data.classes;
      }
      localStorage.removeItem(this._displayClassesStorageKey);
    }
    catch {
      // ignore
    }
    return null;
  }

  private _setDisplayClassesToStorage(classes: CmsClassItem[]) {
    try {
      localStorage.setItem(
        this._displayClassesStorageKey,
        JSON.stringify({
          savedAt: Date.now(),
          classes: classes.map(cls => ({
            type_id: cls.type_id,
            type_pid: cls.type_pid,
            type_name: cls.type_name,
          })),
        }),
      );
    }
    catch {
      // ignore
    }
  }

  /**
   * localStorage key，基于 name 和 id 保证唯一性
   */
  private get _classMapStorageKey(): string {
    return `cms_classMap_${this.name}_${this.id}_${btoa(this.baseUrl)}`;
  }

  /**
   * 分类名称 → 分类 ID 的缓存映射（持久化到 localStorage）
   */
  private get _classMap(): Record<string, number> {
    try {
      const raw = localStorage.getItem(this._classMapStorageKey);
      return raw ? JSON.parse(raw) : {};
    }
    catch {
      return {};
    }
  }

  private set _classMap(value: Record<string, number>) {
    try {
      localStorage.setItem(this._classMapStorageKey, JSON.stringify(value));
    }
    catch (e) {
      this.log(`Failed to persist classMap to localStorage: ${String(e)}`);
    }
  }

  private _isTopClass(cls: CmsClassItem): boolean {
    return cls.type_pid === undefined || cls.type_pid === null || Number(cls.type_pid) === 0;
  }

  private _filterSensitiveClasses(classes: CmsClassItem[]): CmsClassItem[] {
    if (!this.filterSensitiveTypes)
      return classes;
    return classes.filter(
      cls =>
        !this.sensitiveTypeKeywords.some(keyword =>
          cls.type_name.includes(keyword),
        ),
    );
  }

  private _persistClassMap(classes: CmsClassItem[]) {
    if (classes.length === 0)
      return;
    const newClassMap: Record<string, number> = { ...this._classMap };
    for (const cls of classes)
      newClassMap[cls.type_name] = cls.type_id;
    this._classMap = newClassMap;
  }

  /**
   * 轻量探活：只用 ac=list，避免拉回播放地址等大字段。
   */
  private async _probeCategoryHasData(typeId: number): Promise<boolean> {
    try {
      const probeData = await this.fetchCmsApi({
        ac: 'list',
        t: typeId,
        pg: 1,
      });
      return !!(
        probeData
        && (probeData.total > 0
          || (probeData.list && probeData.list.length > 0))
      );
    }
    catch {
      return false;
    }
  }

  /**
   * 选择用于 Tab 展示的分类：
   * - 有顶级分类时，只探第一个顶级分类
   *   - 有数据 → 用顶级分类作 Tab
   *   - 无数据 → 降级用子分类作 Tab
   * - 无层级信息时，直接使用全部 class
   */
  private async _resolveDisplayClasses(
    classes: CmsClassItem[],
  ): Promise<CmsClassItem[]> {
    const topClasses = classes.filter(cls => this._isTopClass(cls));
    const subClasses = classes.filter(cls => !this._isTopClass(cls));

    if (topClasses.length === 0)
      return classes;

    if (subClasses.length === 0)
      return topClasses;

    const topHasData = await this._probeCategoryHasData(topClasses[0].type_id);
    return topHasData ? topClasses : subClasses;
  }

  private async _ensureClassMap(typeName?: string): Promise<number | undefined> {
    if (typeName) {
      const cached = this._classMap[typeName];
      if (cached)
        return cached;
    }
    else if (Object.keys(this._classMap).length > 0) {
      return undefined;
    }

    const initData = await this.fetchCmsApi({ ac: 'list' });
    const classes = initData?.class || [];
    this._persistClassMap(classes);
    return typeName ? this._classMap[typeName] : undefined;
  }

  /**
   * 1. 首页推荐（懒加载模式）
   *
   * - 当 type 为空时：获取分类并选出 Tab（最多 1 次轻量探活），返回空 list 骨架。
   *   前端 Tab 渲染/切换时再按 type 懒加载具体数据。
   * - 当 type 有值时：查找对应 type_id，请求该分类列表。
   */
  async getRecommendVideos(
    pageNo?: number,
    type?: string,
  ): Promise<VideosList | null> {
    pageNo ||= 1;

    if (!type) {
      let displayClasses = this._getDisplayClassesFromStorage();

      if (!displayClasses) {
        const initData = await this.fetchCmsApi({ ac: 'list' });
        const classes = initData?.class || [];
        this._persistClassMap(classes);

        if (classes.length === 0)
          return this.fetchCategoryVideos(pageNo);

        displayClasses = await this._resolveDisplayClasses(classes);
        this._setDisplayClassesToStorage(displayClasses);
      }

      displayClasses = this._filterSensitiveClasses(displayClasses);

      if (displayClasses.length === 0)
        return this.fetchCategoryVideos(pageNo);

      return displayClasses.map(cls => ({
        type: cls.type_name,
        list: [],
        page: pageNo,
      }));
    }

    let typeId = this._classMap[type];
    if (!typeId)
      typeId = (await this._ensureClassMap(type)) || 0;

    if (!typeId) {
      return {
        list: [],
        page: 1,
        totalPage: 1,
        type,
      };
    }
    return this.fetchCategoryVideos(pageNo, typeId, type);
  }

  /**
   * 获取指定分类的视频列表。
   *
   * 使用 ac=detail：不少站点的 ac=list 不含封面（vod_pic），列表页需要封面。
   * 相对冷启动全量探活，这里只在用户打开某个 Tab 时请求一页，可接受。
   */
  protected async fetchCategoryVideos(
    pageNo: number,
    typeId?: number,
    typeName?: string,
  ): Promise<VideoList | null> {
    const params: Record<string, string | number> = {
      ac: 'detail',
      pg: pageNo,
    };

    if (typeId)
      params.t = typeId;

    const data = await this.fetchCmsApi(params);
    if (!data || !data.list)
      return null;

    const list: VideoItem[] = (data.list as CmsVodDetailItem[]).map(item =>
      this.cmsDetailItemToVideoItem(item),
    );

    return {
      list,
      page: Number(data.page) || 1,
      totalPage: Number(data.pagecount) || null,
      pageSize: Number(data.limit) || this.pageSize,
      type: typeName || undefined,
    };
  }

  /**
   * 2. 搜索
   *
   * 同样使用 ac=detail，保证搜索结果有封面与基础详情字段。
   */
  async search(keyword: string, pageNo?: number): Promise<VideosList | null> {
    const data = await this.fetchCmsApi({
      ac: 'detail',
      wd: keyword,
      pg: pageNo || 1,
    });
    if (!data || !data.list)
      return null;

    const list: VideoItem[] = (data.list as CmsVodDetailItem[]).map(item =>
      this.cmsDetailItemToVideoItem(item),
    );

    return {
      list,
      page: Number(data.page) || 1,
      totalPage: Number(data.pagecount) || null,
      pageSize: Number(data.limit) || this.pageSize,
    };
  }

  /**
   * 3. 获取视频详情（含集数和播放链接）
   */
  async getVideoDetail(item: VideoItem): Promise<VideoItem | null> {
    const vodId = item.id || item.url;
    if (!vodId)
      return null;

    const data = await this.fetchCmsApi({
      ac: 'detail',
      ids: vodId,
    });

    if (!data || !data.list || data.list.length === 0)
      return null;

    const detail = data.list[0] as CmsVodDetailItem;
    return this.cmsDetailItemToVideoItem(detail);
  }

  /**
   * 4. 获取播放地址
   *
   * CMS 源的播放地址已经在 detail 阶段解析好了，直接从 episode 的 url 返回。
   */
  async getPlayUrl(
    _item: VideoItem,
    _resource: VideoResource,
    episode: VideoEpisode,
  ): Promise<VideoUrlMap | null> {
    let url = episode.url;
    if (!url)
      return null;

    // 自动判断播放类型，默认按 m3u8 处理
    let type: VideoUrlMap['type'] = 'm3u8';
    if (url.includes('.m3u8')) {
      type = 'm3u8';
      if (this.proxyHeaders) {
        url = (await this.getM3u8ProxyUrl(url, this.proxyHeaders)) || url;
      }
    }
    else if (url.includes('.mp4')) {
      type = 'mp4';
      if (this.proxyHeaders) {
        url = (await this.getProxyUrl(url, this.proxyHeaders)) || url;
      }
    }
    else {
      if (this.proxyHeaders) {
        url = (await this.getM3u8ProxyUrl(url, this.proxyHeaders)) || url;
      }
    }

    return {
      url,
      type,
    };
  }

  /**
   * 获取 CMS 源的所有分类
   * 可以在子类中调用，用于构建分类导航
   */
  async getCategories(): Promise<CmsClassItem[]> {
    const data = await this.fetchCmsApi({ ac: 'list' });
    return data?.class || [];
  }
}

/**
 * 从代码字符串加载 CMS 视频扩展
 */
function loadCmsVideoExtensionString(
  codeString: string,
  raise = false,
): CmsVideoExtension | undefined {
  try {
    const func = new Function('CmsVideoExtension', codeString);
    const ExtensionClass = func(CmsVideoExtension);
    return new ExtensionClass();
  }
  catch (error) {
    console.error('Error executing code:\n', error);
    if (raise)
      throw error;
  }
}

export { CmsVideoExtension, loadCmsVideoExtensionString };
export type { CmsApiResponse, CmsClassItem, CmsVodDetailItem, CmsVodListItem };
