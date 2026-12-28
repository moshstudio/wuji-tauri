export async function sendWithTimeout<T>(
  send: () => Promise<T>,
  cancel: () => void,
  timeoutMs: number,
  signal?: AbortSignal | null,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    if (signal?.aborted) {
      cancel();
      throw new DOMException('Request canceled', 'AbortError');
    }
    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () => {
        cancel();
        reject(new DOMException('Request canceled', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => {
        cancel();
        reject(new Error(`fetch_send timeout after ${timeoutMs}ms`));
      }, timeoutMs);
    });
    return await Promise.race([send(), interrupted]);
  }
  finally {
    clearTimeout(timer);
    if (onAbort)
      signal?.removeEventListener('abort', onAbort);
  }
}
