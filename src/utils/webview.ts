import { invoke } from '@tauri-apps/api/core';
import { createWebviewFetcher, stopWebviewRequests } from '@wuji-tauri/source-extension/utils/webviewQueue.ts';

export type { FetchWebviewResult } from 'tauri-plugin-mywebview-api';

// 在主窗口销毁前收完后台请求的响应，否则 WebView2 会投递到已失效的 HWND。
export async function shutdownWebviews() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.all([stopWebviewRequests(), invoke('plugin:mywebview|shutdown')]),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('等待后台 WebView 退出超时')), 3000);
      }),
    ]);
  }
  catch (error) {
    console.warn('关闭后台 WebView 失败', error);
  }
  finally {
    clearTimeout(timer);
  }
}

export const fetchWebview = createWebviewFetcher(3, 20000, () => {
  throw new Error('等待超时，无法获取执行许可');
});

/** @deprecated 使用 fetchWebview */
export const fetWebview = fetchWebview;
