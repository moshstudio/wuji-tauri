import type { BookChapter } from '@wuji-tauri/source-extension';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { effectScope, ref } from 'vue';
import { latestReadingRecord } from '@/utils/chapterDirectory';
import { useForegroundChapter, useForegroundProgress } from './useForegroundChapter';

const book = { sourceId: 'source', id: 'book' };
function position(id: string, lastReadTime: number) {
  return { book, lastReadChapter: { id, title: id, readingParagraph: 3 }, lastReadTime };
}

function reader(t: TestContext, load = async (chapter: BookChapter) => chapter.title) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const scope = effectScope();
  t.after(() => scope.stop());
  const visible = ref(true);
  const records = ref([position('1', 10)]);
  const displayed: BookChapter[] = [];
  const session = ref<string | undefined>('active');
  let refreshes = 0;
  const cancel = scope.run(() => useForegroundChapter({
    visible: () => visible.value,
    reader: () => session.value,
    chapterId: () => '1',
    displayedAt: () => 10,
    position: () => latestReadingRecord(book, records.value),
    refresh: async () => {
      refreshes++;
      records.value = [position('2', 20)];
      return true;
    },
    load,
    display: (chapter, content) => {
      assert.equal(content, chapter.title);
      displayed.push(chapter);
    },
  }))!;
  visible.value = false;
  return { visible, records, displayed, cancel, session, refreshes: () => refreshes };
}

it('follows the newer chapter whether the pull lands before or after the phone returns', async (t) => {
  const r = reader(t);
  r.visible.value = true;
  r.records.value = [position('1', 10), position('2', 20)];
  await setImmediate();
  assert.deepEqual(r.displayed, [position('2', 20).lastReadChapter]);
  t.mock.timers.tick(3000);
  assert.equal(r.refreshes(), 0);
  r.visible.value = false;
  r.records.value = [position('3', 30)];
  r.visible.value = true;
  await setImmediate();
  assert.equal(r.displayed.at(-1)?.id, '3');
});

it('checks again if the first foreground pull preceded the desktop upload', async (t) => {
  const r = reader(t);
  r.visible.value = true;
  r.records.value = [position('1', 10), { ...position('9', 99), book: { ...book, sourceId: 'other' } }];
  await setImmediate();
  assert.equal(r.displayed.length, 0);
  t.mock.timers.tick(2500);
  await setImmediate();
  assert.equal(r.refreshes(), 1);
  assert.equal(r.displayed[0]?.id, '2');
});

it('restores a remembered reader with an already synced record and ignores older records', async (t) => {
  const r = reader(t);
  r.records.value = [position('8', 9)];
  r.visible.value = true;
  await setImmediate();
  assert.equal(r.displayed.length, 0);
  r.visible.value = false;
  r.records.value = [position('2', 20)];
  r.visible.value = true;
  await setImmediate();
  assert.deepEqual(r.displayed.map(c => c.id), ['2']);
});

it('keeps the current chapter on failed loads, local input, or a different reader session', async (t) => {
  const r = reader(t, async chapter => chapter.id === '2' ? '' : chapter.title);
  r.visible.value = true;
  r.records.value = [position('2', 20)];
  await setImmediate();
  r.visible.value = false;
  r.records.value = [position('3', 30)];
  r.visible.value = true;
  r.cancel();
  await setImmediate();
  r.visible.value = false;
  r.records.value = [position('4', 40)];
  r.visible.value = true;
  r.session.value = undefined;
  await setImmediate();
  assert.deepEqual(r.displayed, []);
});

it('ignores delayed chapter content after a newer sync arrives', async (t) => {
  let finish!: (text: string) => void;
  const r = reader(t, async chapter => chapter.id === '2'
    ? new Promise<string>((resolve) => { finish = resolve; })
    : chapter.title);
  r.visible.value = true;
  r.records.value = [position('2', 20)];
  await setImmediate();
  r.records.value = [position('3', 30)];
  await setImmediate();
  finish('2');
  await setImmediate();
  assert.deepEqual(r.displayed.map(c => c.id), ['3']);
});

it('opens the newer comic chapter only after its image list is available', async (t) => {
  const scope = effectScope();
  t.after(() => scope.stop());
  const visible = ref(false);
  const chapters = ref([{ comic: book, lastReadChapter: { id: '1', title: '1' }, lastReadTime: 10 }]);
  const displayed: string[] = [];
  scope.run(() => useForegroundChapter({
    visible: () => visible.value,
    reader: () => 'comic',
    chapterId: () => '1',
    displayedAt: () => 10,
    position: () => latestReadingRecord(book, chapters.value),
    refresh: async () => true,
    load: async chapter => chapter.id === '2' ? undefined : { photos: ['page'] },
    display: (chapter, content) => displayed.push(chapter.id + content.photos[0]),
  }));
  for (const id of ['2', '3']) {
    visible.value = true;
    chapters.value = [{ comic: book, lastReadChapter: { id, title: id }, lastReadTime: Number(id) * 10 }];
    await setImmediate();
    visible.value = false;
  }
  assert.deepEqual(displayed, ['3page']);
});

it('cancels a pending video URL lookup if the user resumes playback', async (t) => {
  const scope = effectScope();
  t.after(() => scope.stop());
  const visible = ref(false);
  const paused = ref(true);
  let signal: AbortSignal | undefined;
  let replaced = false;
  scope.run(() => useForegroundProgress({
    visible: () => visible.value,
    reader: () => paused.value ? 'show' : undefined,
    displayedAt: () => 10,
    target: () => ({ key: 'line/2', time: 20, value: 'episode' }),
    refresh: async () => true,
    async load(value, abort) {
      signal = abort;
      await setImmediate();
      return value;
    },
    display: () => { replaced = true; },
  }));
  visible.value = true;
  paused.value = false;
  await setImmediate();
  assert.equal(signal?.aborted, true);
  assert.equal(replaced, false);
});
