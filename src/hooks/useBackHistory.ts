import type { LocationQuery, RouteParamsGeneric, Router } from 'vue-router';
import { watch } from 'vue';

const modules = ['Photo', 'Song', 'Book', 'Comic', 'Video'];
const mediaOrigins = new Set(['GlobalSearch', 'OfflineBooks', 'ActivityHistory']);

interface Page {
  name: string;
  path: string;
  params: RouteParamsGeneric;
  query: LocationQuery;
  hash: string;
}

interface Entry {
  page: Page;
  module?: string;
  origin?: Page;
}

// 标签路径可以跨启动保留，返回记录只在本次运行中存在。显式标记恢复，避免把首页当成新入口。
export function tabLocation(router: Router, fullPath: string) {
  const { path, query, hash } = router.resolve(fullPath);
  return { path, query, hash, state: { restoreTab: true } };
}

function samePage(last: Page, page: Page) {
  if (last.name !== page.name)
    return false;
  // 后台听书和「接着看」可能更新章节，仍然是同一部作品。
  if (page.name === 'BookRead' || page.name === 'ComicRead') {
    const key = page.name === 'BookRead' ? 'bookId' : 'comicId';
    return last.params.sourceId === page.params.sourceId && last.params[key] === page.params[key];
  }
  return last.path === page.path;
}

export function useBackHistory(router: Router) {
  // 全局和模块共用访问记录，最新页面在前，每个路由名只保留一次。
  let entries: Entry[] = [];
  watch(router.currentRoute, ({ name, path, params, query, hash }) => {
    if (typeof name !== 'string')
      return;

    const page = { name, path, params, query, hash };
    const module = modules.find(prefix => name.startsWith(prefix));
    const from = entries[0]?.page;
    let origin: Page | undefined;
    if (module && name !== module) {
      const last = entries.find(entry => entry.module === module);
      const restored = router.options.history.state.restoreTab === true;
      if (from?.name === name) {
        // 页内换章、换源不改变返回目标。
        origin = last?.origin;
      }
      else if (!restored && from && mediaOrigins.has(from.name)) {
        origin = from;
      }
      else if (last && samePage(last.page, page)) {
        // 切回已打开的页面时，保留搜索、离线书库等入口，首页不再占用一次返回。
        origin = last.origin?.name === 'Home' ? undefined : last.origin;
      }
      else if (!restored && from?.name === 'Home') {
        origin = from;
      }
    }

    entries = entries.filter(entry => entry.page.name !== name);
    entries.unshift({ page, module, origin });
  }, { immediate: true, flush: 'sync' });

  return async function navigateBack() {
    const current = entries[0];
    if (current && (current.page.name === 'Home' || current.page.name === current.module))
      return false;

    const previous = entries.find(entry => entry !== current && (!current.module || entry.module === current.module));
    const target = current?.origin ?? previous?.page;
    const failure = await router.push(target
      ? { name: target.name, params: target.params, query: target.query, hash: target.hash }
      : current?.module ? { name: current.module } : '/');

    // 守卫取消跳转时保留原记录。成功返回时，目标页仍从它原来的入口返回。
    if (!failure) {
      entries = entries.filter(entry => entry !== current);
      if (previous && entries[0]?.page.path === previous.page.path)
        entries[0].origin = previous.origin;
    }
    return true;
  };
}
