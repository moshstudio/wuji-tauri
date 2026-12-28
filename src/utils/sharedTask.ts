// 仅共享进行中的工作。刷新或失效后，旧任务不能提交结果或移除新任务。
export function createSharedTask<K, V>() {
  const pending = new Map<K, Promise<V>>();

  function run(key: K, load: (current: () => boolean) => Promise<V>, replace = false) {
    const existing = pending.get(key);
    if (existing && !replace)
      return existing;

    const task: Promise<V> = Promise.resolve()
      .then(() => load(() => pending.get(key) === task))
      .finally(() => {
        if (pending.get(key) === task)
          pending.delete(key);
      });
    pending.set(key, task);
    return task;
  }

  return { run, invalidate: (key: K) => pending.delete(key) };
}
