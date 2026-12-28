import type { BookChapter, BookItem, ComicItem } from '@wuji-tauri/source-extension';
import type { ReaderItem, ReaderKind } from '@/utils/readerSources';
import type { MediaId } from '@/utils/shelfIdentity';
import { shallowRef } from 'vue';
import { router } from '@/router';
import { useBookShelfStore, useComicShelfStore } from '@/store';
import { batchEnqueue, enqueueOp } from '@/store/cloudSyncOps';
import { replaceShelfSource } from '@/utils/replaceShelfSource';
import { sameMedia } from '@/utils/shelfIdentity';

type SwitchTarget = { kind: 'book'; item: BookItem } | { kind: 'comic'; item: ComicItem };
type Trial = SwitchTarget & { original: ReaderItem; uncertain: boolean; temporary?: boolean };

// 只在本次换源导航期间保留候选项。刷新、返回或切到其他作品均不自动修改收藏。
const active = shallowRef<Trial>();
let stop: (() => void) | undefined;

function clearSourceSwitch() {
  stop?.();
  stop = undefined;
  active.value = undefined;
}

export function readTemporarily() {
  // 新来源也已收藏时，本次阅读只写历史，不覆盖它原本的书架进度。
  if (active.value)
    active.value = { ...active.value, temporary: true };
}

export function pendingSourceSwitch(kind: ReaderKind, item?: MediaId) {
  const trial = active.value;
  return trial && trial.kind === kind && sameMedia(trial.item, item) ? trial : undefined;
}

export function previewItem(kind: 'book', sourceId: string, id: string): BookItem | undefined;
export function previewItem(kind: 'comic', sourceId: string, id: string): ComicItem | undefined;
export function previewItem(kind: ReaderKind, sourceId: string, id: string) {
  return pendingSourceSwitch(kind, { sourceId, id })?.item;
}

export function isCollected(kind: ReaderKind, item: ReaderItem) {
  return kind === 'book'
    ? useBookShelfStore().isBookInShelf(item as BookItem)
    : useComicShelfStore().isComicInShelf(item);
}

export function startSourceSwitch(original: ReaderItem | undefined, target: SwitchTarget, uncertain: boolean) {
  const { kind, item } = target;
  // 连续试读多个来源时仍替换最初选中的收藏。
  const from = pendingSourceSwitch(kind, original)?.original ?? original;
  clearSourceSwitch();
  if (!from || sameMedia(from, item) || !isCollected(kind, from))
    return;
  active.value = { ...target, original: from, uncertain };
  const reader = kind === 'book' ? 'BookRead' : 'ComicRead';
  const detail = kind === 'book' ? 'BookDetail' : 'ComicDetail';
  let opened = false;
  stop = router.afterEach((to, _from, failure) => {
    if (failure || to.params.sourceId !== item.sourceId
      || to.params[kind === 'book' ? 'bookId' : 'comicId'] !== item.id
      || (to.name !== reader && (opened || to.name !== detail))) {
      clearSourceSwitch();
    }
    else if (to.name === reader) {
      opened = true;
    }
  });
}

export function confirmSourceSwitch(trial: Trial, chapter: BookChapter) {
  const route = router.currentRoute.value;
  if (trial !== active.value || trial.temporary || route.params.chapterId !== chapter.id)
    return false;
  const ops = trial.kind === 'book'
    ? replaceShelfSource({ ...trial, shelves: useBookShelfStore().bookShelf }, trial.original, chapter)
    : replaceShelfSource({ ...trial, shelves: useComicShelfStore().comicShelf }, trial.original, chapter);
  clearSourceSwitch();
  batchEnqueue(() => ops.forEach(enqueueOp));
  return ops.length > 0;
}
