import assert from 'node:assert/strict';
import { it } from 'node:test';
import { nextTick, reactive } from 'vue';
import { useSourceTabs } from './useSourceTabs';

it('deduplicates pending tabs without blocking a different source at the same index', async () => {
  const calls: string[] = [];
  const finish: (() => void)[] = [];
  const source = (id: string) => ({ item: { id }, list: [{ list: [], type: 'books' }] });
  const props = reactive({
    source: source('first'),
    toPage: async (current: ReturnType<typeof source>) => {
      calls.push(current.item.id);
      await new Promise<void>((resolve) => {
        finish.push(resolve);
      });
    },
  });
  const tabs = useSourceTabs(props);
  await tabs.load('0');
  await tabs.load(99);
  assert.deepEqual(calls, ['first']);
  tabs.active.value = 4;
  props.source = source('second');
  await nextTick();
  assert.equal(tabs.active.value, 0);
  assert.deepEqual(calls, ['first', 'second']);
  finish[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(tabs.isTabLoading(0), true);
  finish[1]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(tabs.isTabLoading(0), false);
});
