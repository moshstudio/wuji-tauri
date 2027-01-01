import type { SniffedResource } from 'tauri-plugin-mywebview-api';
import { createWebviewFetcher } from './webviewQueue';

export type { SniffedResource };

const fetchPage = createWebviewFetcher(5, 25000, (url) => {
  console.warn('fetchWebview等待超时,无法获取执行许可', url);
  return null;
});

export async function fetchWebview(url: string, options?: Parameters<typeof fetchPage>[1]): Promise<Document | null> {
  const ret = await fetchPage(url, options);

  if (!ret) {
    console.warn('fetchWebview获取失败', url);
    return null;
  }
  const content = ret.content || '';

  const document = new DOMParser().parseFromString(content, 'text/html');
  if (!document) {
    console.warn('解析content失败', content);
    return null;
  }

  // 创建自定义 cookie 存储
  (document as any)._customCookies = ret.cookie;

  if (ret.title) {
    document.title = ret.title;
  }

  const pageUrl = ret.url || url;
  (document as any)._customUrl = pageUrl;

  // 存储嗅探到的资源列表
  (document as any)._sniffedResources = ret.resources || [];

  const proxy = new Proxy(document, {
    get: (target, prop) => {
      if (prop === 'cookie') {
        return (target as any)._customCookies || '';
      }
      if (prop === 'URL') {
        return (target as any)._customUrl;
      }
      if (prop === 'location') {
        try {
          return new URL((target as any)._customUrl);
        }
        catch (e) {
          console.error(e);
          return {
            href: (target as any)._customUrl,
            toString() {
              return this.href;
            },
          };
        }
      }
      if (prop === '_sniffedResources') {
        return (target as any)._sniffedResources || [];
      }
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
    set: (target, prop, value, receiver) => {
      if (prop === 'cookie') {
        (target as any)._customCookies = value;
        return true;
      }
      if (
        (prop === 'URL' || prop === 'location')
        && (target as any)._customUrl
      ) {
        (target as any)._customUrl = value;
        return true;
      }
      return Reflect.set(target, prop, value, receiver);
    },
  });

  return proxy;
}
