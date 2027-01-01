import { reactive, ref, watch } from 'vue';

interface Category {
  type?: string;
  list: unknown[];
}

export function useSourceTabs<T extends { item: { id: string }; list?: Category | Category[] }>(props: {
  source: T;
  toPage: (source: T, page?: number, type?: string, showLoading?: boolean) => Promise<unknown> | void;
}) {
  const active = ref(0);
  const loading = reactive(new Set<string>());
  const keyOf = (index: number) => {
    const { item, list } = props.source;
    return JSON.stringify([item.id, index, Array.isArray(list) ? list[index]?.type : list?.type]);
  };
  const isTabLoading = (index: number) => loading.has(keyOf(index));

  async function load(value: number | string) {
    const { source } = props;
    const index = Number(value);
    const tab = Array.isArray(source.list) && source.list[index];
    if (!tab || tab.list?.length || isTabLoading(index))
      return;
    const key = keyOf(index);
    loading.add(key);
    try {
      await props.toPage(source, 1, tab.type);
    }
    finally {
      loading.delete(key);
    }
  }

  function changePage(index: number, page?: number) {
    const { source } = props;
    const tab = Array.isArray(source.list) ? source.list[index] : source.list;
    if (tab)
      void props.toPage(source, page, tab.type, true);
  }

  watch([() => props.source.item.id, () => props.source.list], ([, list]) => {
    if (!Array.isArray(list))
      return;
    if (active.value >= list.length)
      active.value = 0;
    void load(active.value);
  }, { immediate: true });

  return { active, isTabLoading, load, changePage };
}
