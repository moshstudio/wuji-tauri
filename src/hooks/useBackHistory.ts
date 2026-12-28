import type { LocationQuery, RouteParamsGeneric, Router } from 'vue-router';
import { watch } from 'vue';

const modules = ['Photo', 'Song', 'Book', 'Comic', 'Video'];
const mediaOrigins = new Set(['GlobalSearch', 'OfflineBooks', 'ActivityHistory']);

interface Page {
  name: string;
  path: string;
  params: RouteParamsGeneric;
  query: LocationQuery;
}

interface Entry {
  page: Page;
  module?: string;
  origin?: Page;
}

export function useBackHistory(router: Router) {
  // 全局和模块共用访问记录，最新页面在前，每个路由名只保留一次。
  let entries: Entry[] = [];
  watch(router.currentRoute, ({ name, path, params, query }) => {
    if (typeof name !== 'string')
      return;

    const module = modules.find(prefix => name.startsWith(prefix));
    const from = entries[0]?.page;
    let origin: Page | undefined;
    if (module && name !== module) {
      const last = entries.find(entry => entry.module === module);
      // 后台听书会更新标签保存的章节路径，但仍在阅读同一本书。
      const sameBook = name === 'BookRead' && last?.page.name === name
        && last.page.params.sourceId === params.sourceId && last.page.params.bookId === params.bookId;
      // 切回模块会再次导航到原路径，沿用该页的入口，忽略途经的首页。
      if (from && mediaOrigins.has(from.name))
        origin = from;
      else if (last?.page.path === path || sameBook || from?.name === name)
        origin = last?.origin;
      else if (from?.name === 'Home')
        origin = from;
    }

    entries = entries.filter(entry => entry.page.name !== name);
    entries.unshift({ page: { name, path, params, query }, module, origin });
  }, { immediate: true, flush: 'sync' });

  return async function navigateBack() {
    const current = entries[0];
    if (current && (current.page.name === 'Home' || current.page.name === current.module))
      return false;

    const previous = entries.find(entry => entry !== current && (!current.module || entry.module === current.module));
    const target = current?.origin ?? previous?.page;
    const failure = await router.push(target
      ? { name: target.name, params: target.params, query: target.query }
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
