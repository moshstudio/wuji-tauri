import process from 'node:process';

const API_BASE
  = process.env.WUJI_API_BASE || 'https://wuji-server.moshangwangluo.com/v1/api/';

function resolveUrl(path) {
  return new URL(path, API_BASE).toString();
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * @param {string} path
 * @param {string} token
 * @param {RequestInit} [init]
 * @param {{ retries?: number, minIntervalMs?: number }} [opts]
 */
async function apiRequest(path, token, init = {}, opts = {}) {
  const retries = opts.retries ?? 8;
  const minIntervalMs = opts.minIntervalMs ?? 400;
  let lastError;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0 || minIntervalMs > 0) {
      await sleep(attempt === 0 ? minIntervalMs : Math.min(8000, 500 * 2 ** (attempt - 1)));
    }

    const res = await fetch(resolveUrl(path), {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.headers || {}),
      },
    });

    if (res.status === 429) {
      const body = await res.text();
      lastError = new Error(`${init.method || 'GET'} ${path}: 429 ${body}`);
      continue;
    }

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`${init.method || 'GET'} ${path}: ${res.status} ${body}`);
    }

    if (res.status === 204)
      return null;
    const text = await res.text();
    if (!text)
      return null;
    return JSON.parse(text);
  }

  throw lastError || new Error(`${init.method || 'GET'} ${path}: retries exhausted`);
}

/**
 * @param {string} path 相对 API 路径，如 `source/my`
 * @param {string} token Bearer token
 */
export async function apiGet(path, token) {
  return apiRequest(path, token, { method: 'GET' });
}

/**
 * @param {string} path
 * @param {string} token
 * @param {object} body JSON body
 */
export async function apiPatch(path, token, body) {
  return apiRequest(path, token, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/**
 * @param {string} path
 * @param {string} token
 */
export async function apiDelete(path, token) {
  return apiRequest(path, token, { method: 'DELETE' });
}

/**
 * @param {string} path
 * @param {string} token
 * @param {object} body
 */
export async function apiPost(path, token, body) {
  return apiRequest(path, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export { API_BASE };
