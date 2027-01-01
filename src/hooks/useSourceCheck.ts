import type { CheckEntry, CheckJob, CheckTask } from '@/utils/sourceCheck';
import { computed, onDeactivated, onUnmounted, ref, shallowReactive, shallowRef, watch } from 'vue';
import { useExtensionStore, useSubscribeSourceStore } from '@/store';
import { accountReady } from '@/store/accountData';
import { runSourceBatch } from '@/utils/sourceBatch';
import { checkEntries, checkRecommendation, sameCheckSource } from '@/utils/sourceCheck';
import { forgetSourceCheck, recordSourceResult } from '@/utils/sourceHealth';

function createJob(entry: CheckEntry) {
  return shallowReactive<CheckJob>({ ...entry, state: 'idle' });
}

function cancelJob(job: CheckJob) {
  if (!job.pending)
    return;
  job.pending.controller.abort();
  job.pending = undefined;
  if (job.state === 'waiting')
    job.state = 'stopped';
}

export function useSourceCheck() {
  const subscriptions = useSubscribeSourceStore();
  const extensions = useExtensionStore();
  const entries = computed(() => checkEntries(accountReady.value ? subscriptions.subscribeSources : []));
  const enabled = computed(() => [...entries.value.values()].filter(entry => !entry.disabled));
  const jobs = shallowRef<CheckJob[]>([]);
  const error = ref('');
  const busy = ref(false);
  const finished = computed(() => jobs.value.filter(job => !job.pending && job.state !== 'idle' && job.state !== 'stopped').length);
  let active: AbortController | undefined;

  function stop() {
    active?.abort();
    active = undefined;
    busy.value = false;
    jobs.value.forEach(cancelJob);
  }

  watch(accountReady, (ready) => {
    if (!ready) {
      stop();
      for (const job of jobs.value)
        forgetSourceCheck(job.source.id, job.pack.detail.id);
      jobs.value = [];
      error.value = '';
    }
  }, { flush: 'sync' });

  watch(entries, (current) => {
    if (!jobs.value.length)
      return;
    const retained: CheckJob[] = [];
    for (const job of jobs.value) {
      const entry = current.get(job.key);
      if (!entry || !sameCheckSource(job, entry)) {
        cancelJob(job);
        forgetSourceCheck(job.source.id, job.pack.detail.id);
        if (entry)
          retained.push(createJob(entry));
        continue;
      }
      if (entry.disabled)
        cancelJob(job);
      Object.assign(job, entry);
      retained.push(job);
    }
    jobs.value = retained;
  });

  async function run(retry?: CheckJob[]) {
    if (busy.value)
      return;
    error.value = '';
    const controller = new AbortController();
    active = controller;
    busy.value = true;
    try {
      const loaded = await subscriptions.waitForLoaded(10000, false);
      if (controller.signal.aborted)
        return;
      if (!loaded || !accountReady.value) {
        error.value = '订阅源加载超时，请重试';
        return;
      }
      if (!retry) {
        const previous = new Map(jobs.value.map(job => [job.key, job]));
        jobs.value = enabled.value.map((entry) => {
          const job = previous.get(entry.key);
          if (job && sameCheckSource(job, entry))
            return job;
          const fresh = createJob(entry);
          fresh.state = 'waiting';
          return fresh;
        });
      }
      const selected = retry && new Set(retry);
      const tasks = jobs.value.filter(job => !job.disabled && (!selected || selected.has(job))).map((job) => {
        const controller = new AbortController();
        const task = shallowReactive<CheckTask>({ job, state: 'waiting', controller, cancelSignal: controller.signal });
        job.pending = task;
        return task;
      });
      await runSourceBatch(tasks, controller.signal, (task, _, signal) =>
        checkRecommendation(task.job, extensions.createCheckExtension, signal), (task, result) => {
        const { job } = task;
        const current = entries.value.get(job.key);
        if (job.pending !== task || !current || current.disabled || !sameCheckSource(job, current))
          return;
        job.state = task.state === 'timeout' ? 'timeout' : result?.state ?? 'unavailable';
        job.elapsed = task.elapsed;
        job.reason = result?.reason;
        job.pending = undefined;
        recordSourceResult(job.source.id, job.kind === 'playlist' ? 'checkPlaylist' : 'check', job.state, job.elapsed, job.pack.detail.id);
      });
    }
    catch {
      if (!controller.signal.aborted)
        error.value = '检测失败，请稍后重试';
    }
    finally {
      if (active === controller)
        stop();
    }
  }

  onDeactivated(stop);
  onUnmounted(stop);
  return { jobs, enabled, entries, busy, finished, error, run, stop };
}
