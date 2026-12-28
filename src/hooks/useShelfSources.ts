import type { ShelfKind } from '@/utils/shelf';
import { computed } from 'vue';
import { useSubscribeSourceStore } from '@/store';
import { createShelfSourceLookup } from '@/utils/shelf';

export function useShelfSources(kind: ShelfKind | 'song') {
  const store = useSubscribeSourceStore();
  const lookup = computed(() => createShelfSourceLookup(kind, store.subscribeSources, store.isLoaded));
  return (id: string) => lookup.value(id);
}
