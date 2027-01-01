import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createRenderer, h, KeepAlive, nextTick, ref } from 'vue';
import { forgetHomeRecommend, invalidateHomeRecommend, shouldLoadHomeRecommend } from '@/utils/homeRecommend';
import { useSourceSearch } from './useSourceSearch';

// Exercise the real mount and KeepAlive hooks without a browser.
const renderer = createRenderer<object, object>({
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  parentNode: () => null,
  nextSibling: () => null,
  insert() {},
  remove() {},
  patchProp() {},
  setText() {},
  setElementText() {},
});
const settle = () => new Promise(resolve => setImmediate(resolve));

function mountMusic(beforeFinish = async () => {}) {
  const visible = ref(true);
  const keyword = ref('');
  const calls: string[] = [];
  const source = (id: string) => ({ item: { id, name: id }, playlist: false, songList: false });
  const sources = ref(['a', 'b', 'c'].map(source));
  const page = {
    setup() {
      useSourceSearch(sources, keyword, async (force) => {
        for (const entry of sources.value) {
          for (const channel of ['playlist', 'songList'] as const) {
            if (shouldLoadHomeRecommend(entry.item.id, entry[channel], force, channel)) {
              calls.push(`${entry.item.id}/${channel}`);
              entry[channel] = true;
            }
          }
        }
        await beforeFinish();
      }, { playlist: async () => 'empty', songList: async () => 'empty' }, async () => true);
      return () => null;
    },
  };
  const app = renderer.createApp(() => h(KeepAlive, () => visible.value ? h(page) : null));
  app.mount({});
  function add(...ids: string[]) {
    ids.forEach(invalidateHomeRecommend);
    sources.value = [...sources.value, ...ids.map(source)];
  }
  function cleanup() {
    app.unmount();
    sources.value.forEach(entry => forgetHomeRecommend(entry.item.id));
  }
  return { visible, keyword, calls, sources, add, cleanup };
}

it('loads both channels of three newly synced music sources without refreshing old tabs', async (t) => {
  const { calls, add, sources, cleanup } = mountMusic();
  t.after(cleanup);
  await settle();
  assert.equal(calls.length, 6);
  add('d', 'e', 'f');
  await settle();
  assert.deepEqual(calls.slice(6), ['d/playlist', 'd/songList', 'e/playlist', 'e/songList', 'f/playlist', 'f/songList']);
  assert.equal(sources.value.filter(s => s.playlist || s.songList).length, 6);
});

it('queues additions during the first load without interrupting it', async (t) => {
  let release!: () => void;
  const first = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { calls, add, cleanup } = mountMusic(() => first);
  t.after(cleanup);
  await settle();
  add('d');
  await settle();
  assert.equal(calls.length, 6);
  release();
  await settle();
  assert.equal(calls.length, 8);
});

it('defers hidden pages until activation and leaves search results alone', async (t) => {
  const { visible, keyword, calls, add, cleanup } = mountMusic();
  t.after(cleanup);
  await settle();
  visible.value = false;
  await nextTick();
  add('e');
  await settle();
  assert.equal(calls.length, 6);
  visible.value = true;
  await settle();
  assert.equal(calls.length, 8);
  keyword.value = 'query';
  add('f');
  await settle();
  assert.equal(calls.length, 8);
});
