import { Buffer } from 'node:buffer';
/**
 * Node 环境下的 @wuji-tauri/fetch 替身：使用 global fetch，忽略 Tauri 专有选项。
 * verify:false 时关闭证书校验，与客户端行为一致。
 */
import http from 'node:http';
import https from 'node:https';

const insecureAgent = new https.Agent({ rejectUnauthorized: false });

function headersToObject(headers) {
  if (!headers)
    return {};
  if (headers instanceof Headers) {
    return Object.fromEntries(headers.entries());
  }
  if (Array.isArray(headers)) {
    return Object.fromEntries(headers);
  }
  return { ...headers };
}

function insecureFetch(input, init = {}) {
  const url = new URL(input instanceof Request ? input.url : input.toString());
  const lib = url.protocol === 'http:' ? http : https;
  const method = (init.method || (input instanceof Request ? input.method : 'GET') || 'GET').toUpperCase();
  const headers = headersToObject(init.headers || (input instanceof Request ? input.headers : undefined));

  return new Promise((resolve, reject) => {
    const req = lib.request(
      url,
      {
        method,
        headers,
        agent: url.protocol === 'https:' ? insecureAgent : undefined,
      },
      (res) => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          const outHeaders = new Headers();
          for (const [key, value] of Object.entries(res.headers)) {
            if (Array.isArray(value)) {
              for (const item of value) outHeaders.append(key, item);
            }
            else if (value != null) {
              outHeaders.set(key, String(value));
            }
          }
          resolve(
            new Response(Buffer.concat(chunks), {
              status: res.statusCode || 0,
              statusText: res.statusMessage || '',
              headers: outHeaders,
            }),
          );
        });
      },
    );
    req.on('error', reject);
    if (init.signal) {
      if (init.signal.aborted) {
        req.destroy(new Error('aborted'));
        return;
      }
      init.signal.addEventListener('abort', () => req.destroy(new Error('aborted')), {
        once: true,
      });
    }
    const body = init.body;
    if (body != null && method !== 'GET' && method !== 'HEAD') {
      req.write(typeof body === 'string' || Buffer.isBuffer(body) ? body : String(body));
    }
    req.end();
  });
}

/**
 * @param {URL | Request | string} input
 * @param {RequestInit & Record<string, unknown>} [init]
 */
export async function fetch(input, init) {
  const inputUrl = input instanceof Request ? input.url : input.toString();

  const rest = { ...(init || {}) };
  const skipVerify = rest.verify === false;
  delete rest.maxRedirections;
  delete rest.connectTimeout;
  delete rest.proxy;
  delete rest.verify;
  delete rest.noProxy;

  const runOnce = async (opts, useInsecure = false) => {
    const response = useInsecure
      ? await insecureFetch(input, opts)
      : await globalThis.fetch(input, opts);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (location) {
        const nextUrl = new URL(location, response.url || inputUrl).toString();
        return fetch(nextUrl, skipVerify ? { ...opts, verify: false } : opts);
      }
    }
    return response;
  };

  const isCertError = (error) => {
    const code = error?.cause?.code || error?.code || '';
    return /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|HOSTNAME/i.test(String(code) + String(error?.cause || error));
  };

  try {
    return await runOnce(rest, false);
  }
  catch (error) {
    if (skipVerify && isCertError(error)) {
      try {
        return await runOnce(rest, true);
      }
      catch (retryError) {
        console.error('fetch error:', retryError);
      }
    }
    else {
      console.error('fetch error:', error);
    }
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
