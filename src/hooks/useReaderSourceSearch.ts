import type { BookExtension, BookItem, ComicExtension, ComicItem, SubscribeItem } from '@wuji-tauri/source-extension';
import type { ReaderItem, ReaderKind } from '@/utils/readerSources';
import type { BatchState } from '@/utils/sourceBatch';
import { onDeactivated, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useExtensionStore, useStore } from '@/store';
import { comicCandidates, findReaderItem, loadComicCatalog, readerSearchTitle } from '@/utils/readerSources';
import { runSourceBatch } from '@/utils/sourceBatch';

interface ReaderJob {
  source: SubscribeItem;
  state: BatchState;
  matched: boolean;
}

export function useBookSourceSearch() {
  const extensions = useExtensionStore();
  return useReaderSourceSearch<BookItem>('book', async (job, item, current) => {
    const extension = await extensions.getSourceClass(job.source) as BookExtension;
    if (!current() || !extension)
      return;
    const groups = await extension.execSearch(readerSearchTitle(item.title), 1);
    if (!current() || !groups)
      return;
    const match = findReaderItem(groups, item, 'book');
    job.matched = !!match;
    return match ? extension.execGetBookDetail(match) : false;
  });
}

export function useComicSourceSearch() {
  const extensions = useExtensionStore();
  return useReaderSourceSearch<ComicItem>('comic', async (job, item, current) => {
    const extension = await extensions.getSourceClass(job.source) as ComicExtension;
    if (!current() || !extension)
      return;
    const groups = await extension.execSearch(readerSearchTitle(item.title, 'comic'), 1);
    if (!current() || !groups)
      return;
    const candidates = comicCandidates(groups, item);
    job.matched = candidates.length > 0;
    return job.matched ? loadComicCatalog(candidates, candidate => extension.execGetComicDetail(candidate), current) : false;
  });
}

// 直接读取扩展，不覆盖首页列表，也不嵌套占用列表请求的并发队列。
function useReaderSourceSearch<T extends ReaderItem>(
  kind: ReaderKind,
  searchSource: (job: ReaderJob, target: T, current: () => boolean) => Promise<T | false | null | undefined>,
) {
  const store = useStore();
  const showSwitchSourceDialog = ref(false);
  const allSourceResults = shallowRef<T[]>([]);
  const target = shallowRef<T>();
  const isSearching = ref(false);
  const searchProgress = ref({ done: 0, total: 0, failed: 0, catalogFailed: 0 });
  let active: AbortController | undefined;

  function stop() {
    active?.abort();
    active = undefined;
    isSearching.value = false;
  }

  watch(showSwitchSourceDialog, visible => !visible && stop(), { flush: 'sync' });
  onDeactivated(() => showSwitchSourceDialog.value = false);
  onUnmounted(stop);

  async function searchAllSources(item?: T) {
    stop();
    allSourceResults.value = [];
    if (!item)
      return;
    target.value = item;
    const sources = kind === 'book' ? store.bookSources : store.comicSources;
    const jobs = sources.filter(s => !s.item.disable && s.item.id !== item.sourceId)
      .map<ReaderJob>(s => ({ source: s.item, state: 'idle', matched: false }));
    searchProgress.value = { done: 0, total: jobs.length, failed: 0, catalogFailed: 0 };
    const progress = searchProgress.value;
    active = new AbortController();
    const { signal } = active;
    isSearching.value = true;
    try {
      await runSourceBatch(jobs, signal, (job, current) => searchSource(job, item, current), (job, result) => {
        progress.done++;
        if (job.matched && !(result && result.chapters?.length))
          progress.catalogFailed++;
        else if (result == null)
          progress.failed++;
        else if (result && result.chapters?.length)
          allSourceResults.value = [...allSourceResults.value, result];
      });
    }
    finally {
      if (!signal.aborted)
        stop();
    }
  }

  function openSwitchSource(item?: T) {
    if (!item)
      return;
    showSwitchSourceDialog.value = true;
    void searchAllSources(item);
  }

  return { showSwitchSourceDialog, allSourceResults, target, isSearching, searchProgress, searchAllSources, openSwitchSource };
}
