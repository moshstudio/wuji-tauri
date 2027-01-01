import assert from 'node:assert/strict';
import { it } from 'node:test';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { createWebviewFetcher } from '@wuji-tauri/source-extension/utils/webviewQueue.ts';
import { fetchWebview, shutdownWebviews } from './webview';

it('drains both WebView queues before exit without dispatching waiting requests', async (t) => {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
  t.after(() => {
    clearMocks();
    Reflect.deleteProperty(globalThis, 'window');
  });

  const cancellations: Array<() => void> = [];
  let shutdowns = 0;
  mockIPC((command) => {
    if (command === 'plugin:mywebview|shutdown') {
      shutdowns++;
      return;
    }
    assert.equal(command, 'plugin:mywebview|fetch');
    return new Promise<never>((_, reject) => {
      cancellations.push(() => reject(new Error('Scrap window was destroyed')));
    });
  });

  const source = createWebviewFetcher(1, 1000, () => assert.fail('unexpected timeout'));
  const requests = [source('one'), source('queued'), fetchWebview('player')];
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(cancellations.length, 2);

  let finished = false;
  const closing = shutdownWebviews().then(() => {
    finished = true;
  });
  assert.equal(shutdowns, 1);
  assert.equal(await source('late'), null);
  cancellations[0]();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(finished, false);
  cancellations[1]();
  await closing;
  assert.deepEqual(await Promise.all(requests), [null, null, null]);
  assert.equal(cancellations.length, 2);
});
