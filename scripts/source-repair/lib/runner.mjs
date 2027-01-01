import process from 'node:process';

const METHOD_TIMEOUT_MS = Number.parseInt(process.env.SOURCE_REPAIR_TIMEOUT_MS || '15000', 10) || 15_000;

const SEARCH_KEYWORD_BY_TYPE = {
  book: '玄幻',
  comic: '测试',
  photo: '测试',
  song: '爱情',
  video: '测试',
};

const METHODS_BY_TYPE = {
  book: ['getRecommendBooks', 'search', 'getBookDetail', 'getContent'],
  comic: ['getRecommendComics', 'search', 'getComicDetail', 'getContent'],
  photo: ['getRecommendList', 'search', 'getPhotoDetail'],
  song: [
    'getRecommendPlaylists',
    'getRecommendSongs',
    'searchPlaylists',
    'searchSongs',
    'getPlaylistDetail',
    'getSongUrl',
    'getLyric',
  ],
  video: ['getRecommendVideos', 'search', 'getVideoDetail', 'getPlayUrl'],
};

const EXEC_BY_METHOD = {
  getRecommendBooks: 'execGetRecommendBooks',
  search: 'execSearch',
  getBookDetail: 'execGetBookDetail',
  getContent: 'execGetContent',
  getRecommendComics: 'execGetRecommendComics',
  getComicDetail: 'execGetComicDetail',
  getRecommendList: 'execGetRecommendList',
  getPhotoDetail: 'execGetPhotoDetail',
  getRecommendPlaylists: 'execGetRecommendPlaylists',
  getRecommendSongs: 'execGetRecommendSongs',
  searchPlaylists: 'execSearchPlaylists',
  searchSongs: 'execSearchSongs',
  getPlaylistDetail: 'execGetPlaylistDetail',
  getSongUrl: 'execGetSongUrl',
  getLyric: 'execGetLyric',
  getRecommendVideos: 'execGetRecommendVideos',
  getVideoDetail: 'execGetVideoDetail',
  getPlayUrl: 'execGetPlayUrl',
};

/** @typedef {'passed' | 'failed' | 'skipped'} MethodStatus */

/**
 * @typedef {object} MethodResult
 * @property {string} sourceId 订阅包 ID
 * @property {string} sourceName 订阅包名称
 * @property {string} contentId 扩展 ID
 * @property {string} contentName 扩展名称
 * @property {string} type 内容类型
 * @property {string} method 测试方法
 * @property {MethodStatus} status 检测结果
 * @property {string} [error] 失败原因
 * @property {number} durationMs 执行耗时（毫秒）
 */

/**
 * @param {Promise<unknown>} promise
 * @param {number} ms
 */
async function withTimeout(promise, ms) {
  let timer;
  // 超时后原 promise 仍可能 reject，挂空 catch 避免打崩 Node
  const guarded = Promise.resolve(promise).then(
    value => ({ ok: true, value }),
    error => ({ ok: false, error }),
  );
  try {
    const raced = await Promise.race([
      guarded,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms);
      }),
    ]);
    if (!raced.ok) {
      throw raced.error;
    }
    return raced.value;
  }
  finally {
    clearTimeout(timer);
  }
}

/**
 * @param {unknown} err
 */
function formatError(err) {
  if (err instanceof Error) {
    const msg = err.message || String(err);
    if (msg.includes('invoke') || msg.includes('mywebview') || msg.includes('fetchWebview')) {
      return `${msg} (fetchWebview 在 Node 环境不可用)`;
    }
    return msg;
  }
  return String(err);
}

/** @param {unknown} result */
function listItems(result) {
  if (result == null) {
    return [];
  }
  if (Array.isArray(result)) {
    return result.flatMap(block => (block?.list ? block.list : []));
  }
  if (typeof result === 'object' && result !== null && Array.isArray(/** @type {{ list?: unknown[] }} */ (result).list)) {
    return /** @type {{ list: unknown[] }} */ (result).list;
  }
  return [];
}

/** @param {unknown} result */
function validateListResult(result) {
  if (result == null) {
    return 'returned null';
  }
  const items = listItems(result);
  if (items.length === 0) {
    return 'empty list';
  }
  return null;
}

/** @param {Record<string, unknown> | null | undefined} item */
function validateItem(item) {
  if (!item) {
    return 'returned null';
  }
  if (!item.id) {
    return 'missing id';
  }
  if (!item.title && !item.name) {
    return 'missing title or name';
  }
  return null;
}

/** @param {unknown} result */
function validateBookContent(result) {
  if (result == null) {
    return 'returned null';
  }
  if (typeof result !== 'string' || result.trim().length === 0) {
    return 'empty content';
  }
  return null;
}

/** @param {unknown} result */
function validateComicContent(result) {
  if (result == null) {
    return 'returned null';
  }
  const photos = /** @type {{ photos?: unknown[] }} */ (result).photos;
  if (!Array.isArray(photos) || photos.length === 0) {
    return 'empty photos';
  }
  return null;
}

/** @param {unknown} result */
function validatePhotoDetail(result) {
  if (result == null) {
    return 'returned null';
  }
  const detail = /** @type {{ item?: Record<string, unknown>; photos?: unknown[] }} */ (result);
  const itemErr = validateItem(detail.item);
  if (itemErr) {
    return itemErr;
  }
  if (!Array.isArray(detail.photos) || detail.photos.length === 0) {
    return 'empty photos';
  }
  return null;
}

/** @param {unknown} result */
function validatePlayUrl(result) {
  if (result == null) {
    return 'returned null';
  }
  const url = typeof result === 'string'
    ? result
    : /** @type {{ url?: string }} */ (result).url;
  if (!url || typeof url !== 'string' || !url.trim()) {
    return 'missing play url';
  }
  return null;
}

/** @param {unknown} result */
function validateSongUrl(result) {
  if (result == null) {
    return 'returned null';
  }
  if (typeof result === 'string') {
    return result.trim() ? null : 'empty song url';
  }
  if (typeof result === 'object') {
    const values = Object.values(/** @type {Record<string, unknown>} */ (result));
    if (values.some(v => typeof v === 'string' && v.trim())) {
      return null;
    }
  }
  return 'empty song url';
}

/** @param {unknown} result */
function validateLyric(result) {
  if (result == null) {
    return 'returned null';
  }
  if (typeof result !== 'string' || result.trim().length === 0) {
    return 'empty lyric';
  }
  return null;
}

/**
 * @param {object} ext
 * @param {string} method
 * @param {() => Promise<unknown>} fn
 * @param {(value: unknown) => string | null} validate
 * @param {Partial<MethodResult>} meta
 * @returns {Promise<{ row: MethodResult; value: unknown }>} 检测记录及原始返回值
 */
async function runMethod(ext, method, fn, validate, meta) {
  const start = Date.now();
  try {
    const value = await withTimeout(fn(), METHOD_TIMEOUT_MS);
    const validationError = validate(value);
    if (validationError) {
      return {
        row: {
          ...meta,
          method,
          status: 'failed',
          error: validationError,
          durationMs: Date.now() - start,
        },
        value: null,
      };
    }
    return {
      row: {
        ...meta,
        method,
        status: 'passed',
        durationMs: Date.now() - start,
      },
      value,
    };
  }
  catch (err) {
    return {
      row: {
        ...meta,
        method,
        status: 'failed',
        error: formatError(err),
        durationMs: Date.now() - start,
      },
      value: null,
    };
  }
}

/**
 * @param {string} method
 */
function execName(method) {
  return EXEC_BY_METHOD[method] || `exec${method.charAt(0).toUpperCase()}${method.slice(1)}`;
}

/**
 * @param {string} type
 * @param {string} code
 */
async function loadExtension(type, code) {
  const {
    loadBookExtensionString,
    loadComicExtensionString,
    loadPhotoExtensionString,
    loadSongExtensionString,
    loadVideoExtensionString,
  } = await import('@wuji-tauri/source-extension');

  switch (type) {
    case 'book':
      return loadBookExtensionString(code, true);
    case 'comic':
      return loadComicExtensionString(code, true);
    case 'photo':
      return loadPhotoExtensionString(code, true);
    case 'song':
      return loadSongExtensionString(code, true);
    case 'video':
      return loadVideoExtensionString(code, true);
    default:
      throw new Error(`unknown content type: ${type}`);
  }
}

/**
 * @param {object} ext
 * @param {string} type
 * @param {Record<string, unknown>} ctx
 * @param {Partial<MethodResult>} meta
 */
async function runBookComicChain(ext, type, ctx, meta) {
  const keyword = SEARCH_KEYWORD_BY_TYPE[type];
  const results = [];

  const recommendMethod = type === 'book' ? 'getRecommendBooks' : 'getRecommendComics';
  const detailMethod = type === 'book' ? 'getBookDetail' : 'getComicDetail';
  const recommendExec = execName(recommendMethod);

  const recommendRun = await runMethod(
    ext,
    recommendMethod,
    () => ext[recommendExec](1),
    validateListResult,
    meta,
  );
  results.push(recommendRun.row);
  if (recommendRun.row.status === 'passed') {
    ctx.recommendItems = listItems(recommendRun.value);
  }

  const searchRun = await runMethod(
    ext,
    'search',
    () => ext.execSearch(keyword, 1),
    validateListResult,
    meta,
  );
  results.push(searchRun.row);
  if (searchRun.row.status === 'passed') {
    ctx.searchItems = listItems(searchRun.value);
  }

  const sample = ctx.searchItems?.[0] ?? ctx.recommendItems?.[0];
  if (!sample) {
    const skipReason = 'no list item from search or recommend';
    results.push({
      ...meta,
      method: detailMethod,
      status: 'skipped',
      error: skipReason,
      durationMs: 0,
    });
    results.push({
      ...meta,
      method: 'getContent',
      status: 'skipped',
      error: skipReason,
      durationMs: 0,
    });
    return results;
  }

  const detailExec = execName(detailMethod);
  const detailRun = await runMethod(
    ext,
    detailMethod,
    () => ext[detailExec](sample),
    validateItem,
    meta,
  );
  results.push(detailRun.row);

  const detailItem = detailRun.row.status === 'passed' ? detailRun.value : null;

  const chapters = detailItem?.chapters;
  const chapter = Array.isArray(chapters) && chapters.length > 0 ? chapters[0] : null;
  if (!chapter) {
    results.push({
      ...meta,
      method: 'getContent',
      status: 'skipped',
      error: 'no chapter in detail',
      durationMs: 0,
    });
    return results;
  }

  const contentValidate = type === 'book' ? validateBookContent : validateComicContent;
  results.push((await runMethod(
    ext,
    'getContent',
    () => ext.execGetContent(detailItem ?? sample, chapter),
    contentValidate,
    meta,
  )).row);

  return results;
}

/**
 * @param {object} ext
 * @param {Record<string, unknown>} ctx
 * @param {Partial<MethodResult>} meta
 */
async function runPhotoChain(ext, ctx, meta) {
  const keyword = SEARCH_KEYWORD_BY_TYPE.photo;
  const results = [];

  const recommendRun = await runMethod(
    ext,
    'getRecommendList',
    () => ext.execGetRecommendList(1),
    validateListResult,
    meta,
  );
  results.push(recommendRun.row);
  if (recommendRun.row.status === 'passed') {
    ctx.recommendItems = listItems(recommendRun.value);
  }

  const searchRun = await runMethod(
    ext,
    'search',
    () => ext.execSearch(keyword, 1),
    validateListResult,
    meta,
  );
  results.push(searchRun.row);
  if (searchRun.row.status === 'passed') {
    ctx.searchItems = listItems(searchRun.value);
  }

  const sample = ctx.searchItems?.[0] ?? ctx.recommendItems?.[0];
  if (!sample) {
    results.push({
      ...meta,
      method: 'getPhotoDetail',
      status: 'skipped',
      error: 'no list item from search or recommend',
      durationMs: 0,
    });
    return results;
  }

  results.push((await runMethod(
    ext,
    'getPhotoDetail',
    () => ext.execGetPhotoDetail(sample, 1),
    validatePhotoDetail,
    meta,
  )).row);

  return results;
}

/**
 * @param {object} ext
 * @param {Record<string, unknown>} ctx
 * @param {Partial<MethodResult>} meta
 */
async function runSongChain(ext, ctx, meta) {
  const keyword = SEARCH_KEYWORD_BY_TYPE.song;
  const results = [];

  for (const method of ['getRecommendPlaylists', 'getRecommendSongs']) {
    const exec = execName(method);
    const run = await runMethod(
      ext,
      method,
      () => ext[exec](1),
      validateListResult,
      meta,
    );
    results.push(run.row);
    if (run.row.status === 'passed') {
      if (method === 'getRecommendPlaylists') {
        ctx.recommendPlaylists = listItems(run.value);
      }
      else {
        ctx.recommendSongs = listItems(run.value);
      }
    }
  }

  for (const method of ['searchPlaylists', 'searchSongs']) {
    const exec = execName(method);
    const run = await runMethod(
      ext,
      method,
      () => ext[exec](keyword, 1),
      validateListResult,
      meta,
    );
    results.push(run.row);
    if (run.row.status === 'passed') {
      if (method === 'searchPlaylists') {
        ctx.searchPlaylists = listItems(run.value);
      }
      else {
        ctx.searchSongs = listItems(run.value);
      }
    }
  }

  const playlistSample = ctx.searchPlaylists?.[0] ?? ctx.recommendPlaylists?.[0];
  if (!playlistSample) {
    results.push({
      ...meta,
      method: 'getPlaylistDetail',
      status: 'skipped',
      error: 'no playlist from search or recommend',
      durationMs: 0,
    });
  }
  else {
    results.push((await runMethod(
      ext,
      'getPlaylistDetail',
      () => ext.execGetPlaylistDetail(playlistSample, 1),
      validateItem,
      meta,
    )).row);
  }

  const songSample = ctx.searchSongs?.[0] ?? ctx.recommendSongs?.[0];
  if (!songSample) {
    const skipReason = 'no song from search or recommend';
    results.push({
      ...meta,
      method: 'getSongUrl',
      status: 'skipped',
      error: skipReason,
      durationMs: 0,
    });
    results.push({
      ...meta,
      method: 'getLyric',
      status: 'skipped',
      error: skipReason,
      durationMs: 0,
    });
  }
  else {
    results.push((await runMethod(
      ext,
      'getSongUrl',
      () => ext.execGetSongUrl(songSample),
      validateSongUrl,
      meta,
    )).row);
    results.push((await runMethod(
      ext,
      'getLyric',
      () => ext.execGetLyric(songSample),
      validateLyric,
      meta,
    )).row);
  }

  return results;
}

/**
 * @param {object} ext
 * @param {Record<string, unknown>} ctx
 * @param {Partial<MethodResult>} meta
 */
async function runVideoChain(ext, ctx, meta) {
  const keyword = SEARCH_KEYWORD_BY_TYPE.video;
  const results = [];

  const recommendRun = await runMethod(
    ext,
    'getRecommendVideos',
    () => ext.execGetRecommendVideos(1),
    validateListResult,
    meta,
  );
  results.push(recommendRun.row);
  if (recommendRun.row.status === 'passed') {
    ctx.recommendItems = listItems(recommendRun.value);
  }

  const searchRun = await runMethod(
    ext,
    'search',
    () => ext.execSearch(keyword, 1),
    validateListResult,
    meta,
  );
  results.push(searchRun.row);
  if (searchRun.row.status === 'passed') {
    ctx.searchItems = listItems(searchRun.value);
  }

  const sample = ctx.searchItems?.[0] ?? ctx.recommendItems?.[0];
  if (!sample) {
    const skipReason = 'no list item from search or recommend';
    results.push({
      ...meta,
      method: 'getVideoDetail',
      status: 'skipped',
      error: skipReason,
      durationMs: 0,
    });
    results.push({
      ...meta,
      method: 'getPlayUrl',
      status: 'skipped',
      error: skipReason,
      durationMs: 0,
    });
    return results;
  }

  const detailRun = await runMethod(
    ext,
    'getVideoDetail',
    () => ext.execGetVideoDetail(sample),
    validateItem,
    meta,
  );
  results.push(detailRun.row);

  const detailItem = detailRun.row.status === 'passed' ? detailRun.value : null;

  const resources = detailItem?.resources;
  const resource = Array.isArray(resources) && resources.length > 0 ? resources[0] : null;
  const episodes = resource?.episodes;
  const episode = Array.isArray(episodes) && episodes.length > 0 ? episodes[0] : null;

  if (!detailItem || !resource || !episode) {
    results.push({
      ...meta,
      method: 'getPlayUrl',
      status: 'skipped',
      error: 'no resource/episode in detail',
      durationMs: 0,
    });
    return results;
  }

  results.push((await runMethod(
    ext,
    'getPlayUrl',
    () => ext.execGetPlayUrl(detailItem, resource, episode),
    validatePlayUrl,
    meta,
  )).row);

  return results;
}

/**
 * @param {object} input
 * @param {string} input.type
 * @param {string} input.name
 * @param {string} input.id contentId
 * @param {string} input.code
 * @param {string} [input.sourceId]
 * @param {string} [input.sourceName]
 * @returns {Promise<MethodResult[]>} 各方法的检测记录
 */
export async function testOneContent(input) {
  const {
    type,
    name,
    id: contentId,
    code,
    sourceId = '',
    sourceName = '',
  } = input;

  /** @type {Partial<MethodResult>} */
  const meta = {
    sourceId,
    sourceName,
    contentId,
    contentName: name,
    type,
  };

  if (!METHODS_BY_TYPE[type]) {
    return [{
      ...meta,
      method: 'load',
      status: 'failed',
      error: `unsupported type: ${type}`,
      durationMs: 0,
    }];
  }

  let ext;
  const loadStart = Date.now();
  try {
    ext = await loadExtension(type, code);
  }
  catch (err) {
    return [{
      ...meta,
      method: 'load',
      status: 'failed',
      error: formatError(err),
      durationMs: Date.now() - loadStart,
    }];
  }

  if (!ext) {
    return [{
      ...meta,
      method: 'load',
      status: 'failed',
      error: 'load*ExtensionString returned undefined',
      durationMs: Date.now() - loadStart,
    }];
  }

  /** @type {Record<string, unknown>} */
  const ctx = {};

  try {
    switch (type) {
      case 'book':
      case 'comic':
        return await runBookComicChain(ext, type, ctx, meta);
      case 'photo':
        return await runPhotoChain(ext, ctx, meta);
      case 'song':
        return await runSongChain(ext, ctx, meta);
      case 'video':
        return await runVideoChain(ext, ctx, meta);
      default:
        return [{
          ...meta,
          method: 'load',
          status: 'failed',
          error: `unsupported type: ${type}`,
          durationMs: 0,
        }];
    }
  }
  catch (err) {
    return [{
      ...meta,
      method: 'runner',
      status: 'failed',
      error: formatError(err),
      durationMs: 0,
    }];
  }
}

export { METHODS_BY_TYPE };
