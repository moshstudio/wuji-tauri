import { fetchWebview } from 'tauri-plugin-mywebview-api';

// 源和播放器各自限流，但都通过同一个主窗口接收 IPC 响应。
const pending = new Set<ReturnType<typeof fetchWebview>>();
let closing = false;

export async function stopWebviewRequests() {
  closing = true;
  await Promise.allSettled(pending);
}

class Semaphore {
  private permits: number;
  private waiting: Array<{ resolve: () => void; timeoutId: ReturnType<typeof setTimeout> }>
    = [];

  constructor(permits: number) {
    this.permits = permits;
  }

  async acquire(timeoutMs: number): Promise<boolean> {
    if (this.permits > 0) {
      this.permits--;
      return Promise.resolve(true);
    }

    return new Promise<boolean>((resolve) => {
      const timeoutId = setTimeout(() => {
        const index = this.waiting.findIndex(
          item => item.timeoutId === timeoutId,
        );
        if (index !== -1) {
          this.waiting.splice(index, 1);
          resolve(false);
        }
      }, timeoutMs);

      this.waiting.push({
        resolve: () => {
          clearTimeout(timeoutId);
          resolve(true);
        },
        timeoutId,
      });
    });
  }

  release(): void {
    this.permits++;
    if (this.waiting.length > 0) {
      const next = this.waiting.shift();
      if (next) {
        this.permits--;
        next.resolve();
      }
    }
  }
}

export function createWebviewFetcher(limit: number, waitMs: number, onTimeout: (url: string) => null) {
  const semaphore = new Semaphore(limit);
  return async (url: string, options?: Parameters<typeof fetchWebview>[1]) => {
    if (closing)
      return null;
    if (!await semaphore.acquire(waitMs))
      return closing ? null : onTimeout(url);
    let request: ReturnType<typeof fetchWebview> | undefined;
    try {
      if (closing)
        return null;
      request = fetchWebview(url, options);
      pending.add(request);
      return await request;
    }
    catch (error) {
      if (closing)
        return null;
      throw error;
    }
    finally {
      if (request)
        pending.delete(request);
      semaphore.release();
    }
  };
}
