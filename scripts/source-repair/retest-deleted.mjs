import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { installDomShim } from './lib/dom-shim.mjs';

import { testOneContent } from './lib/runner.mjs';
/**
 * 对已删除的 36 个子源，用本地 original 备份复测（更长超时）。
 * 输出：still-dead / maybe-alive 分类。
 */
import './lib/register-hooks.mjs';

process.env.SOURCE_REPAIR_TIMEOUT_MS ||= '25000';

process.on('unhandledRejection', (reason) => {
  console.error('[retest] unhandledRejection:', reason);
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
const ORIGINAL_DIR = path.join(OUT_ROOT, 'original');
const MANIFEST_PATH = path.join(ORIGINAL_DIR, 'manifest.json');
const DELETE_PATH = path.join(OUT_ROOT, 'delete-candidates.json');
const REPORT_PATH = path.join(OUT_ROOT, 'reports', 'retest-deleted.json');
const MD_PATH = path.join(OUT_ROOT, 'reports', 'retest-deleted.md');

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

function classify(rows) {
  const passed = rows.filter(r => r.status === 'passed').length;
  const failed = rows.filter(r => r.status === 'failed').length;
  const skipped = rows.filter(r => r.status === 'skipped').length;
  const usefulMethods = rows.filter(
    r =>
      r.status === 'passed'
      && !['load'].includes(r.method),
  );
  const listOrSearchPass = rows.some(
    r =>
      r.status === 'passed'
      && /recommend|search|list|playlist|song/i.test(r.method),
  );
  let verdict = 'still-dead';
  if (usefulMethods.length >= 2 || (listOrSearchPass && passed >= 1)) {
    verdict = 'maybe-alive';
  }
  else if (passed >= 1) {
    verdict = 'weak-alive';
  }
  return { passed, failed, skipped, verdict, fails: rows.filter(r => r.status === 'failed') };
}

const { candidates } = JSON.parse(await readFile(DELETE_PATH, 'utf8'));
const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
const fileById = new Map();
for (const s of manifest.sources) {
  for (const c of s.contents || []) {
    fileById.set(c._id, c.file);
  }
}

console.log(`Retesting ${candidates.length} deleted contents (timeout=${process.env.SOURCE_REPAIR_TIMEOUT_MS}ms, concurrency=${CONCURRENCY})`);

const per = await mapPool(candidates, CONCURRENCY, async (item, index) => {
  const rel = fileById.get(item.contentId) || `original/${item.sourceId}/${item.contentId}.js`;
  const codePath = path.join(OUT_ROOT, rel);
  console.log(`[${index + 1}/${candidates.length}] ${item.sourceName}/${item.contentName}`);
  if (!existsSync(codePath)) {
    return {
      ...item,
      verdict: 'no-backup',
      passed: 0,
      failed: 1,
      skipped: 0,
      results: [{ method: 'load', status: 'failed', error: `missing ${rel}` }],
    };
  }
  const code = await readFile(codePath, 'utf8');
  const results = await testOneContent({
    type: item.type,
    name: item.contentName,
    id: item.contentId,
    code,
    sourceId: item.sourceId,
    sourceName: item.sourceName,
  });
  const summary = classify(results);
  console.log(`  -> ${summary.verdict} p${summary.passed}/f${summary.failed}/s${summary.skipped}`);
  return { ...item, ...summary, results };
});

const maybeAlive = per.filter(x => x.verdict === 'maybe-alive' || x.verdict === 'weak-alive');
const stillDead = per.filter(x => x.verdict === 'still-dead' || x.verdict === 'no-backup');

const report = {
  testedAt: new Date().toISOString(),
  timeoutMs: Number(process.env.SOURCE_REPAIR_TIMEOUT_MS),
  concurrency: CONCURRENCY,
  total: per.length,
  maybeAliveCount: maybeAlive.length,
  stillDeadCount: stillDead.length,
  items: per,
};

await mkdir(path.dirname(REPORT_PATH), { recursive: true });
await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

const md = [
  '# 已删 36 子源复测',
  '',
  `- 时间: ${report.testedAt}`,
  `- 超时: ${report.timeoutMs}ms`,
  `- 可能仍可用: **${maybeAlive.length}**`,
  `- 确认仍失效: **${stillDead.length}**`,
  '',
  '## 可能仍可用（建议恢复）',
  '',
];
if (maybeAlive.length === 0) {
  md.push('（无）', '');
}
else {
  md.push('| 源 | 子源 | 类型 | 判定 | passed/failed/skipped |', '|----|------|------|------|------------------------|');
  for (const x of maybeAlive) {
    md.push(`| ${x.sourceName} | ${x.contentName} | ${x.type} | ${x.verdict} | ${x.passed}/${x.failed}/${x.skipped} |`);
  }
  md.push('');
}
md.push('## 确认仍失效', '');
md.push('| 源 | 子源 | 类型 | 主要错误 |', '|----|------|------|----------|');
for (const x of stillDead) {
  const err = (x.fails?.[0]?.error || x.results?.[0]?.error || '').replace(/\|/g, '\\|').slice(0, 80);
  md.push(`| ${x.sourceName} | ${x.contentName} | ${x.type} | ${err} |`);
}
md.push('');
await writeFile(MD_PATH, md.join('\n'), 'utf8');

console.log('\nSUMMARY maybe-alive=', maybeAlive.length, 'still-dead=', stillDead.length);
console.log('report:', MD_PATH);
