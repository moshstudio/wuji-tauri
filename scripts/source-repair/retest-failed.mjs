import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { installDomShim } from './lib/dom-shim.mjs';

import { testOneContent } from './lib/runner.mjs';
/**
 * 仅复测 report.json 中至少有一个 failed 的子源。
 * SOURCE_REPAIR_CODE_ROOT=original|fixed 控制读哪套 code（默认 original）
 */
import './lib/register-hooks.mjs';

process.on('unhandledRejection', (reason) => {
  console.error('[retest-failed] unhandledRejection:', reason);
});

installDomShim();

const RUN_DATE = process.env.SOURCE_REPAIR_DATE || '2026-11-26';
const CONCURRENCY = Math.max(
  1,
  Number.parseInt(process.env.SOURCE_REPAIR_CONCURRENCY || '1', 10) || 1,
);
const CODE_ROOT = process.env.SOURCE_REPAIR_CODE_ROOT || 'original'; // original | fixed

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const OUT_ROOT = path.join(REPO_ROOT, 'tmp/source-repair', RUN_DATE);
const MANIFEST_PATH = path.join(OUT_ROOT, 'original', 'manifest.json');
const REPORT_PATH = path.join(OUT_ROOT, 'reports', 'report.json');
const OUT_JSON = path.join(OUT_ROOT, 'reports', `retest-${CODE_ROOT}.json`);
const OUT_MD = path.join(OUT_ROOT, 'reports', `retest-${CODE_ROOT}.md`);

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

const report = JSON.parse(await readFile(REPORT_PATH, 'utf8'));
const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));

const failedIds = new Set();
for (const row of report.results) {
  if (row.status === 'failed')
    failedIds.add(row.contentId);
}

const metaById = new Map();
for (const s of manifest.sources) {
  for (const c of s.contents || []) {
    metaById.set(c._id, {
      sourceId: s._id,
      sourceName: s.name,
      content: c,
    });
  }
}

const jobs = [...failedIds]
  .map(id => metaById.get(id))
  .filter(Boolean);

console.log(
  `Retesting ${jobs.length} failed content(s) from ${CODE_ROOT} (concurrency=${CONCURRENCY})...`,
);

const startedAt = new Date().toISOString();
const perContent = await mapPool(jobs, CONCURRENCY, async (job, index) => {
  const origFile = path.join(OUT_ROOT, job.content.file);
  const fixedFile = path.join(
    OUT_ROOT,
    'fixed',
    job.sourceId,
    `${job.content._id}.js`,
  );
  const file
    = CODE_ROOT === 'fixed' && existsSync(fixedFile) ? fixedFile : origFile;
  const code = await readFile(file, 'utf8');
  console.log(
    `[${index + 1}/${jobs.length}] ${job.sourceName} / ${job.content.name} (${job.content.type}) <- ${path.relative(OUT_ROOT, file)}`,
  );
  try {
    return await testOneContent({
      type: job.content.type,
      name: job.content.name,
      id: job.content._id,
      code,
      sourceId: job.sourceId,
      sourceName: job.sourceName,
    });
  }
  catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return [
      {
        sourceId: job.sourceId,
        sourceName: job.sourceName,
        contentId: job.content._id,
        contentName: job.content.name,
        type: job.content.type,
        method: 'load',
        status: 'failed',
        error: message,
        durationMs: 0,
      },
    ];
  }
});

const results = perContent.flat();
const finishedAt = new Date().toISOString();
const summary = results.reduce(
  (acc, row) => {
    acc[row.status] += 1;
    return acc;
  },
  { passed: 0, failed: 0, skipped: 0 },
);

await mkdir(path.dirname(OUT_JSON), { recursive: true });
await writeFile(
  OUT_JSON,
  `${JSON.stringify({ date: RUN_DATE, codeRoot: CODE_ROOT, startedAt, finishedAt, concurrency: CONCURRENCY, contentCount: jobs.length, summary, results }, null, 2)}\n`,
  'utf8',
);

const failures = results.filter(r => r.status === 'failed');
const md = [
  `# 失败项复测 (${CODE_ROOT})`,
  '',
  `- 日期: ${RUN_DATE}`,
  `- 开始: ${startedAt}`,
  `- 结束: ${finishedAt}`,
  '',
  `passed=${summary.passed} failed=${summary.failed} skipped=${summary.skipped}`,
  '',
  '| 源 | 子源 | 方法 | 错误 |',
  '|----|------|------|------|',
  ...failures.map((f) => {
    const err = (f.error || '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
    return `| ${f.sourceName} | ${f.contentName} | ${f.method} | ${err} |`;
  }),
  '',
].join('\n');
await writeFile(OUT_MD, md, 'utf8');

console.log('\nSummary:', summary);
console.log('Wrote', OUT_JSON);
