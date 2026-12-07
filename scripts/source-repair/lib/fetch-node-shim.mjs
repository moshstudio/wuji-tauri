/**
 * Node 环境下的 @wuji-tauri/fetch 替身：使用 global fetch，忽略 Tauri 专有选项。
 */

/**
 * @param {URL | Request | string} input
 * @param {RequestInit & Record<string, unknown>} [init]
 */
export async function fetch(input, init) {
  const inputUrl = input instanceof Request ? input.url : input.toString();

  const rest = { ...(init || {}) };
  delete rest.maxRedirections;
  delete rest.connectTimeout;
  delete rest.proxy;
  delete rest.verify;
  delete rest.noProxy;

  const runOnce = async (opts) => {
    const response = await globalThis.fetch(input, opts);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (location) {
        const nextUrl = new URL(location, response.url || inputUrl).toString();
        return fetch(nextUrl, opts);
      }
    }
    return response;
  };

  try {
    return await runOnce(rest);
  }
  catch (error) {
    console.error('fetch error:', error);
    if (typeof Response !== 'undefined' && typeof Response.error === 'function') {
      return Response.error();
    }
    throw error;
  }
}

/**
 * @param {URL | Request | string} input
 * @param {RequestInit} [init]
 */
export async function cachedFetch(input, init) {
  return fetch(input, init);
}

export async function fetchAndSave() {
  return false;
}