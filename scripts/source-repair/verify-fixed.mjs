import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { installDomShim } from './lib/dom-shim.mjs';

import { testOneContent } from './lib/runner.mjs';
/**
 * 用默认 15s 超时复测本次 fixed/ 下的脚本，结果写入 reports/retest-fixed.json。
 * pnpm exec tsx --tsconfig scripts/source-repair/tsconfig.runner.json scripts/source-repair/verify-fixed.mjs
 */
import './lib/register-hooks.mjs';

process.on('unhandledRejection', (reason) => {
  console.error('[verify-fixed] unhandledRejection:', reason);
});

installDomShim();

const RUN_DATE = process.env.SOURCE_REPAIR_DATE || '2026-11-26';
const CONCURRENCY = Math.max(
  1,
  Number.parseInt(process.env.SOURCE_REPAIR_CONCURRENCY || '2', 10) || 2,
);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const OUT_ROOT = path.join(REPO_ROOT, 'tmp/source-repair', RUN_DATE);
const FIXED_DIR = path.join(OUT_ROOT, 'fixed');
const MANIFEST_PATH = path.join(OUT_ROOT, 'original', 'manifest.json');
const OUT_JSON = path.join(OUT_ROOT, 'reports', 'retest-fixed.json');

async function mapPool(items, concurrency, fn) {
  const results = Array.from({ length: items.length });
  let next = 0;
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= items.length)
        return;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker()),
  );
  return results;
}

const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
const meta = new Map();
for (const source of manifest.sources || []) {
  for (const content of source.contents || []) {
    meta.set(content._id, {
      sourceId: source._id,
      sourceName: source.name,
      contentName: content.name,
      type: content.type,
    });
  }
}

const jobs = [];
const sourceDirs = await readdir(FIXED_DIR, { withFileTypes: true });
for (const entry of sourceDirs) {
  if (!entry.isDirectory() || entry.name === 'notes')
    continue;
  const dir = path.join(FIXED_DIR, entry.name);
  const files = await readdir(dir);
  for (const file of files) {
    if (!file.endsWith('.js'))
      continue;
    const contentId = file.replace(/\.js$/, '');
    const info = meta.get(contentId);
    if (!info) {
      console.error('missing manifest meta', contentId);
      continue;
    }
    jobs.push({
      ...info,
      contentId,
      file: path.join(dir, file),
    });
  }
}

console.log(`Verifying ${jobs.length} fixed file(s), concurrency=${CONCURRENCY}, timeout=${process.env.SOURCE_REPAIR_TIMEOUT_MS || '15000'}ms`);

const startedAt = new Date().toISOString();
const per = await mapPool(jobs, CONCURRENCY, async (job, index) => {
  console.log(`[${index + 1}/${jobs.length}] ${job.sourceName} / ${job.contentName}`);
  const code = await readFile(job.file, 'utf8');
  const rows = await testOneContent({
    type: job.type,
    name: job.contentName,
    id: job.contentId,
    code,
    sourceId: job.sourceId,
    sourceName: job.sourceName,
  });
  const passed = rows.filter(row => row.status === 'passed').length;
  const failed = rows.filter(row => row.status === 'failed').length;
  const skipped = rows.filter(row => row.status === 'skipped').length;
  console.log(`  -> p${passed}/f${failed}/s${skipped}`);
  return { ...job, file: path.relative(OUT_ROOT, job.file).replaceAll('\\', '/'), passed, failed, skipped, results: rows };
});

const finishedAt = new Date().toISOString();
await mkdir(path.dirname(OUT_JSON), { recursive: true });
await writeFile(
  OUT_JSON,
  `${JSON.stringify({ date: RUN_DATE, startedAt, finishedAt, items: per }, null, 2)}\n`,
  'utf8',
);
console.log('Wrote', OUT_JSON);
const ok = per.filter(item => item.failed === 0 && item.skipped === 0 && item.passed > 0);
console.log(`all-passed ${ok.length}/${per.length}`);
